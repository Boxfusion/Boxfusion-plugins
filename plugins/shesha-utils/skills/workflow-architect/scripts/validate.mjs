#!/usr/bin/env node
// Validate a Shesha workflow schema: structural, compatibility, logical and visual checks.
// Usage: node validate.mjs <workflow.bpmn | config-item.json> [--json out.json] [--max-crossings N] [--require <requirements.json>]
// Exit code 1 if any FAIL. Check catalogue: references/validation-matrix.md
import { readFileSync, writeFileSync } from 'node:fs';
import { readSchema, parse, flatten, ext } from './lib/model.mjs';

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--') && !/^\d+$/.test(a));
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
if (!file) { console.error('usage: node validate.mjs <file.bpmn|file.json> [--json out.json] [--max-crossings N] [--allow V2,V4,V6] [--require req.json] [--code-handled alias1,alias2]'); process.exit(2); }
const maxCrossings = Number(opt('--max-crossings') ?? 0);
// --allow V2,V4,V6: downgrade those visual checks from FAIL to WARN for a large process whose layout cannot satisfy them.
// Record a one-line justification in the generation report. Only V-checks can be allowed.
const allowed = new Set((opt('--allow') ?? '').split(',').map(s => s.trim().toUpperCase()).filter(s => /^V\d+$/.test(s)));

const results = [];
const add = (id, status, msg, refs = []) => results.push(status === 'FAIL' && allowed.has(id) ? { id, status: 'WARN', msg: `${msg} (allowed via --allow)`, refs } : { id, status, msg, refs });
const PASS = (id, msg) => add(id, 'PASS', msg);

const xml = readSchema(file);
let parsed;
try { parsed = await parse(xml); } catch (e) { add('S1', 'FAIL', `XML/BPMN parse error: ${e.message}`); finish(); }
const { definitions, warnings } = parsed;
const unknown = warnings.filter(w => /unparsable|unknown|unresolved/i.test(w.message));
if (warnings.length) add('S1', unknown.length ? 'FAIL' : 'WARN', `moddle warnings: ${warnings.map(w => w.message).slice(0, 5).join(' | ')}`);
else PASS('S1', 'BPMN parses with bpmn-moddle + Shesha moddle, no warnings');

const { processes, all } = flatten(definitions);
const els = all.map(a => a.el);
const byId = new Map(els.map(e => [e.id, e]));
const T = e => e.$type.replace('bpmn:', '');
const nodes = els.filter(e => T(e) !== 'SequenceFlow');
const flows = els.filter(e => T(e) === 'SequenceFlow');
const parentOf = new Map(all.map(a => [a.el.id, a.parent]));

// ---------- Structural ----------
{
  const ids = [];
  const visit = o => { if (o && typeof o === 'object') { if (o.id && o.$type) ids.push(o.id); for (const k of Object.keys(o)) if (!k.startsWith('$') && k !== 'sourceRef' && k !== 'targetRef' && k !== 'attachedToRef' && k !== 'default' && k !== 'incoming' && k !== 'outgoing' && k !== 'bpmnElement' && k !== '$parent') { const v = o[k]; if (Array.isArray(v)) v.forEach(visit); else if (v && typeof v === 'object' && v.$type) visit(v); } } };
  visit(definitions);
  const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
  dup.length ? add('S2', 'FAIL', `duplicate ids: ${[...new Set(dup)].join(', ')}`) : PASS('S2', `ids unique (${ids.length})`);
}
{
  const bad = [];
  for (const f of flows) {
    if (!f.sourceRef || !byId.has(f.sourceRef.id)) bad.push(`${f.id}.sourceRef`);
    if (!f.targetRef || !byId.has(f.targetRef.id)) bad.push(`${f.id}.targetRef`);
  }
  for (const n of nodes) {
    if (T(n) === 'BoundaryEvent' && (!n.attachedToRef || !byId.has(n.attachedToRef.id))) bad.push(`${n.id}.attachedToRef`);
    if (n.default && !flows.includes(n.default)) bad.push(`${n.id}.default`);
    if (n.default && n.default.sourceRef !== n) bad.push(`${n.id}.default is not one of its outgoing flows`);
  }
  for (const w of warnings) if (/unresolved reference/i.test(w.message)) bad.push(w.message);
  bad.length ? add('S3', 'FAIL', `unresolved references: ${bad.join(', ')}`) : PASS('S3', 'all sourceRef/targetRef/attachedToRef/default resolve');
}
{
  const bad = [];
  for (const n of nodes) {
    const inc = new Set((n.incoming || []).map(f => f.id)), out = new Set((n.outgoing || []).map(f => f.id));
    for (const f of flows) {
      if (f.targetRef === n && !inc.has(f.id)) bad.push(`${n.id} missing incoming ${f.id}`);
      if (f.sourceRef === n && !out.has(f.id)) bad.push(`${n.id} missing outgoing ${f.id}`);
    }
    for (const id of inc) if (byId.get(id)?.targetRef !== n) bad.push(`${n.id} lists incoming ${id} that does not target it`);
    for (const id of out) if (byId.get(id)?.sourceRef !== n) bad.push(`${n.id} lists outgoing ${id} that does not start at it`);
  }
  bad.length ? add('S4', 'FAIL', bad.slice(0, 8).join('; ')) : PASS('S4', 'incoming/outgoing lists match sequence flows');
}
const plane = definitions.diagrams?.[0]?.plane;
const diEls = plane?.planeElement || [];
const shapes = new Map(diEls.filter(d => d.$type === 'bpmndi:BPMNShape').map(d => [d.bpmnElement?.id, d]));
const edgesDi = new Map(diEls.filter(d => d.$type === 'bpmndi:BPMNEdge').map(d => [d.bpmnElement?.id, d]));
{
  const missing = nodes.filter(n => !shapes.has(n.id)).map(n => n.id).concat(flows.filter(f => !edgesDi.has(f.id) || (edgesDi.get(f.id).waypoint || []).length < 2).map(f => f.id));
  const orphan = [...shapes.keys(), ...edgesDi.keys()].filter(id => !byId.has(id));
  if (!plane) add('S5', 'FAIL', 'no BPMNDiagram/BPMNPlane');
  else if (missing.length || orphan.length) add('S5', 'FAIL', `DI incomplete. missing: ${missing.join(', ') || '-'}; orphan DI: ${orphan.join(', ') || '-'}`);
  else PASS('S5', 'every flow node has a shape, every flow an edge with ≥2 waypoints');
}

