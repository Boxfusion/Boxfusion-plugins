// Transient process spec: load, normalise, and check before BPMN generation.
// The spec is a working representation only. The BPMN XML (WorkflowDefinition.WorkflowSchema) is the source of truth.
import { bpmnId, nanoid } from './ids.mjs';

export const EXECUTABLE = new Set([
  'startEvent', 'endEvent', 'userTask', 'serviceTask', 'scriptTask', 'sendTask', 'subProcess',
  'exclusiveGateway', 'parallelGateway', 'inclusiveGateway', 'boundaryEvent', 'intermediateCatchEvent',
]);
export const ROLES = new Set(['main', 'alt', 'exception', 'loop']);
const OUTCOME = { positive: 1, negative: 2, neutral: 3, 1: 1, 2: 2, 3: 3 };

export class SpecError extends Error {}

function formRef(v, module) {
  if (!v) return null;
  if (typeof v === 'string') return { module, name: v };
  return { module: v.module || module, name: v.name };
}

/** Normalise a spec (recursively for subprocesses). Returns { process, nodes, flows, errors }. */
export function normalise(spec) {
  const errors = [];
  const module = spec.process?.module;
  if (!module) errors.push('process.module is required');
  if (!spec.process?.name) errors.push('process.name is required');
  const ctx = { module, errors, decisions: new Map(), ids: new Set(), defaults: spec.defaults || {}, generatedUids: [] };
  const scope = normScope(spec.nodes || [], spec.flows || [], ctx, null);
  const process = {
    id: spec.process?.bpmnId || bpmnId('process', spec.process?.name || 'process').replace('Element_', 'Process_'),
    name: spec.process?.name,
    module,
    isStartable: spec.process?.isStartable !== false,
    detailsForm: formRef(spec.process?.detailsForm, module),
    subStatusRefList: formRef(spec.process?.subStatusRefList, module),
    notifications: spec.process?.notifications || null,
    workflowDefinitionClass: spec.workflowDefinitionClass || null,
  };
  // second pass: resolve decision references in conditions now that all decisions are known
  resolveConditions(scope, ctx);
  return { process, ...scope, errors, generatedUids: ctx.generatedUids };
}

