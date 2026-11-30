#!/usr/bin/env node
// Draft the Task Assignment Matrix from a BPMN and flag assignment risks (task-assignment.md).
//
// Usage: node assignments.mjs <file.bpmn|json> [--discover discover.json] [--json out.json]
//   --discover: output of discover.mjs --json; lets the check see process variables written by C# and expression helpers.
// Exit codes: 0 no FAIL, 1 at least one FAIL, 2 usage.
//
// FAIL: placeholder or non-GUID static id (C3); a static assignee that is a hard-coded GUID on a task resolved at start
//       is only WARN (works in one environment).
// WARN: hard-coded GUIDs in BPMN (environment-specific); expressions reading variables nothing visible sets; helpers
//       called but not found; tasks that can resolve to nobody (every task needs a stated fallback in the design).
import { readFileSync, writeFileSync } from 'node:fs';
import { readSchema, parse, flatten, ext } from './lib/model.mjs';

const a = process.argv.slice(2);
const file = a.find((x, i) => !x.startsWith('--') && !['--discover', '--json'].includes(a[i - 1]));
const opt = n => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
if (!file) { console.error('usage: node assignments.mjs <file.bpmn|json> [--discover discover.json] [--json out.json]'); process.exit(2); }

const disc = opt('--discover') ? JSON.parse(readFileSync(opt('--discover'), 'utf8')) : null;
const { definitions } = await parse(readSchema(file));
const { all } = flatten(definitions);
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLACEHOLDER = /^<.*>$|TODO|PLACEHOLDER/i;
const JS_WORDS = new Set('return var let const if else for function true false null undefined new typeof this switch case break default throw try catch of in while do Boolean String Number Array Object JSON Math Date console assigneesBuilder workflow workflowPath execution b x i id item'.split(' '));

