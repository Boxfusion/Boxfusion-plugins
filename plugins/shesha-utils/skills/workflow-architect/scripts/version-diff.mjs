#!/usr/bin/env node
// Compare two versions of a workflow schema and list what breaks for running instances and for code.
// The engine re-reads the schema on every step, and deploying deletes the task configurations of removed element ids
// (engine-evidence §10.7), so ids, decision uids, aliases, message names and service-task classes are a contract.
//
// Usage: node version-diff.mjs <old.bpmn|json> <new.bpmn|json> [--instances instances.json] [--json out.json]
//   --instances: output of `backend.mjs instances --json` for the old version (adds counts to the risk text).
// Exit codes: 0 no HIGH risk, 1 at least one HIGH risk (needs an explicit decision), 2 usage.
import { readFileSync, writeFileSync } from 'node:fs';
import { readSchema, parse, flatten, ext } from './lib/model.mjs';

const a = process.argv.slice(2);
const files = a.filter((x, i) => !x.startsWith('--') && !['--instances', '--json'].includes(a[i - 1]));
const opt = n => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
if (files.length !== 2) { console.error('usage: node version-diff.mjs <old> <new> [--instances instances.json] [--json out.json]'); process.exit(2); }

async function model(file) {
  const { definitions } = await parse(readSchema(file));
  const { all } = flatten(definitions);
  const nodes = new Map(), decisions = new Map(), aliases = new Map(), messages = new Map(), services = new Map(), flows = new Map(), conds = new Map();
  for (const { el } of all) {
    const t = el.$type.replace('bpmn:', '');
    if (t === 'SequenceFlow') {
      flows.set(el.id, { from: el.sourceRef?.id, to: el.targetRef?.id, name: el.name });
      const c = ext(el, 'Shesha:SequenceFlowSettings')[0];
      if (c) conds.set(el.id, `${c.transitionConditionType}:${c.transitionCondition || ''}${c.transitionConditionJsExpression || ''}`);
      continue;
    }
    nodes.set(el.id, { id: el.id, type: t, name: el.name || '' });
    const us = t === 'UserTask' ? ext(el, 'Shesha:UserTaskSettings')[0] : t === 'StartEvent' ? ext(el, 'Shesha:StartEventSettings')[0] : null;
    if (us?.alias) aliases.set(el.id, us.alias);
    for (const d of us?.userDecisions?.decision || []) decisions.set(d.uid, { uid: d.uid, alias: d.alias, label: d.label, task: el.id, taskName: el.name });
    if (t === 'ServiceTask') { const s = ext(el, 'Shesha:ServiceTaskSettings')[0]?.serviceTaskType; services.set(el.id, `${s?.module || ''}:${s?.name || ''}`); }
    for (const def of el.eventDefinitions || []) if (def.$type === 'bpmn:MessageEventDefinition') {
      const m = ext(def, 'Shesha:MessageEventSettings')[0];
      messages.set(el.id, String(m?.nameUseExpression) === 'true' ? `expr:${m?.nameExpression}` : m?.name || '');
    }
  }
  return { nodes, decisions, aliases, messages, services, flows, conds };
}

const [O, N] = [await model(files[0]), await model(files[1])];
let counts = null;
if (opt('--instances')) { try { const j = JSON.parse(readFileSync(opt('--instances'), 'utf8')); counts = (Array.isArray(j) ? j : [j]).reduce((s, r) => s + (r.byStatus?.InProgress || 0) + (r.byStatus?.Suspended || 0), 0); } catch { counts = null; } }
const running = counts === null ? 'running instances (count unknown: run backend.mjs instances)' : `${counts} running/suspended instance(s)`;

const risks = [];
const add = (level, what, why) => risks.push({ level, what, why });
const label = (m, id) => `${m.nodes.get(id)?.type || '?'} "${m.nodes.get(id)?.name || id}" (${id})`;

