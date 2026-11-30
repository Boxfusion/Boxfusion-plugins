// Business-level process inventory: one shape for every source (BPMN, draw.io, Process Brief),
// so sources can be compared and reconciled. Never a workflow definition; transient like the spec.
//
// Inventory = {
//   source: { kind, file },
//   steps:  [{ name, kind: user|service|script|send|subprocess|step, actor?, alias?, form?, parent?, multi?, decisions: [{ label, alias?, to: [name] }], ref? }],
//   events: [{ name, kind: message|timer, on, message?, to: [name], interrupting? }],
//   routes: [{ from, label?, to }],   // step → step, gateways collapsed
//   ends:   [name],
//   issues: [string]                  // TODOs and defects visible without running the validator
// }
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { readSchema, parse, flatten, ext } from './model.mjs';
import { fromXaml } from './xaml.mjs';

export const norm = s => String(s ?? '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/&#?\w+;/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = s => new Set(norm(s).split(' ').filter(w => w.length > 2 && !STOP.has(w)));
const STOP = new Set(['the', 'and', 'for', 'set', 'task', 'step', 'report', 'with', 'details', 'detail']);
/** Similarity of two step names (0..1): exact normalised match = 1, else token Jaccard. */
export function similarity(a, b) {
  const exact = s => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (exact(a) === exact(b)) return 1;
  // "Approve Claim (HOD)" vs "Approve Claim (AO)": same base name, different qualifiers → similar, not identical
  const quals = s => (String(s ?? '').match(/\(([^)]*)\)/g) || []).map(q => q.toLowerCase());
  if (norm(a) === norm(b)) { const qa = quals(a), qb = quals(b); return qa.length && qb.length && qa.join() !== qb.join() ? 0.6 : 0.95; }
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  const inter = [...A].filter(x => B.has(x)).length;
  return inter / (A.size + B.size - inter);
}