// ---------- Compatibility ----------
const OK = new Set(['StartEvent', 'EndEvent', 'UserTask', 'ServiceTask', 'ScriptTask', 'SendTask', 'SubProcess', 'ExclusiveGateway', 'ParallelGateway', 'InclusiveGateway', 'BoundaryEvent', 'IntermediateCatchEvent', 'SequenceFlow']);
{
  const bad = [];
  for (const e of els) {
    const t = T(e);
    if (!OK.has(t)) bad.push(`${e.id}:${t}`);
    const defs = (e.eventDefinitions || []).map(d => d.$type.replace('bpmn:', ''));
    if (t === 'BoundaryEvent' && !defs.every(d => d === 'TimerEventDefinition' || d === 'MessageEventDefinition')) bad.push(`${e.id}: boundary ${defs} never fires`);
    if (t === 'IntermediateCatchEvent' && !defs.every(d => d === 'TimerEventDefinition')) bad.push(`${e.id}: intermediate ${defs} does not wait`);
    if (t === 'EndEvent' && defs.length) bad.push(`${e.id}: end event definitions (${defs}) are ignored`);
    if (t === 'StartEvent' && defs.length) bad.push(`${e.id}: start event definitions (${defs}) are not supported`);
    if (/TimerEventDefinition/.test(defs.join()) && (e.eventDefinitions[0].timeCycle)) bad.push(`${e.id}: timeCycle is not supported`);
  }
  if (definitions.rootElements.some(r => r.$type === 'bpmn:Collaboration')) bad.push('pools/collaboration present (technical: start needs a single process; the designer settings need a single Process root)');
  if (processes.some(p => p.laneSets?.length)) bad.push('lanes present (house rule: no swimlanes; the engine ignores them)');
  bad.length ? add('C1', 'FAIL', `unsupported elements: ${bad.join(', ')}`) : PASS('C1', 'only engine-executable elements');
}
const uts = nodes.filter(n => T(n) === 'UserTask');
const utSettings = n => ext(n, 'Shesha:UserTaskSettings')[0];
const allDecisions = new Map();
for (const n of nodes) {
  const s = T(n) === 'UserTask' ? utSettings(n) : T(n) === 'StartEvent' ? ext(n, 'Shesha:StartEventSettings')[0] : null;
  for (const d of s?.userDecisions?.decision || []) allDecisions.set(d.uid, { node: n, d });
}
{
  const bad = [];
  for (const n of uts) if (!(utSettings(n)?.userDecisions?.decision || []).length) bad.push(n.id);
  for (const n of nodes.filter(n => T(n) === 'StartEvent')) { const s = ext(n, 'Shesha:StartEventSettings')[0]; if (s?.formId && !(s.userDecisions?.decision || []).length) bad.push(n.id); }
  bad.length ? add('C2', 'FAIL', `needs ≥1 Shesha:userDecision (engine requires a DecisionUid): ${bad.join(', ')}`) : PASS('C2', 'every user task / form start event has decisions');
}
{
  const bad = [], warn = [];
  for (const n of uts) {
    const s = utSettings(n);
    if (!s) { bad.push(`${n.id}: no Shesha:userTaskSettings`); continue; }
    if (!s.formId?.name) bad.push(`${n.id}: no form`);
    const a = s.assignees;
    if (!a || (!a.useExpression && !(a.assignee || []).length) || (a.useExpression && !String(a.expression || '').trim())) bad.push(`${n.id}: no assignees`);
    if (a?.useExpression) {
      // The engine evaluates assignee expressions of every processStart task when each instance starts (engine-evidence §10.2),
      // so an expression that depends on data not set yet can fail or stall the start.
      const pi = s.progressIndicatorSettings;
      const atStart = !n.loopCharacteristics && !parentOf.get(n.id) && !String(s.explicitUidExpression || '').trim() && pi?.showOnIndicator !== false && String(pi?.showOnIndicator) !== 'false' && !/taskStart/i.test(pi?.inclusionTrigger || '');
      if (atStart) warn.push(`${n.id}: assignee expression is evaluated when every instance STARTS (inclusionTrigger is processStart); set progress.trigger "taskStart" unless the expression is safe on a new instance`);
    }
    for (const x of a?.assignee || []) {
      const v = x.roleId || x.personId || x.positionId || x.propertyPath;
      if (x.$type !== 'Shesha:UserTaskInitiatorAssignee' && !v) bad.push(`${n.id}: ${x.$type} without id/path`);
      const isId = !!(x.roleId || x.personId || x.positionId);
      if (/^<.*>$|TODO|PLACEHOLDER/i.test(v || '')) {
        // WorkflowHelper.CreateProgressIndicatorItemsAsync (start of every instance) loads the static assignees of each user task
        // that is not itself multi-instance, has no explicitUidExpression and joins the progress indicator at process start.
        // A non-GUID id there throws "Unrecognized Guid format" and no instance can start.
        const pi = s.progressIndicatorSettings;
        const atStart = !n.loopCharacteristics && !String(s.explicitUidExpression || '').trim() && pi?.showOnIndicator !== false && String(pi?.showOnIndicator) !== 'false' && !/taskStart/i.test(pi?.inclusionTrigger || '');
        if (atStart) bad.push(`${n.id}: placeholder assignee "${v}" is resolved when every instance STARTS (progress indicator): the workflow cannot start until it is replaced with a real id`);
        else warn.push(`${n.id}: placeholder assignee "${v}" fails when the task is reached; replace it before running`);
      } else if (isId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) bad.push(`${n.id}: assignee id "${v}" is not a GUID (the engine parses it as one)`);
    }
  }
  bad.length ? add('C3', 'FAIL', bad.concat(warn).join('; ')) : warn.length ? add('C3', 'WARN', warn.join('; ')) : PASS('C3', 'user tasks have form + assignees');
}
const isGw = n => /Gateway$/.test(T(n));
const condOf = f => ext(f, 'Shesha:SequenceFlowSettings')[0];
const hasCond = f => { const c = condOf(f); if (!c) return false; return c.transitionConditionType === 'javascript' ? !!String(c.transitionConditionJsExpression || '').trim() : !!String(c.transitionCondition || '').trim(); };
{
  const bad = flows.filter(f => hasCond(f) && !isGw(f.sourceRef)).map(f => `${f.id} (from ${T(f.sourceRef)} ${f.sourceRef.id})`);
  bad.length ? add('C4', 'FAIL', `conditions on non-gateway flows are ignored by the engine: ${bad.join(', ')}`) : PASS('C4', 'conditions only on gateway outflows');
}
{
  const bad = [], warn = [];
  for (const g of nodes.filter(n => T(n) === 'ExclusiveGateway' || T(n) === 'InclusiveGateway')) {
    const out = g.outgoing || [];
    if (out.length < 2) continue;
    const dead = out.filter(f => f !== g.default && !hasCond(f));
    if (dead.length) bad.push(`${g.id}: unconditioned non-default flow(s) ${dead.map(f => f.id).join(',')} can never be taken`);
    if (!g.default) warn.push(`${g.id} has no default flow: if no condition matches the token stalls silently`);
  }
  bad.length ? add('C5', 'FAIL', bad.join('; ')) : warn.length ? add('C5', 'WARN', warn.join('; ')) : PASS('C5', 'branching gateways: all non-default flows conditioned, defaults set');
}
{
  const bad = [];
  const vars = [];
  const walk = (o, f) => { if (Array.isArray(o)) o.forEach(x => walk(x, f)); else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (k === 'var') vars.push([f, v]); walk(v, f); } };
  for (const f of flows) {
    const c = condOf(f); if (!c || c.transitionConditionType === 'javascript' || !c.transitionCondition) continue;
    let j; try { j = JSON.parse(c.transitionCondition); } catch { bad.push(`${f.id}: invalid jsonLogic`); continue; }
    walk(j, f);
    const s = JSON.stringify(j);
    for (const m of s.matchAll(/\{"==":\[\{"var":"lastUserDecision"\},"([^"]+)"\]\}/g)) if (!allDecisions.has(m[1])) bad.push(`${f.id}: decision uid ${m[1]} does not exist in this workflow`);
  }
  for (const [f, v] of vars) if (!(v === 'lastUserDecision' || /^workflow\./.test(v))) bad.push(`${f.id}: jsonLogic var "${v}" is not visible (only lastUserDecision and workflow.*; use javascript for process variables)`);
  bad.length ? add('C6', 'FAIL', bad.join('; ')) : PASS('C6', 'jsonLogic valid; vars and decision uids resolve');
}
{
  const bad = [];
  for (const n of nodes.filter(n => T(n) === 'ServiceTask')) {
    const id = ext(n, 'Shesha:ServiceTaskSettings')[0]?.serviceTaskType;
    if (!id?.name || !id?.module) bad.push(`${n.id}: missing serviceTaskIdentifier module/name`);
    else if (!/^[A-Za-z_][\w]*(\.[A-Za-z_]\w*)+$/.test(id.name)) bad.push(`${n.id}: "${id.name}" is not a C# full type name`);
  }
  for (const n of nodes.filter(n => T(n) === 'SendTask')) if (!ext(n, 'Shesha:SendTaskSettings')[0]?.notificationId?.name) bad.push(`${n.id}: send task without notification (engine throws)`);
  for (const n of nodes.filter(n => T(n) === 'ScriptTask')) if (!ext(n, 'Shesha:ScriptTaskSettings')[0]?.script) bad.push(`${n.id}: script task without Shesha:javaScript`);
  bad.length ? add('C7', 'FAIL', bad.join('; ')) : PASS('C7', 'service/send/script task settings complete');
}
{
  const warn = [];
  const camel = /^[a-z][A-Za-z0-9]*$/;
  for (const n of uts) { const a = utSettings(n)?.alias; if (a && !camel.test(a)) warn.push(`${n.id} alias "${a}" not camelCase`); }
  const seen = new Map();
  for (const [uid, { node, d }] of allDecisions) {
    if (d.alias && !camel.test(d.alias)) warn.push(`decision "${d.label}" alias "${d.alias}" not camelCase`);
    // The designer generates 21-char nanoids. A readable identifier is also accepted: existing forms and scripts may hard-code
    // such uids, and a live definition's uids must be preserved, not regenerated.
    if (!/^[A-Za-z0-9_-]{21}$/.test(uid) && !/^[A-Za-z][A-Za-z0-9_-]{2,63}$/.test(uid)) warn.push(`decision uid "${uid}" is neither a 21-char nanoid nor a readable identifier (letters, digits, "_" and "-", starting with a letter)`);
  }
  for (const n of nodes) if (/Task$/.test(T(n)) && !n.name) warn.push(`${n.id} has no name`);
  warn.length ? add('C8', 'WARN', warn.join('; ')) : PASS('C8', 'naming conventions (camelCase aliases, nanoid uids, named tasks)');
}

{
  // A message is delivered to every waiting subscription with that name (WorkflowHelper.EmitMessageAsync).
  // Inside a multi-instance task/subprocess a fixed name therefore fires the boundary of every instance.
  const bad = [];
  const isMulti = x => !!x?.loopCharacteristics;
  for (const b of nodes.filter(n => T(n) === 'BoundaryEvent')) {
    const def = (b.eventDefinitions || [])[0];
    if (def?.$type !== 'bpmn:MessageEventDefinition') continue;
    const set = ext(def, 'Shesha:MessageEventSettings')[0];
    let p = b.attachedToRef, multi = isMulti(p) ? p : null;
    for (let q = parentOf.get(p?.id); q && !multi; q = parentOf.get(q.id)) if (isMulti(q)) multi = q;
    if (!multi) continue;
    const parallel = String(multi.loopCharacteristics?.isSequential) !== 'true';
    const perItemName = set?.nameUseExpression === true || set?.nameUseExpression === 'true';
    if (!perItemName) bad.push(`${b.id} ("${set?.name}") sits inside a multi-instance scope with a fixed message name: one emit fires it for every instance`);
    // Engine defect (verified by execution 2026-11-24): ActivityIdentifier.Equals ignores ExplicitId (BpmnEngine State/Structures.cs),
    // so TriggerEventAsync's SingleOrDefault over suspended executions throws "Sequence contains more than one matching element"
    // as soon as two parallel items wait on the same task. Per-item names do not help.
    if (parallel) bad.push(`${b.id} is a message boundary on "${p?.name || p?.id}" inside a PARALLEL multi-instance scope: the engine cannot trigger it while two or more items wait on that task (ActivityIdentifier ignores the explicit id). Model the side process as a separate workflow started from code (production: pd-approvals referral definitions), or move the boundary outside the per-item scope`);
  }
  bad.length ? add('C9', 'FAIL', bad.join('; ')) : PASS('C9', 'message boundaries can be triggered (none inside parallel multi-instance scopes; names correlated)');
}
{
  // The engine finds an existing WorkflowTask by explicit id ALONE when one is set (WorkflowHelper.cs ~1904-1907):
  // two user tasks whose explicitUidExpression yields the same value (e.g. both "return unit.id;") share one task
  // record. The second task's todos appear under the first task's name. Each expression must include a task-specific part.
  const byExpr = new Map();
  for (const n of uts) {
    const e = String(utSettings(n)?.explicitUidExpression || '').replace(/\s+/g, ' ').trim();
    if (!e) continue;
    if (!byExpr.has(e)) byExpr.set(e, []);
    byExpr.get(e).push(n);
  }
  const bad = [...byExpr].filter(([, ns]) => ns.length > 1).map(([e, ns]) => `${ns.map(n => `"${n.name || n.id}"`).join(' and ')} share explicitUidExpression \`${e}\`: prefix each with its task alias (e.g. return 'submitReport:' + String(unit.id);)`);
  bad.length ? add('C10', 'FAIL', bad.join('; ')) : PASS('C10', 'explicit task ids are unique per task');
}

// ---------- Logical ----------
const outs = n => (n.outgoing || []).filter(f => flows.includes(f));
const boundaryOf = n => nodes.filter(b => T(b) === 'BoundaryEvent' && b.attachedToRef === n);
const succ = n => outs(n).map(f => f.targetRef).concat(boundaryOf(n)).concat(T(n) === 'SubProcess' ? nodes.filter(c => parentOf.get(c.id) === n && T(c) === 'StartEvent') : []);
{
  const starts = nodes.filter(n => T(n) === 'StartEvent' && !parentOf.get(n.id));
  const seen = new Set(); const st = [...starts];
  while (st.length) { const n = st.pop(); if (seen.has(n.id)) continue; seen.add(n.id); succ(n).forEach(x => st.push(x)); }
  // nodes inside a reached subprocess are reached via its start; nodes reached inside subprocess → continue to subprocess outflows
  const unreached = nodes.filter(n => !seen.has(n.id));
  starts.length !== 1 ? add('L1', 'FAIL', `expected exactly 1 top-level start event, found ${starts.length}`) :
    unreached.length ? add('L1', 'FAIL', `unreachable from start: ${unreached.map(n => `${n.id}(${n.name || T(n)})`).join(', ')}`) : PASS('L1', 'all nodes reachable from start');
}
{
  const ends = nodes.filter(n => T(n) === 'EndEvent');
  const canEnd = new Set(ends.map(e => e.id));
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of nodes) if (!canEnd.has(n.id)) {
      const ok = succ(n).some(x => canEnd.has(x.id)) || (parentOf.get(n.id) && T(n) === 'EndEvent');
      if (ok) { canEnd.add(n.id); changed = true; }
    }
    for (const sp of nodes.filter(n => T(n) === 'SubProcess')) if (!canEnd.has(sp.id) && outs(sp).some(f => canEnd.has(f.targetRef.id))) { canEnd.add(sp.id); changed = true; }
  }
  // Side branches of NON-interrupting boundary events must end implicitly (no end event): a root end event would
  // complete the whole workflow. Nodes only reachable from such a boundary may therefore have no path to an end.
  const sideBranch = new Set();
  for (const b of nodes.filter(n => T(n) === 'BoundaryEvent' && n.cancelActivity === false)) {
    const st = outs(b).map(f => f.targetRef);
    while (st.length) { const n = st.pop(); if (sideBranch.has(n.id)) continue; sideBranch.add(n.id); outs(n).forEach(f => st.push(f.targetRef)); }
  }
  const dead = nodes.filter(n => !canEnd.has(n.id) && T(n) !== 'BoundaryEvent' && !(parentOf.get(n.id) && canEnd.has(parentOf.get(n.id).id)));
  const realDead = dead.filter(n => !sideBranch.has(n.id));
  const sideEnds = nodes.filter(n => sideBranch.has(n.id) && T(n) === 'EndEvent' && !parentOf.get(n.id));
  if (realDead.length) add('L2', 'FAIL', `dead ends (cannot reach an end event): ${realDead.map(n => `${n.id}(${n.name || T(n)})`).join(', ')}`);
  else if (sideEnds.length) add('L2', 'FAIL', `root end event(s) ${sideEnds.map(n => n.id).join(', ')} on a non-interrupting boundary branch would complete the whole workflow — end that branch implicitly (no outgoing flow)`);
  else PASS('L2', `every node can reach an end event${dead.length ? ` (implicit ends on non-interrupting boundary branches: ${dead.map(n => n.id).join(', ')})` : ''}`);
}
{
  const warn = nodes.filter(n => !isGw(n) && T(n) !== 'BoundaryEvent' && outs(n).length > 1).map(n => `${n.id}(${n.name || T(n)}) has ${outs(n).length} outflows → implicit PARALLEL fork`);
  warn.length ? add('L3', 'FAIL', warn.join('; ') + ' (route decisions through an exclusive gateway; use a parallel gateway for intended forks)') : PASS('L3', 'no implicit forks from tasks/events');
}
{
  const bad = [], warn = [];
  for (const g of nodes.filter(n => T(n) === 'ParallelGateway' && outs(n).length > 1)) {
    for (const f of outs(g)) {
      const seen = new Set(); const st = [[f.targetRef, false]];
      while (st.length) {
        const [n, conditional] = st.pop(); if (seen.has(n.id)) continue; seen.add(n.id);
        if (T(n) === 'ParallelGateway' && (n.incoming || []).length > 1) continue;
        if (T(n) === 'EndEvent' && !parentOf.get(n.id)) {
          (conditional ? warn : bad).push(`branch ${f.id} of ${g.id} can reach end ${n.id} before a parallel join${conditional ? ' via a conditional gateway — confirm that condition cannot be true while the split is active' : ''} (a root end completes the whole workflow)`);
          break;
        }
        const cond = conditional || (/^(Exclusive|Inclusive)Gateway$/.test(T(n)) && outs(n).length > 1);
        outs(n).forEach(x => st.push([x.targetRef, cond]));
      }
    }
  }
  bad.length ? add('L4', 'FAIL', bad.join('; ')) : warn.length ? add('L4', 'WARN', warn.join('; ')) : PASS('L4', 'parallel branches join before ending');
}
{
  const bad = [], warn = [];
  for (const n of [...uts, ...nodes.filter(n => T(n) === 'StartEvent')]) {
    const s = T(n) === 'UserTask' ? utSettings(n) : ext(n, 'Shesha:StartEventSettings')[0];
    const ds = s?.userDecisions?.decision || [];
    if (ds.length < 2) continue;
    // follow single-outflow non-gateway chain to the deciding gateway
    let cur = n, hops = 0;
    while (cur && !isGw(cur) && outs(cur).length === 1 && hops++ < 6) cur = outs(cur)[0].targetRef;
    if (!cur || T(cur) !== 'ExclusiveGateway') { warn.push(`${n.id}(${n.name}) has ${ds.length} decisions but no exclusive gateway routes them — all decisions take the same path`); continue; }
    const covered = new Set();
    for (const f of outs(cur)) { const c = condOf(f); for (const m of String(c?.transitionCondition || '').matchAll(/"lastUserDecision"\},"([^"]+)"/g)) covered.add(m[1]); }
    const codeHandled = new Set(String(opt('--code-handled') || '').split(',').map(s => s.trim()).filter(Boolean));
    const uncovered = ds.filter(d => !covered.has(d.uid) && !codeHandled.has(d.alias));
    const jsGate = outs(cur).some(f => condOf(f)?.transitionConditionType === 'javascript');
    if (uncovered.length && !cur.default && !jsGate) bad.push(`${n.id}(${n.name}): decisions [${uncovered.map(d => d.label).join(', ')}] not routed by ${cur.id} and no default → token stalls`);
    else if (uncovered.length) warn.push(`${n.id}(${n.name}): decisions [${uncovered.map(d => d.label).join(', ')}] fall to ${cur.default ? 'default flow ' + cur.default.id : 'javascript conditions'} — confirm intended`);
  }
  bad.length ? add('L5', 'FAIL', bad.join('; ')) : warn.length ? add('L5', 'WARN', warn.join('; ')) : PASS('L5', 'every decision explicitly routed');
}
{
  const req = opt('--require');
  if (req) {
    const r = JSON.parse(readFileSync(req, 'utf8'));
    const names = new Set(nodes.map(n => (n.name || '').trim().toLowerCase()));
    const missing = (r.activities || []).filter(a => !names.has(a.trim().toLowerCase()));
    const ends = nodes.filter(n => T(n) === 'EndEvent').map(n => (n.name || '').toLowerCase());
    const missingEnds = (r.endStates || []).filter(e => !ends.includes(e.toLowerCase()));
    const decs = [...allDecisions.values()].map(x => `${x.node.name}.${x.d.label}`.toLowerCase());
    const missingDec = (r.decisions || []).filter(d => !decs.includes(d.toLowerCase()));
    const m = [...missing.map(x => `activity "${x}"`), ...missingEnds.map(x => `end "${x}"`), ...missingDec.map(x => `decision "${x}"`)];
    m.length ? add('L6', 'FAIL', `approved design items missing: ${m.join(', ')}`) : PASS('L6', 'all approved activities, decisions and end states present');
  } else add('L6', 'SKIP', 'no --require file given (approved-design coverage not checked)');
}