// Variables the BPMN itself provides: multi-instance input elements, script-task setVariable, message payload vars are unknown (C#).
const provided = new Set(['lastUserDecision']);
for (const { el } of all) {
  const mi = el.loopCharacteristics; const mis = mi && ext(mi, 'Shesha:MultiInstanceSettings')[0];
  if (mis?.inputElement) provided.add(mis.inputElement);
  if (el.$type === 'bpmn:ScriptTask') for (const m of String(ext(el, 'Shesha:ScriptTaskSettings')[0]?.script || '').matchAll(/setVariable\(\s*['"](\w+)['"]/g)) provided.add(m[1]);
}
const csVars = new Set(); const helpers = new Set((disc?.expressionHelpers || []).map(h => h.method));
if (disc) for (const s of disc.pvcVariables || []) csVars.add(s);

const rows = [], issues = [];
// First user tasks: reachable from the top-level start without passing another user task. If CreateInstance() does not
// create the item (discover: setsModel === false), a workflow started from the portal has no Model yet, so an assignee
// that reads model.* resolves to nobody and the instance stalls at its first task (verified on the sandbox).
const firstTasks = new Set();
{
  const start = all.find(({ el, parent }) => el.$type === 'bpmn:StartEvent' && !parent)?.el;
  const seen = new Set(); const stack = start ? [start] : [];
  while (stack.length) {
    const n = stack.pop(); if (!n || seen.has(n.id)) continue; seen.add(n.id);
    if (n.$type === 'bpmn:UserTask' && n !== start) { firstTasks.add(n.id); continue; }
    for (const f of n.outgoing || []) stack.push(f.targetRef);
  }
}
const modelNotCreated = disc && (disc.definitions || []).length > 0 && disc.definitions.every(d => d.setsModel === false);
const fail = m => issues.push({ level: 'FAIL', m }), warn = m => issues.push({ level: 'WARN', m });
for (const { el, parent } of all) {
  if (el.$type !== 'bpmn:UserTask') continue;
  const s = ext(el, 'Shesha:UserTaskSettings')[0];
  const as = s?.assignees;
  const pi = s && ext(s, 'Shesha:UserTaskProgressIndicatorSettings')[0];
  const multi = !!el.loopCharacteristics || !!parent?.loopCharacteristics;
  const atStart = !el.loopCharacteristics && !parent && !String(s?.explicitUidExpression || '').trim() && String(pi?.showOnIndicator) !== 'false' && !/taskStart/i.test(pi?.inclusionTrigger || '');
  const reassign = s && ext(s, 'Shesha:UserTaskReassignSettings')[0];
  const row = { task: el.name || el.id, id: el.id, mechanism: '', source: '', resolution: '', multiple: '', reassign: reassign?.allowReassignByAssignee ? 'UI: assignee may reassign (not enforced server-side)' : 'not offered', delegation: 'not supported by the framework', fallback: '(state in design)', notes: [] };
  if (as?.useExpression) {
    const expr = String(as.expression || '');
    row.mechanism = 'expression'; row.resolution = 'dynamic';
    const kinds = [...new Set([...expr.matchAll(/add(Person|Role|Position|Initiator)\b/g)].map(m => m[1].toLowerCase()))];
    row.source = expr.replace(/\s+/g, ' ').trim().slice(0, 160);
    row.multiple = /forEach|map\(|for\s*\(/.test(expr) || kinds.some(k => k === 'role' || k === 'position') ? 'any one of several' : 'one person';
    if (!kinds.length) fail(`${row.task}: assignee expression adds nobody`);
    for (const g of expr.match(/['"][0-9a-f]{8}-[0-9a-f-]{27}['"]/gi) || []) warn(`${row.task}: hard-coded GUID ${g} in the expression is environment-specific; resolve by name (task-assignment.md §4.1)`);
    for (const p of expr.match(/['"]<[^>]+>['"]/g) || []) fail(`${row.task}: placeholder ${p} in the expression`);
    const code = expr.replace(/(['"`]).*?\1/g, '');
    const declared = new Set([
      ...[...code.matchAll(/\b(?:var|let|const)\s+([A-Za-z_]\w*)/g)].map(m => m[1]),
      ...[...code.matchAll(/function\s*\w*\s*\(([^)]*)\)/g)].flatMap(m => m[1].split(',').map(s => s.trim())),
      ...[...code.matchAll(/\(([^()]*)\)\s*=>/g)].flatMap(m => m[1].split(',').map(s => s.trim())),
      ...[...code.matchAll(/([A-Za-z_]\w*)\s*=>/g)].map(m => m[1]),
    ].filter(Boolean));
    const used = [...new Set([...code.matchAll(/(?<![.\w])([A-Za-z_]\w*)(?=\s*[.[])/g)].map(m => m[1]))].filter(v => !JS_WORDS.has(v) && !declared.has(v));
    const unknown = used.filter(v => !provided.has(v) && !csVars.has(v));
    if (unknown.length) warn(`${row.task}: expression reads ${unknown.join(', ')}; nothing in the BPMN sets ${unknown.length > 1 ? 'them' : 'it'}${disc ? ' and discover found no C# writer' : ' (pass --discover to check C# writers)'}. Confirm a service task or message sets it before this task`);
    for (const m of expr.matchAll(/workflow\.(\w+)\s*\(/g)) if (disc && !helpers.has(m[1])) warn(`${row.task}: calls workflow.${m[1]}() but discover found no such extension method`);
    row.notes.push('can resolve to nobody if the variable/helper returns nothing: needs a fallback guard');
  } else {
    const list = as?.assignee || [];
    row.mechanism = [...new Set(list.map(x => x.$type.replace('Shesha:UserTask', '').replace('Assignee', '').toLowerCase()))].join(' + ') || 'none';
    row.resolution = list.some(x => /WorkflowProperty|Initiator/.test(x.$type)) ? 'dynamic' : 'static';
    row.source = list.map(x => x.roleId || x.personId || x.positionId || x.propertyPath || 'initiator').join(', ');
    row.multiple = list.some(x => /Role|Position/.test(x.$type)) || list.length > 1 ? 'any one of several' : 'one person';
    if (!list.length) fail(`${row.task}: no assignees`);
    for (const x of list) {
      const v = x.roleId || x.personId || x.positionId;
      if (v === undefined) continue;
      if (PLACEHOLDER.test(v)) (atStart ? fail : warn)(`${row.task}: placeholder ${v}${atStart ? ' on a task resolved at process start: no instance can start' : ': fails when the task is reached'}`);
      else if (!GUID.test(v)) fail(`${row.task}: static id "${v}" is not a GUID (the engine skips it silently or fails at start)`);
      else warn(`${row.task}: hard-coded ${x.roleId ? 'role' : x.personId ? 'person' : 'position'} GUID ${v}${atStart ? ' (resolved at process start)' : ''} is environment-specific; package imports can create new ids. Prefer role/position by name (task-assignment.md §4.1)`);
    }
    if (list.some(x => /WorkflowProperty/.test(x.$type))) row.notes.push('property must resolve to a Person, else nobody is assigned: needs a fallback guard');
    if (list.some(x => /Role|Position/.test(x.$type))) row.notes.push('nobody if the role/post has no active appointee: needs a fallback guard');
  }
  if (multi) row.multiple = `per item (multi-instance${parent?.loopCharacteristics ? ` subprocess "${parent.name}"` : ''}); ${row.multiple} each`;
  if (firstTasks.has(el.id) && /(^|\W)model\.|workflow\.model/.test(row.source)) {
    const msg = `${row.task}: first task is assigned through ${row.source.slice(0, 80)}, but a workflow started from the portal ("Create New") has no Model until something creates it`;
    if (modelNotCreated) fail(`${msg}, and CreateInstance() does not create one (discover): the instance stalls with no todo. Assign it to the initiator and create/link the item in a service task before it`);
    else warn(`${msg} unless CreateInstance() creates it (pass --discover to check)`);
  }
  rows.push(row);
}

const L = [`# Task Assignment Matrix (draft from BPMN): ${file}`, '', 'Rule (business words), tag and fallback come from the design. This draft only shows what the BPMN does.', '',
  '| UserTask | Mechanism | Assignee source | Static/dynamic | Multiple assignees | Reassignment / delegation | Fallback | Notes |', '|---|---|---|---|---|---|---|---|'];
for (const r of rows) L.push(`| ${r.task} | ${r.mechanism} | \`${r.source.replace(/\|/g, '\\|')}\` | ${r.resolution} | ${r.multiple} | ${r.reassign}; delegation ${r.delegation} | ${r.fallback} | ${r.notes.join('; ')} |`);
const f = issues.filter(i => i.level === 'FAIL').length, w = issues.length - f;
L.push('', `**Checks:** FAIL ${f} · WARN ${w}`, ...issues.map(i => `- ${i.level} ${i.m}`));
console.log(L.join('\n'));
if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify({ rows, issues }, null, 1));
process.exit(f ? 1 : 0);