// ---------------------------------------------------------------- BPMN / config-item JSON
export async function fromBpmn(file) {
  const { definitions } = await parse(readSchema(file));
  const { all } = flatten(definitions);
  const T = e => e.$type.replace('bpmn:', '');
  const els = all.map(a => a.el);
  const parentOf = new Map(all.map(a => [a.el.id, a.parent]));
  const label = e => (e?.name || e?.id || '').replace(/\s+/g, ' ').trim();
  const inv = { source: { kind: 'bpmn', file }, steps: [], events: [], routes: [], ends: [], issues: [] };
  const KIND = { UserTask: 'user', ServiceTask: 'service', ScriptTask: 'script', SendTask: 'send', SubProcess: 'subprocess' };
  const isGw = e => /Gateway$/.test(T(e));
  const flowsOut = e => e.outgoing || [];

  // decisions by uid → label
  const decByUid = new Map();
  const badUids = new Set();
  for (const e of els) {
    const s = T(e) === 'UserTask' ? ext(e, 'Shesha:UserTaskSettings')[0] : T(e) === 'StartEvent' ? ext(e, 'Shesha:StartEventSettings')[0] : null;
    for (const d of s?.userDecisions?.decision || []) decByUid.set(d.uid, d);
  }
  const condText = f => {
    const c = ext(f, 'Shesha:SequenceFlowSettings')[0];
    if (!c) return '';
    if (c.transitionConditionType === 'javascript') return `js: ${String(c.transitionConditionJsExpression || '').trim()}`;
    const uids = [...String(c.transitionCondition || '').matchAll(/"lastUserDecision"\},"([^"]+)"/g)].map(m => m[1]);
    return uids.map(u => { if (decByUid.has(u)) return decByUid.get(u).label; badUids.add(`${label(f.sourceRef)} → ${label(f.targetRef)} routes on decision id "${u}", which no task has: the flow can never be taken`); return `UNKNOWN-DECISION(${u})`; }).join(' | ') || String(c.transitionCondition || '');
  };
  // follow a flow through gateways to the real targets: [{ label, to }]
  const reach = (f, seen = new Set()) => {
    const t = f.targetRef;
    if (!t || seen.has(t.id)) return [];
    seen.add(t.id);
    const lab = f.name || condText(f) || '';
    // business view: walk through system steps (service/script) with a single outflow
    if (['ServiceTask', 'ScriptTask', 'SendTask'].includes(T(t)) && !flowsOut(t).length) return [{ label: lab, to: '(branch ends)' }];
    if (['ServiceTask', 'ScriptTask'].includes(T(t)) && flowsOut(t).length === 1) return reach(flowsOut(t)[0], seen).map(r => ({ label: lab || r.label, to: r.to }));
    // walk into a subprocess (its first steps) and out of it again at its end event
    if (T(t) === 'SubProcess') {
      const st = els.find(c => T(c) === 'StartEvent' && parentOf.get(c.id) === t);
      if (st) return flowsOut(st).flatMap(g => reach(g, seen).map(r => ({ label: lab || r.label, to: r.to })));
    }
    if (T(t) === 'EndEvent' && parentOf.get(t.id) && T(parentOf.get(t.id)) === 'SubProcess') {
      const sp = parentOf.get(t.id);
      if (flowsOut(sp).length) return flowsOut(sp).flatMap(g => reach(g, seen).map(r => ({ label: lab || r.label, to: r.to })));
    }
    if (!isGw(t)) return [{ label: lab, to: label(t) }];
    return flowsOut(t).flatMap(g => reach(g, seen).map(r => ({ label: [lab, r.label].filter(Boolean).join(' / '), to: r.to })));
  };

  for (const e of els) {
    const t = T(e);
    const parent = parentOf.get(e.id) ? label(parentOf.get(e.id)) : undefined;
    if (KIND[t]) {
      const step = { name: label(e), kind: KIND[t], ref: e.id, decisions: [] };
      if (parent) step.parent = parent;
      if (e.loopCharacteristics) step.multi = ext(e.loopCharacteristics, 'Shesha:MultiInstanceSettings')[0]?.inputCollection || true;
      for (let q = parentOf.get(e.id); q && !step.multi; q = parentOf.get(q.id))
        if (q.loopCharacteristics) step.multi = `inside ${label(q)}: ${ext(q.loopCharacteristics, 'Shesha:MultiInstanceSettings')[0]?.inputCollection || 'multi-instance'}`;
      if (t === 'UserTask') {
        const s = ext(e, 'Shesha:UserTaskSettings')[0];
        step.alias = s?.alias;
        step.form = s?.formId ? `${s.formId.module}/${s.formId.name}` : undefined;
        const a = s?.assignees;
        if (a?.useExpression) {
          step.actor = `expression: ${String(a.expression || '').split('\n').find(l => l.trim() && !l.trim().startsWith('//'))?.trim() ?? ''}`;
          if (/TODO/i.test(a.expression || '') || !/add(Person|Role|Position|Initiator)/.test(a.expression || '')) inv.issues.push(`${step.name}: assignee expression adds nobody (TODO)`);
        } else {
          step.actor = (a?.assignee || []).map(x => x.$type.replace('Shesha:UserTask', '').replace('Assignee', '') + (x.roleId ? `:${x.roleId}` : x.propertyPath ? `:${x.propertyPath}` : x.positionId ? `:${x.positionId}` : x.personId ? `:${x.personId}` : '')).join(', ') || undefined;
          if (!step.actor) inv.issues.push(`${step.name}: no assignee`);
          if (step.actor === 'Initiator' && /review|verif|approv|authori[sz]|check|\bqa\b|sign/i.test(step.name)) inv.issues.push(`${step.name}: a review/approval step is assigned to the initiator (self-approval?)`);
        }
        const ds = s?.userDecisions?.decision || [];
        // routing: task → (service/script tasks)* → gateway
        let cur = e; const hops = new Set();
        while (cur && flowsOut(cur).length === 1 && !isGw(flowsOut(cur)[0].targetRef) && !hops.has(cur.id)) { hops.add(cur.id); cur = flowsOut(cur)[0].targetRef; if (!['ServiceTask', 'ScriptTask'].includes(T(cur))) { cur = null; break; } }
        let gw = cur && flowsOut(cur).length === 1 && isGw(flowsOut(cur)[0].targetRef) ? flowsOut(cur)[0].targetRef : null;
        // a gateway that routes on something else (e.g. a process variable) is not this task's decision gateway
        if (gw && ds.length && !flowsOut(gw).some(f => ds.some(d => String(ext(f, 'Shesha:SequenceFlowSettings')[0]?.transitionCondition || '').includes(`"${d.uid}"`)))) gw = null;
        const direct = !gw && flowsOut(e).length === 1 ? reach(flowsOut(e)[0]).map(r => r.to) : !flowsOut(e).length ? ['(branch ends)'] : [];
        for (const d of ds) {
          const to = [...direct];
          if (gw) for (const f of flowsOut(gw)) {
            const c = ext(f, 'Shesha:SequenceFlowSettings')[0];
            if (String(c?.transitionCondition || '').includes(`"${d.uid}"`)) to.push(...reach(f).map(r => r.to));
          }
          if (gw && !to.length) { const def = gw.default ? reach(gw.default).map(r => r.to) : []; to.push(...def.map(x => `${x} (default)`)); if (!def.length) inv.issues.push(`${step.name}: decision "${d.label}" is not routed and its gateway has no default (stalls)`); }
          step.decisions.push({ label: d.label, alias: d.alias, to: [...new Set(to)] });
        }
      }
      if (t === 'ServiceTask') {
        const id = ext(e, 'Shesha:ServiceTaskSettings')[0]?.serviceTaskType;
        step.class = id?.name;
        if (!id?.name) inv.issues.push(`${step.name}: service task has no C# class`);
      }
      inv.steps.push(step);
    }
    if (t === 'BoundaryEvent') {
      const def = e.eventDefinitions?.[0];
      const kind = def?.$type === 'bpmn:MessageEventDefinition' ? 'message' : def?.$type === 'bpmn:TimerEventDefinition' ? 'timer' : (def?.$type || 'unknown');
      const mset = def ? ext(def, 'Shesha:MessageEventSettings')[0] : undefined;
      const msg = def ? mset?.name || (String(mset?.nameUseExpression) === 'true' ? `expr: ${mset?.nameExpression}` : undefined) || def.messageRef?.name : undefined;
      const timer = def?.timeDuration?.body || def?.timeDate?.body;
      inv.events.push({ name: e.name || msg || timer || e.id, kind, on: label(e.attachedToRef), message: msg, timer, interrupting: e.cancelActivity !== false, to: flowsOut(e).flatMap(f => reach(f).map(r => r.to)) });
    }
    if (t === 'EndEvent' && !parent) inv.ends.push(label(e));
  }
  for (const e of els) {
    const t = T(e);
    if (isGw(e) || t === 'SequenceFlow' || t === 'BoundaryEvent') continue;
    for (const f of flowsOut(e)) for (const r of reach(f)) inv.routes.push({ from: label(e), label: r.label || undefined, to: r.to });
  }
  for (const f of els.filter(x => T(x) === 'SequenceFlow')) condText(f);
  inv.issues.push(...badUids);
  return inv;
}