// ---------- Visual ----------
const box = id => { const b = shapes.get(id)?.bounds; return b && { x: b.x, y: b.y, w: b.width, h: b.height }; };
const lbl = d => { const b = d?.label?.bounds; return b && { x: b.x, y: b.y, w: b.width, h: b.height }; };
const inter = (a, b, pad = 0) => a.x < b.x + b.w - pad && b.x < a.x + a.w - pad && a.y < b.y + b.h - pad && b.y < a.y + a.h - pad;
const contains = (o, i) => i.x >= o.x && i.y >= o.y && i.x + i.w <= o.x + o.w && i.y + i.h <= o.y + o.h;
const ancestors = id => { const a = []; let p = parentOf.get(id); while (p) { a.push(p.id); p = parentOf.get(p.id); } return a; };
{
  const bad = [];
  const list = nodes.filter(n => T(n) !== 'BoundaryEvent').map(n => [n, box(n.id)]).filter(x => x[1]);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const [a, A] = list[i], [b, B] = list[j];
    if (ancestors(a.id).includes(b.id) || ancestors(b.id).includes(a.id)) continue;
    if (inter(A, B)) bad.push(`${a.id}×${b.id}`);
  }
  bad.length ? add('V1', 'FAIL', `overlapping shapes: ${bad.join(', ')}`) : PASS('V1', 'no overlapping shapes');
}
const edgePts = new Map([...edgesDi].map(([id, d]) => [id, (d.waypoint || []).map(p => ({ x: p.x, y: p.y }))]));
const segs = [...edgePts].flatMap(([id, pts]) => pts.slice(1).map((p, i) => ({ id, a: pts[i], b: p })));
{
  const bad = [];
  const labels = [];
  for (const [id, d] of shapes) { const l = lbl(d); if (l) labels.push([id, l]); }
  for (const [id, d] of edgesDi) { const l = lbl(d); if (l) labels.push([id, l]); }
  for (const [id, l] of labels) {
    for (const n of nodes) { const B = box(n.id); if (B && n.id !== id && !ancestors(id).includes(n.id) && T(n) !== 'SubProcess' && inter(l, B, 2)) bad.push(`label of ${id} overlaps ${n.id}`); }
    for (const [id2, l2] of labels) if (id2 > id && inter(l, l2, 1)) bad.push(`label ${id} overlaps label ${id2}`);
    for (const s of segs) if (s.id !== id && !(edgePts.get(s.id)?.length && byId.get(s.id)?.sourceRef?.id === id) && segBox(s, l)) { bad.push(`label of ${id} overlaps edge ${s.id}`); break; }
  }
  bad.length ? add('V2', 'FAIL', bad.slice(0, 12).join('; ')) : PASS('V2', `no label overlaps (${labels.length} labels)`);
}
function segBox(s, B) {
  const x1 = Math.min(s.a.x, s.b.x), x2 = Math.max(s.a.x, s.b.x), y1 = Math.min(s.a.y, s.b.y), y2 = Math.max(s.a.y, s.b.y);
  return x2 > B.x + 1 && x1 < B.x + B.w - 1 && y2 > B.y + 1 && y1 < B.y + B.h - 1;
}
{
  const bad = [];
  for (const s of segs) {
    const f = byId.get(s.id);
    for (const n of nodes) {
      if (n === f?.sourceRef || n === f?.targetRef || T(n) === 'SubProcess') continue;
      if (T(n) === 'BoundaryEvent' && n === f?.sourceRef) continue;
      const B = box(n.id); if (B && segBox(s, { x: B.x + 2, y: B.y + 2, w: B.w - 4, h: B.h - 4 })) bad.push(`${s.id} through ${n.id}(${n.name || T(n)})`);
    }
  }
  const u = [...new Set(bad)];
  u.length ? add('V3', 'FAIL', `edges pass through shapes: ${u.join(', ')}`) : PASS('V3', 'no edge passes through an unrelated shape');
}
{
  let n = 0; const pairs = [];
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], t = segs[j]; if (s.id === t.id) continue;
    const hs = s.a.y === s.b.y, ht = t.a.y === t.b.y; if (hs === ht) continue;
    const [H, V] = hs ? [s, t] : [t, s];
    const x = V.a.x, y = H.a.y;
    if (x > Math.min(H.a.x, H.b.x) + 0.5 && x < Math.max(H.a.x, H.b.x) - 0.5 && y > Math.min(V.a.y, V.b.y) + 0.5 && y < Math.max(V.a.y, V.b.y) - 0.5) { n++; pairs.push(`${s.id}×${t.id}`); }
  }
  n > maxCrossings ? add('V4', 'FAIL', `${n} edge crossings (max ${maxCrossings}): ${pairs.slice(0, 10).join(', ')}`) : n ? add('V4', 'WARN', `${n} crossing(s) within allowance: ${pairs.join(', ')}`) : PASS('V4', 'no edge crossings');
}
{
  const diag = segs.filter(s => s.a.x !== s.b.x && s.a.y !== s.b.y).map(s => s.id);
  const u = [...new Set(diag)];
  u.length ? add('V5', 'FAIL', `non-orthogonal edges: ${u.join(', ')}`) : PASS('V5', 'all edges orthogonal');
  const overl = [];
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], t = segs[j]; if (s.id === t.id) continue;
    const sameH = s.a.y === s.b.y && t.a.y === t.b.y && s.a.y === t.a.y && Math.min(Math.max(s.a.x, s.b.x), Math.max(t.a.x, t.b.x)) - Math.max(Math.min(s.a.x, s.b.x), Math.min(t.a.x, t.b.x)) > 2;
    const sameV = s.a.x === s.b.x && t.a.x === t.b.x && s.a.x === t.a.x && Math.min(Math.max(s.a.y, s.b.y), Math.max(t.a.y, t.b.y)) - Math.max(Math.min(s.a.y, s.b.y), Math.min(t.a.y, t.b.y)) > 2;
    const shareEnd = byId.get(s.id)?.targetRef === byId.get(t.id)?.targetRef || byId.get(s.id)?.sourceRef === byId.get(t.id)?.sourceRef;
    if ((sameH || sameV) && !shareEnd) overl.push(`${s.id}∥${t.id}`);
  }
  const uo = [...new Set(overl)];
  uo.length ? add('V6', 'FAIL', `edges overlap each other: ${uo.join(', ')}`) : PASS('V6', 'no overlapping edge segments');
}
{
  const start = nodes.find(n => T(n) === 'StartEvent' && !parentOf.get(n.id));
  const S = start && box(start.id);
  const top = nodes.filter(n => !parentOf.get(n.id)).map(n => box(n.id)).filter(Boolean);
  const bad = [];
  if (S && top.some(b => b.x < S.x - 1)) bad.push('start event is not the left-most element');
  // forward edges (not closing a cycle) must not point left
  const seen = new Map(); const backEdges = new Set();
  const dfs = n => { seen.set(n.id, 1); for (const f of outs(n)) { const s = seen.get(f.targetRef.id); if (s === 1) backEdges.add(f.id); else if (!s) dfs(f.targetRef); } for (const b of boundaryOf(n)) if (!seen.get(b.id)) dfs(b); seen.set(n.id, 2); };
  if (start) dfs(start);
  // an edge is a legitimate loop if its target can reach its source (it closes a cycle)
  const reaches = (from, to) => { const seen = new Set(); const st = [from]; while (st.length) { const n = st.pop(); if (n === to) return true; if (seen.has(n.id)) continue; seen.add(n.id); succ(n).forEach(x => st.push(x)); } return false; };
  for (const f of flows) if (!backEdges.has(f.id) && !reaches(f.targetRef, f.sourceRef)) { const a = box(f.sourceRef.id), b = box(f.targetRef.id); if (a && b && b.x + b.w / 2 < a.x + a.w / 2 - 1) bad.push(`forward flow ${f.id} runs right-to-left`); }
  const xs = top.flatMap(b => [b.x, b.x + b.w]), ys = top.flatMap(b => [b.y, b.y + b.h]);
  const W = Math.max(...xs) - Math.min(...xs), H = Math.max(...ys) - Math.min(...ys);
  if (H > W * 1.2) bad.push(`diagram is taller (${Math.round(H)}) than wide (${Math.round(W)}): not left-to-right`);
  bad.length ? add('V7', 'FAIL', bad.join('; ')) : PASS('V7', `left-to-right progression (${Math.round(W)}×${Math.round(H)})`);
}