function normScope(rawNodes, rawFlows, ctx, parentId) {
  const nodes = [];
  for (const n of rawNodes) {
    if (!n.id) { ctx.errors.push(`node without id: ${JSON.stringify(n).slice(0, 80)}`); continue; }
    if (ctx.ids.has(n.id)) ctx.errors.push(`duplicate node id "${n.id}"`);
    ctx.ids.add(n.id);
    if (!EXECUTABLE.has(n.type)) {
      ctx.errors.push(`node "${n.id}": type "${n.type}" is not executable on the Shesha engine (see references/shesha-engine-rules.md)`);
      continue;
    }
    const node = { ...n, parent: parentId, bpmnId: n.bpmnId || (n.type === 'startEvent' && !parentId ? 'StartEvent_1' : bpmnId(n.type, n.id)) };
    if (n.type === 'userTask' || (n.type === 'startEvent' && (n.form || n.decisions))) {
      node.form = formRef(n.form, ctx.module);
      node.decisions = (n.decisions || []).map((d, i) => {
        const dd = typeof d === 'string' ? { alias: d, label: d } : { ...d };
        if (!dd.uid) {
          // Pin the generated uid on the raw spec so build.mjs can write it back: a rebuild must not change uids that
          // forms and running instances already use.
          dd.uid = nanoid();
          if (typeof d === 'string') n.decisions[i] = { alias: d, label: d, uid: dd.uid }; else d.uid = dd.uid;
          ctx.generatedUids.push(`${n.id}.${dd.alias || dd.label} = ${dd.uid}`);
        }
        if (dd.outcome !== undefined) dd.outcome = OUTCOME[dd.outcome];
        if (!dd.label) ctx.errors.push(`node "${n.id}": decision without label`);
        if (dd.alias) ctx.decisions.set(`${n.id}.${dd.alias}`, dd.uid);
        ctx.decisions.set(`${n.id}.${dd.label}`, ctx.decisions.get(`${n.id}.${dd.label}`) || dd.uid);
        return dd;
      });
      if (n.type === 'userTask' && node.decisions.length === 0) ctx.errors.push(`userTask "${n.id}" needs at least one decision (engine requires a DecisionUid to complete a task)`);
      if (n.type === 'userTask' && !node.form) ctx.errors.push(`userTask "${n.id}" has no form`);
      if (n.type === 'userTask' && !n.assigneeExpression && !(n.assignees || []).length) ctx.errors.push(`userTask "${n.id}" has no assignees (nobody would receive it)`);
      node.assignees = (n.assignees || []).map(a => ({ ...a, uid: a.uid || nanoid() }));
    }
    if (n.type === 'serviceTask') {
      if (!n.class) ctx.errors.push(`serviceTask "${n.id}" needs "class" (C# full type name)`);
      node.serviceModule = n.module || ctx.module;
    }
    if (n.type === 'scriptTask' && !n.script) ctx.errors.push(`scriptTask "${n.id}" needs "script"`);
    if (n.type === 'sendTask') {
      if (!n.notification) ctx.errors.push(`sendTask "${n.id}" needs "notification" (engine throws without it)`);
      node.notification = formRef(n.notification, ctx.module);
      node.recipients = (n.recipients || []).map(r => ({ ...r, uid: r.uid || nanoid() }));
    }
    if (n.type === 'boundaryEvent') {
      if (!n.attachedTo) ctx.errors.push(`boundaryEvent "${n.id}" needs attachedTo`);
      if (!['timer', 'message'].includes(n.event)) ctx.errors.push(typeof n.event === 'object' ? `boundaryEvent "${n.id}": "event" is a string ("timer" or "message"); put duration/date/calculator/message on the node itself, e.g. { "type": "boundaryEvent", "event": "timer", "duration": "P3D" }` : `boundaryEvent "${n.id}": event must be "timer" or "message" (error/signal/escalation never fire on this engine)`);
      if (n.event === 'message' && !n.message && !n.messageExpression) ctx.errors.push(`boundaryEvent "${n.id}": message boundary needs "message" (fixed name) or "messageExpression" (JS returning the name, e.g. per multi-instance item)`);
    }
    if (n.type === 'intermediateCatchEvent' && n.event !== 'timer') ctx.errors.push(`intermediateCatchEvent "${n.id}": only timer is supported (message catch does not wait)`);
    if (n.type === 'subProcess') {
      const inner = normScope(n.nodes || [], n.flows || [], ctx, n.id);
      node.nodes = inner.nodes; node.flows = inner.flows;
    }
    nodes.push(node);
  }
  const byId = new Map(nodes.map(n => [n.id, n]));
  for (const n of nodes) if (n.type === 'boundaryEvent') {
    const host = byId.get(n.attachedTo);
    if (host) n.attachedToBpmnId = host.bpmnId;
    else ctx.errors.push(`boundaryEvent "${n.id}": attachedTo "${n.attachedTo}" not found in the same scope`);
  }
  const flows = rawFlows.map((f, i) => {
    const src = byId.get(f.from), tgt = byId.get(f.to);
    if (!src) ctx.errors.push(`flow #${i} (${f.from}→${f.to}): source not found in scope`);
    if (!tgt) ctx.errors.push(`flow #${i} (${f.from}→${f.to}): target not found in scope`);
    if (f.role && !ROLES.has(f.role)) ctx.errors.push(`flow ${f.from}→${f.to}: role must be one of ${[...ROLES]}`);
    return { ...f, role: f.role || 'main', bpmnId: f.bpmnId || bpmnId('flow', `${parentId || ''}/${f.from}->${f.to}#${f.label || ''}`), srcNode: src, tgtNode: tgt };
  });
  return { nodes, flows };
}

function resolveConditions(scope, ctx) {
  for (const f of scope.flows) {
    const w = f.when;
    if (w) {
      if (w.decision || w.decisions) {
        const refs = w.decisions || [w.decision];
        f.decisionUids = refs.map(r => {
          const uid = ctx.decisions.get(r);
          if (!uid) ctx.errors.push(`flow ${f.from}→${f.to}: decision reference "${r}" not found (use "<nodeId>.<decisionAlias>")`);
          return uid;
        });
      }
      if (w.js !== undefined && typeof w.js !== 'string') ctx.errors.push(`flow ${f.from}→${f.to}: when.js must be a string`);
    }
    if (f.srcNode && !/Gateway$/.test(f.srcNode.type) && (w || f.default))
      ctx.errors.push(`flow ${f.from}→${f.to}: conditions/default only work on gateway outflows (engine ignores them on ${f.srcNode.type})`);
  }
  for (const n of scope.nodes) if (n.type === 'subProcess') resolveConditions(n, ctx);
}