for (const [id, n] of O.nodes) {
  if (N.nodes.has(id)) {
    const nn = N.nodes.get(id);
    if (nn.type !== n.type) add('HIGH', `${label(O, id)} changed type to ${nn.type}`, `${running} waiting on it resume into a different element`);
    else if (nn.name !== n.name) add('INFO', `${label(O, id)} renamed to "${nn.name}"`, 'display only');
    continue;
  }
  const sameName = [...N.nodes.values()].find(x => x.name && x.name === n.name && x.type === n.type);
  if (n.type === 'UserTask') add('HIGH', `user task ${label(O, id)} removed${sameName ? ` (a task with the same name now has id ${sameName.id}: keep the old id instead)` : ''}`,
    `${running} waiting on it lose their task: deploy deletes its UserTaskConfiguration, and the per-step schema re-read no longer finds the element`);
  else if (/Event$/.test(n.type) && n.type !== 'StartEvent') add('HIGH', `${label(O, id)} removed${sameName ? ` (same name now ${sameName.id})` : ''}`, `${running} with an active subscription or timer on it break`);
  else add('MEDIUM', `${label(O, id)} removed${sameName ? ` (same name now ${sameName.id}: keep the old id)` : ''}`, 'instances currently passing through it may fail at their next step; references in code or forms break');
}
for (const [uid, d] of O.decisions) {
  const nd = N.decisions.get(uid);
  if (!nd) { add('HIGH', `decision "${d.label}" (${d.alias}, uid ${uid}) on "${d.taskName}" removed`, 'open tasks offering it, forms/scripts completing with this uid, and code completing by alias fail'); continue; }
  if (nd.alias !== d.alias) (d.alias ? add('HIGH', `decision uid ${uid} alias changed "${d.alias}" → "${nd.alias ?? '(none)'}"`, 'C# that completes by alias (manager actions) stops matching')
    : add('INFO', `decision uid ${uid} ("${d.label}") gained alias "${nd.alias}"`, 'additive: nothing could reference a missing alias'));
  if (nd.task !== d.task) add('HIGH', `decision uid ${uid} moved from ${d.task} to ${nd.task}`, 'routing and open tasks disagree');
  if (nd.label !== d.label) add('INFO', `decision ${d.alias} label "${d.label}" → "${nd.label}"`, 'button text only');
}
for (const [id, n] of N.nodes) if (n.type === 'UserTask' && !O.aliases.has(id) && N.aliases.has(id) && O.nodes.has(id)) add('INFO', `task ${label(N, id)} gained alias "${N.aliases.get(id)}"`, 'additive');
for (const [id, al] of O.aliases) if (N.aliases.has(id) && N.aliases.get(id) !== al) add('HIGH', `task ${label(O, id)} alias "${al}" → "${N.aliases.get(id)}"`, 'C# alias constants, workflowPath.<alias> expressions and reports keyed on the alias break');
for (const [id, m] of O.messages) if (N.messages.has(id) && N.messages.get(id) !== m) add('HIGH', `message on ${label(O, id)}: "${m}" → "${N.messages.get(id)}"`, 'code emitting the old name no longer reaches the boundary; open subscriptions keep the old name');
for (const [id, s] of O.services) if (N.services.has(id) && N.services.get(id) !== s) add('MEDIUM', `service task ${label(O, id)} class ${s} → ${N.services.get(id)}`, 'the new class must exist and be registered before deploy');
for (const [id, c] of O.conds) if (N.conds.has(id) && N.conds.get(id) !== c) add('INFO', `condition on flow ${id} (${O.flows.get(id)?.name || ''}) changed`, 'behaviour change for instances that reach this gateway after deploy: confirm it is intended');
for (const [id, n] of N.nodes) if (!O.nodes.has(id)) add('INFO', `added ${label(N, id)}`, 'new behaviour; running instances reach it only from later steps');

const order = { HIGH: 0, MEDIUM: 1, INFO: 2 };
risks.sort((x, y) => order[x.level] - order[y.level]);
const high = risks.filter(r => r.level === 'HIGH').length;
const L = [`# Version impact: ${files[0]} → ${files[1]}`, '', `HIGH ${high} · MEDIUM ${risks.filter(r => r.level === 'MEDIUM').length} · INFO ${risks.filter(r => r.level === 'INFO').length}`, ''];
if (!risks.length) L.push('No differences in ids, decisions, aliases, messages, service tasks or conditions.');
for (const r of risks) L.push(`- **${r.level}** ${r.what}: ${r.why}`);
if (high) L.push('', 'HIGH items need an explicit decision before deploy: keep the old id/uid/alias/name, or plan for running instances (versioning-and-impact.md §4).');
console.log(L.join('\n'));
if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify({ high, risks }, null, 1));
process.exit(high ? 1 : 0);