{
  const dup = [];
  for (const g of nodes.filter(isGw)) {
    const byT = new Map();
    for (const f of outs(g)) byT.set(f.targetRef.id, [...(byT.get(f.targetRef.id) || []), f.id]);
    for (const [t, fs] of byT) if (fs.length > 1) dup.push(`${g.id} → ${t} via ${fs.join(', ')}`);
  }
  dup.length ? add('V8', 'WARN', `several flows from one gateway to the same target (merge them into one flow with an OR of decisions; stacked labels are ambiguous): ${dup.join('; ')}`) : PASS('V8', 'one flow per gateway target');
}

function finish() {
  const order = { FAIL: 0, WARN: 1, SKIP: 2, PASS: 3 };
  const summary = { file, fail: results.filter(r => r.status === 'FAIL').length, warn: results.filter(r => r.status === 'WARN').length, pass: results.filter(r => r.status === 'PASS').length, results };
  const jsonOut = opt('--json'); if (jsonOut) writeFileSync(jsonOut, JSON.stringify(summary, null, 2));
  console.log(`# Validation: ${file}`);
  console.log(`FAIL ${summary.fail} · WARN ${summary.warn} · PASS ${summary.pass}\n`);
  for (const r of results.slice().sort((a, b) => order[a.status] - order[b.status] || a.id.localeCompare(b.id))) console.log(`${r.status.padEnd(4)} ${r.id.padEnd(3)} ${r.msg}`);
  process.exit(summary.fail ? 1 : 0);
}
finish();
