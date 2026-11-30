// Legacy Windows Workflow Foundation (.xaml) → business-level inventory (same shape as lib/inventory.mjs).
// Handles Flowchart / FlowStep / FlowDecision / FlowSwitch graphs with x:Name / x:Reference links, nested Flowcharts
// inside ParallelForEach / Sequence, human (bookmark) activities, custom code activities, and Assign steps that call
// C# helpers. It reads structure only: the C# helpers it lists are where most legacy rules live (legacy-analysis.md).
import { readFileSync } from 'node:fs';

// ---- minimal XML tree (well-formed XAML; no DTDs) ----
const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m);
export function parseXml(text) {
  const root = { tag: '#root', attrs: {}, children: [], text: '' }; const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const m of text.matchAll(re)) {
    const top = stack.at(-1);
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) { stack.pop(); }
    else if (m[3]) {
      const attrs = {}; for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decode(a[2] ?? a[3]);
      const el = { tag: m[3], attrs, children: [], text: '', parent: top }; top.children.push(el);
      if (!m[5]) stack.push(el);
    } else if (m[6] && !/^\s*$/.test(m[6])) top.text += decode(m[6]);
  }
  return root.children[0];
}
const local = t => t.split(':').pop();
const kids = (el, name) => el.children.filter(c => local(c.tag) === name || c.tag === name);
const kid = (el, name) => kids(el, name)[0];
const walkEl = (el, fn) => { fn(el); el.children.forEach(c => walkEl(c, fn)); };
const exprText = s => String(s || '').replace(/^\[|\]$/g, '').trim();

const VIEW = /^(ViewStateData|WorkflowViewState|ViewStateManager|WorkflowViewStateService|Dictionary|PointCollection|Size|Point|Boolean|String|Double|Members|Property|DebugSymbol|TextExpression|ExpressionActivityEditor|Collection|Reference)/;
const HUMAN = /Human|Bookmark|Approval|Manual|UserTask|Review/i;
const CONTAINER = /^(Flowchart|ParallelForEach|ForEach|Parallel|Sequence|While|DoWhile|If|Pick|PickBranch|TryCatch|Switch)$/;