// ---------------------------------------------------------------- draw.io (diagrams.net)
function drawioXml(raw) {
  const m = raw.match(/<diagram[^>]*>([\s\S]*?)<\/diagram>/);
  if (!m || m[1].includes('<mxGraphModel')) return raw;
  const inflated = inflateRawSync(Buffer.from(m[1].trim(), 'base64')).toString('utf8');
  return decodeURIComponent(inflated);
}
const attr = (tag, n) => { const m = tag.match(new RegExp(`\\s${n}="([^"]*)"`)); return m ? m[1] : undefined; };
const text = v => String(v ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&nbsp;|&#160;/g, ' ')
  .replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

export function fromDrawio(file) {
  const xml = drawioXml(readFileSync(file, 'utf8'));
  const cells = [...xml.matchAll(/<mxCell\b[^>]*?(?:\/>|>)/g)].map(m => m[0]);
  const byId = new Map();
  for (const c of cells) byId.set(attr(c, 'id'), { id: attr(c, 'id'), value: text(attr(c, 'value')), style: attr(c, 'style') || '', parent: attr(c, 'parent'), vertex: attr(c, 'vertex') === '1', edge: attr(c, 'edge') === '1', source: attr(c, 'source'), target: attr(c, 'target') });
  const isLane = c => /swimlane|shape=(table|tableRow)/.test(c.style) || /pool|lane/.test(c.style);
  const isDecision = c => /rhombus|shape=decision/.test(c.style);
  const isTerminal = c => /ellipse|shape=(terminator|startState|endState)|rounded=1;.*arcSize=50/.test(c.style);
  const laneOf = c => { let p = byId.get(c.parent); while (p) { if (isLane(p) && p.value) return p.value; p = byId.get(p.parent); } };
  const isEdgeLabel = c => /edgeLabel/.test(c.style) || byId.get(c.parent)?.edge;
  const vertices = [...byId.values()].filter(c => c.vertex && !isLane(c) && !isEdgeLabel(c) && c.value);
  const edges = [...byId.values()].filter(c => c.edge && c.source && c.target);
  // edge labels may be child vertices of the edge
  for (const v of [...byId.values()]) { const p = byId.get(v.parent); if (p?.edge && v.value && !p.value) p.value = v.value; }
  const nameOf = id => byId.get(id)?.value || id;
  const out = id => edges.filter(e => e.source === id);
  const inv = { source: { kind: 'drawio', file }, steps: [], events: [], routes: [], ends: [], issues: [] };
  const reach = (e, seen = new Set()) => {
    const t = byId.get(e.target); if (!t || seen.has(t.id)) return []; seen.add(t.id);
    if (isDecision(t)) return out(t.id).flatMap(g => reach(g, seen).map(r => ({ label: g.value || e.value || r.label, to: r.to })));
    return [{ label: e.value, to: t.value || t.id }];
  };
  for (const v of vertices) {
    if (isDecision(v)) continue;
    if (isTerminal(v)) {
      if (!out(v.id).length) inv.ends.push(v.value);
      for (const e of out(v.id)) for (const r of reach(e)) inv.routes.push({ from: v.value, label: r.label || undefined, to: r.to });
      continue;
    }
    const step = { name: v.value, kind: 'step', actor: laneOf(v), ref: `DRAWIO:${v.id}`, decisions: [] };
    const outs = out(v.id);
    const dec = outs.length === 1 ? byId.get(outs[0].target) : null;
    if (dec && isDecision(dec)) {
      for (const g of out(dec.id)) step.decisions.push({ label: g.value || '(unlabelled)', to: reach(g).map(r => r.to) });
      step.question = dec.value || undefined;
    } else if (outs.some(e => e.value)) {
      for (const g of outs) step.decisions.push({ label: g.value || '(unlabelled)', to: reach(g).map(r => r.to) });
    }
    for (const e of outs) for (const r of reach(e)) inv.routes.push({ from: v.value, label: r.label || undefined, to: r.to });
    inv.steps.push(step);
  }
  for (const s of inv.steps) for (const d of s.decisions) if (d.label === '(unlabelled)') inv.issues.push(`${s.name}: an outcome arrow has no label`);
  return inv;
}

// ---------------------------------------------------------------- Process Brief (Markdown)
// Reads the tables under the "Steps", "Decisions", "Events during a step" and "End states" headings
// of references/process-brief-template.md. Column order is matched by header name, not position.
export function fromBrief(file) {
  const md = readFileSync(file, 'utf8');
  const sections = {};
  let cur = null;
  for (const line of md.split(/\r?\n/)) {
    const h = line.match(/^#{2,3}\s+(?:\d+\.\s*)?(.+?)\s*$/);
    if (h) { cur = norm(h[1]); sections[cur] = []; continue; }
    if (cur && /^\s*\|/.test(line)) sections[cur].push(line);
  }
  const table = key => {
    const k = Object.keys(sections).find(s => s.startsWith(key));
    const rows = (k ? sections[k] : []).filter(r => !/^\s*\|\s*:?-{2,}/.test(r));
    if (!rows.length) return [];
    const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    const head = cells(rows[0]).map(norm);
    return rows.slice(1).map(r => Object.fromEntries(cells(r).map((c, i) => [head[i], c])));
  };
  const col = (row, ...names) => { for (const n of names) { const k = Object.keys(row).find(h => h.startsWith(n)); if (k && row[k]) return row[k]; } };
  const inv = { source: { kind: 'brief', file }, steps: [], events: [], routes: [], ends: [], issues: [] };
  const byName = new Map();
  const key = s => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();       // identity keeps "(HOD)" qualifiers
  const isPlaceholder = s => /^\(?\s*(none|n\/a|nil|tbd|—|-)(\s|\)|$)/i.test(String(s ?? '').trim());
  const findStep = n => byName.get(key(n)) ?? [...byName.values()].filter(x => norm(x.name) === norm(n)).reduce((one, x, _, all) => all.length === 1 ? x : one, undefined);
  const text = readFileSync(file, 'utf8');
  if (/STATUS:\s*DRAFT/i.test(text.split(/\r?\n/)[0] || '')) inv.issues.push('brief status is DRAFT: confirm it is the agreed process before treating it as the authority (a developer statement counts as DEC; record it)');
  for (const sec of ['actors', 'end states']) if (!new RegExp(`^#+\\s*(\\d+\\.\\s*)?${sec}`, 'im').test(text)) inv.issues.push(`brief has no "${sec}" section`);
  for (const [i, r] of table('steps').entries()) {
    const name = col(r, 'step'); if (!name || isPlaceholder(name)) continue;
    const s = { name, kind: /system|auto/i.test(col(r, 'kind') || '') ? 'service' : 'step', actor: col(r, 'who', 'actor'), ref: `BRIEF:Steps row ${i + 1}`, decisions: [] };
    const per = col(r, 'per');
    if (per) s.multi = per; else if (/parallel/i.test(col(r, "notes") || "")) s.multi = col(r, "notes");
    if (byName.has(key(name))) inv.issues.push(`step "${name}" appears twice in §3`);
    byName.set(key(name), s); inv.steps.push(s);
  }
  for (const r of table('decisions')) {
    const step = col(r, 'step', 'after'), outcome = col(r, 'outcome', 'decision'), to = col(r, 'goes to', 'next', 'to')?.replace(/^back to\s+/i, '');
    if (!step || !outcome || isPlaceholder(step)) continue;
    let s = findStep(step);
    if (!s) { inv.issues.push(`decision "${outcome}" is on unknown step "${step}"`); continue; }
    const cond = col(r, 'condition', 'when', 'if');
    s.decisions.push({ label: outcome, to: to ? [to] : [], ...(cond ? { condition: cond } : {}) });
    if (to) inv.routes.push({ from: s.name, label: outcome, to });
  }
  for (const r of table('events')) {
    const name = col(r, 'event'); if (!name || isPlaceholder(name)) continue;
    // only a real "Then" column names the step the event starts; "What happens" is a description
    inv.events.push({ name, kind: /remind|after|days|timer|deadline/i.test(col(r, 'trigger', 'when') || name) ? 'timer' : 'message', on: col(r, 'during', 'on step', 'step'), to: [col(r, 'then') || (findStep(col(r, 'what happens', 'effect') || '') ? findStep(col(r, 'what happens', 'effect')).name : undefined)].filter(Boolean), description: col(r, 'what happens', 'effect') });
  }
  for (const r of table('end states')) { const n = col(r, 'end state', 'end'); if (n) inv.ends.push(n); }
  if (!inv.steps.length) inv.issues.push('no "Steps" table found: is this a Process Brief (references/process-brief-template.md)?');
  // connectivity: every step but the first is reached by something, and every step either decides or is last before an end
  const targets = new Set([...inv.routes.map(r => key(r.to)), ...inv.events.flatMap(e => e.to.map(key))]);
  inv.steps.forEach((s, i) => {
    if (i > 0 && !targets.has(key(s.name)) && ![...targets].some(t => norm(t) === norm(s.name))) inv.issues.push(`step "${s.name}" is not reached by any §4 outcome or §7 event`);
    if (!s.decisions.length && s.kind !== 'service' && i < inv.steps.length - 1) inv.issues.push(`step "${s.name}" has no §4 outcome (where does it go?)`);
  });
  return inv;
}

export async function load(file) {
  const f = file.toLowerCase();
  if (f.endsWith('.drawio') || f.endsWith('.drawio.xml')) return fromDrawio(file);
  if (f.endsWith('.md')) return fromBrief(file);
  if (f.endsWith('.xaml')) return fromXaml(file);
  if (f.endsWith('.inventory.json')) return JSON.parse(readFileSync(file, 'utf8'));
  return fromBpmn(file);
}

export function toMarkdown(inv) {
  const L = [`# Inventory: ${inv.source.file} (${inv.source.kind})`, '', '| # | Step | Kind | Actor | Outcomes → next |', '|---|---|---|---|---|'];
  inv.steps.forEach((s, i) => L.push(`| ${i + 1} | ${s.parent ? `${s.parent} › ` : ''}${s.name}${s.multi ? ' (per item)' : ''} | ${s.kind} | ${s.actor ?? ''} | ${s.decisions.map(d => `${d.label} → ${d.to.join(', ') || '?'}`).join('; ')} |`));
  if (inv.events.length) { L.push('', '| Event | Kind | During | Then |', '|---|---|---|---|'); inv.events.forEach(e => L.push(`| ${e.name || e.message || ''} | ${e.kind}${e.message ? ` \`${e.message}\`` : ''} | ${e.on ?? ''} | ${e.to.join(', ')} |`)); }
  L.push('', `**End states:** ${inv.ends.join(', ') || 'none'}`);
  if (inv.issues.length) L.push('', '**Issues:**', ...inv.issues.map(i => `- ${i}`));
  return L.join('\n');
}