export function fromXaml(file) {
  const text = readFileSync(file, 'utf8').replace(/^﻿/, '');
  const doc = parseXml(text);
  const inv = { source: { kind: 'xaml', file }, steps: [], events: [], routes: [], ends: [], issues: [], rules: [] };
  // index x:Name for references
  const named = new Map();
  walkEl(doc, el => { if (el.attrs['x:Name']) named.set(el.attrs['x:Name'], el); });
  const deref = el => { if (!el) return el; if (local(el.tag) === 'Reference') return named.get((el.text || el.attrs['x:Name'] || '').trim()) || named.get(el.children[0]?.text?.trim()); return el; };
  // A slot (FlowStep.Next, FlowDecision.True, StartNode...) holds an element or an x:Reference; attributes may also hold {x:Reference id}
  const slot = (el, name) => {
    const attr = el.attrs[name]; const r = attr && attr.match(/\{x:Reference\s+([^}]+)\}/); if (r) return named.get(r[1].trim());
    const s = kid(el, `${local(el.tag)}.${name}`); if (!s) return undefined;
    const inner = s.children.find(c => !VIEW.test(local(c.tag)) || local(c.tag) === 'Reference');
    return deref(inner);
  };
  const activityOf = step => step.children.find(c => !local(c.tag).startsWith('FlowStep.') && !VIEW.test(local(c.tag)) && !c.tag.includes('.'));
  const humanize = s => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').trim();
  const attrVal = v => (v && v !== '{x:Null}') ? exprText(v) : '';
  const actName = a => {
    if (!a) return '?';
    const dn = a.attrs.DisplayName;
    const generic = !dn || dn === local(a.tag) || /^(HumanActivity|DataDrivenHumanActivity\w*|Assign)$/.test(dn);
    if (!generic) return dn;
    // Human activities rarely have a real DisplayName: use ActionText / DisplayText, then ActionType (enum member), then a literal BookmarkName
    const text = attrVal(a.attrs.ActionText) || attrVal(a.attrs.DisplayText);
    if (text && !/[[\]()+]/.test(text)) return text;
    const at = attrVal(a.attrs.ActionType).match(/\.(\w+)$/)?.[1];
    const bm = attrVal(a.attrs.BookmarkName).match(/^"?([A-Za-z]\w*?)_?"?(\s*\+.*)?$/)?.[1];
    return at ? humanize(at) : bm ? humanize(bm) : dn || local(a.tag);
  };
  const isHuman = a => a && HUMAN.test(local(a.tag)) && (a.attrs.BookmarkName !== undefined || a.attrs.Assignees !== undefined || /Human/.test(a.tag));

  // ---- collect steps (activities) in document order, with container context ----
  const stepOf = new Map();
  const ctxOf = el => { const chain = []; for (let p = el.parent; p; p = p.parent) { const l = local(p.tag); if (/^(ParallelForEach|ForEach)$/.test(l)) chain.push({ kind: 'multi', name: p.attrs.DisplayName || l, values: exprText(p.attrs.Values) }); } return chain; };
  walkEl(doc, el => {
    const l = local(el.tag);
    if (el.tag.includes('.') || VIEW.test(l) || CONTAINER.test(l) || /^(FlowStep|FlowDecision|FlowSwitch|SheshaWorkflow|Activity|InArgument|OutArgument|Variable|ActivityAction|DelegateInArgument|x:Members)$/.test(l) || l === '#root') return;
    if (el === doc) return;
    if (!el.parent || !(local(el.parent.tag) === 'FlowStep' || /^(Sequence|If\.Then|If\.Else)$/.test(local(el.parent.tag)) || el.parent.tag.endsWith('.Body') || el.parent.tag.endsWith('.Then') || el.parent.tag.endsWith('.Else'))) return;
    let kind, name = actName(el), actor;
    if (isHuman(el)) {
      kind = 'user';
      actor = attrVal(el.attrs.Assignees) || attrVal(el.attrs.PreferredAssigneeResolvers) || undefined;
      if (!actor && attrVal(el.attrs.ConfigurationUid)) {
        actor = `DB configuration ${attrVal(el.attrs.ConfigurationUid)}`;
        inv.issues.push(`${name}: assignees come from database-stored activity configuration (ConfigurationUid ${attrVal(el.attrs.ConfigurationUid)}); the XAML does not show who acts. Ask for the configured roles or read the legacy database.`);
      }
      const extra = ['BookmarkName', 'ActionType', 'DueDate', 'CheckpointDate'].filter(k => el.attrs[k] && el.attrs[k] !== '{x:Null}').map(k => `${k}=${exprText(el.attrs[k])}`);
      if (extra.length) inv.rules.push({ where: name, kind: 'task settings', expr: extra.join('; ') });
    } else if (l === 'Assign') {
      const to = exprText(kid(kid(el, 'Assign.To') || el, 'OutArgument')?.text); const val = exprText(kid(kid(el, 'Assign.Value') || el, 'InArgument')?.text);
      if (/\b[A-Za-z]\w*(Helper|Assignee|Assignees|Service|Extensions?)\.\w+\(/.test(val)) inv.rules.push({ where: name === 'Assign' ? `assign ${to}` : name, kind: 'helper call', expr: `${to} = ${val}` });
      kind = 'script'; name = name === 'Assign' ? `Assign ${to}` : name;
    } else kind = 'service';
    const ctx = ctxOf(el);
    const step = { name, kind, decisions: [], ref: el.attrs['sap2010:WorkflowViewState.IdRef'] || name };
    if (actor) step.actor = actor;
    if (ctx.length) { step.multi = `${ctx[0].name}: ${ctx[0].values}`; step.parent = ctx[0].name; }
    if (kind !== 'script') inv.steps.push(step);
    stepOf.set(el, step);
  });

  // ---- graph: what follows a node (FlowStep / FlowDecision / FlowSwitch), walking to the next human step or end ----
  const nextOfStep = fs => slot(fs, 'Next');
  const containerExit = el => { // end of a nested flowchart → continue after its enclosing FlowStep
    for (let p = el.parent; p; p = p.parent) if (local(p.tag) === 'Flowchart') {
      for (let q = p.parent; q; q = q.parent) if (local(q.tag) === 'FlowStep') return { after: q };
      return { end: true };
    }
    return { end: true };
  };
  function reach(node, label, seen = new Set()) {
    if (!node) return [];
    if (seen.has(node)) return [];
    seen.add(node);
    const l = local(node.tag);
    if (l === 'FlowDecision') {
      const c = exprText(node.attrs.Condition), dn = node.attrs.DisplayName || c;
      inv.rules.push({ where: dn, kind: 'decision', expr: c });
      const out = [];
      for (const [k, v] of [['True', 'yes'], ['False', 'no']]) {
        const t = slot(node, k);
        if (t) out.push(...reach(t, [label, `${dn}: ${v}`].filter(Boolean).join(' / '), new Set(seen)));
        else out.push(...exitFrom(node, [label, `${dn}: ${v}`].filter(Boolean).join(' / '), seen));
      }
      return out;
    }
    if (l === 'FlowSwitch') {
      const c = exprText(node.attrs.Expression); inv.rules.push({ where: node.attrs.DisplayName || c, kind: 'switch', expr: c });
      const cases = node.children.filter(x => !VIEW.test(local(x.tag)) && !x.tag.includes('.')).map(x => deref(x));
      const out = []; for (const cnode of cases) out.push(...reach(cnode, [label, `${node.attrs.DisplayName || 'case'}: ${cnode.attrs['x:Key'] || '?'}`].filter(Boolean).join(' / '), new Set(seen)));
      const def = slot(node, 'Default'); if (def) out.push(...reach(def, [label, 'default'].filter(Boolean).join(' / '), new Set(seen)));
      return out;
    }
    if (l === 'FlowStep') {
      const a = activityOf(node); const st = stepOf.get(a);
      if (a && CONTAINER.test(local(a.tag))) { // enter nested flowchart(s)
        let inner; walkEl(a, e => { if (!inner && local(e.tag) === 'Flowchart') inner = e; });
        const start = inner && slot(inner, 'StartNode');
        if (start) return reach(start, label, seen);
      }
      if (st && st.kind === 'user') return [{ label, to: st.name }];
      const nx = nextOfStep(node);
      return nx ? reach(nx, label, seen) : exitFrom(node, label, seen);
    }
    return [];
  }
  function exitFrom(node, label, seen) {
    const ex = containerExit(node);
    if (ex.after) { const nx = nextOfStep(ex.after); return nx ? reach(nx, label, seen) : exitFrom(ex.after, label, seen); }
    return [{ label, to: '(end)' }];
  }

  // decisions of each human step: everything reachable after it until the next human step / end
  walkEl(doc, el => {
    if (local(el.tag) !== 'FlowStep') return;
    const a = activityOf(el); const st = a && stepOf.get(a);
    if (!st || st.kind !== 'user') return;
    const nx = nextOfStep(el);
    const outs = nx ? reach(nx, '') : exitFrom(el, '', new Set());
    // One outcome per target: chained FlowDecisions produce every combination of conditions, which is unreadable.
    // Keep the shortest condition path as the label and the others (count + full list) for the migration report.
    const byTarget = new Map();
    for (const o of outs) { const k = o.to; if (!byTarget.has(k)) byTarget.set(k, []); byTarget.get(k).push(o.label || 'next'); }
    st.decisions = [...byTarget].map(([to, labels]) => {
      const uniq = [...new Set(labels)].sort((x, y) => x.length - y.length);
      const short = uniq[0].length > 90 ? uniq[0].slice(0, 87) + '…' : uniq[0];
      return { label: uniq.length > 1 ? `${short} (+${uniq.length - 1} other condition path${uniq.length > 2 ? 's' : ''})` : short, to: [to], conditions: uniq };
    });
    if (outs.some(o => o.to === '(end)')) inv.ends.push(`after ${st.name}`);
  });
  // start
  const top = (() => { let f; walkEl(doc, e => { if (!f && local(e.tag) === 'Flowchart') f = e; }); return f; })();
  if (top) { const first = reach(slot(top, 'StartNode'), ''); inv.routes.push(...first.map(r => ({ from: '(start)', label: r.label || undefined, to: r.to }))); }
  inv.ends = [...new Set(inv.ends)];
  if (!inv.ends.length) inv.ends.push('(end)');
  const helpers = [...new Set(inv.rules.flatMap(r => [...String(r.expr).matchAll(/\b([A-Za-z]\w*(?:Helper|Assignee|Assignees|Service|Extensions?))\.(\w+)/g)].map(m => `${m[1]}.${m[2]}`)))];
  if (helpers.length) inv.issues.push(`routing/assignment depends on C# helpers (read them; see legacy-analysis.md): ${helpers.join(', ')}`);
  const responseFields = [...new Set(inv.rules.flatMap(r => [...String(r.expr).matchAll(/\b(\w*[Rr]esult|\w*[Rr]esponse)\.(\w+)/g)].map(m => m[2])))];
  if (responseFields.length) inv.issues.push(`decisions read fields of the human-task response computed in C# before the bookmark resumes: ${responseFields.join(', ')}`);
  return inv;
}
