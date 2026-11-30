#!/usr/bin/env node
// Execute workflow paths on a LOCAL Shesha backend and assert what happens: which task opens, for whom, and how it ends.
// Each step logs in as the synthetic user who should hold the task, so a step passing also proves the assignment
// (the API only lets the assignee complete a todo).
//
// Usage: node walk.mjs <scenario.json> --schema <file.bpmn> [--ids ids.json (seed.mjs --out)] [--url http://localhost:21021] [--json out.json]
// Passwords: a scenario user's "password" may be literal or "$ENV_VAR" (read from the environment; nothing is printed).
// Exit codes: 0 all paths passed, 1 a path failed or was refused, 2 usage.
//
// Scenario file (paths are independent instances):
// {
//   "definition": { "module": "Shesha.EReport", "name": "ereport-workflow-definition-skill-test-v2" },
//   "definitionId": "<version id>",   // optional: start THIS version (e.g. a Draft) via Process/Start; without it StartByName runs the Live version
//   "modelOf": "Shesha.EReport/ReportWorkflow",   // optional: <module>/<instance entity> whose `model { id }` is read after start → {{model}}.
//                                                 // Needed when the definition's CreateInstance() creates the Model: step data must then
//                                                 // reference it ({ "model": { "id": "{{model}}", ... } }); a model without id is refused
//                                                 // with "`Model` is not allowed to be created".
//   "users": { "capturer": { "username": "wa-test-capturer", "password": "$WA_TEST_PASSWORD" }, ... },
//   "paths": [
//     { "name": "happy path",
//       "start": { "as": "capturer", "data": { } },           // Data passed to StartByName (bound onto the instance)
//       "steps": [
//         { "task": "Submit Draft", "as": "capturer", "decision": "submit", "data": { }, "comments": "ok",
//           "alsoVisibleTo": ["capturer2"],                    // optional: other users who must see the same task (any-one)
//           "notVisibleTo": ["approver"] },                    // optional
//         { "task": "Consolidate", "as": "admin", "decision": "complete" },
//         { "task": "Draft", "as": "capturer", "decision": "submit", "decisionsFrom": "StartEvent_1" }  // optional: take the decisions from this schema element
//                                                              // (bpmn id or name), e.g. a start event with a form; otherwise the exact task name, then a unique fuzzy match
//       ],
//       "expect": { "status": "Completed", "subStatus": 8 }    // or { "waitingOn": "Task name", "as": "user" }; subStatus = item value of the sub-status ref list
//     }
//   ]
// }
// Extra step forms:
//   { "call": { "method": "POST", "path": "/api/services/<Module>/<Service>/<Action>?id={{instance}}&p={{user.referee}}", "body": {} }, "as": "ownerA" }
//       calls an action endpoint (pattern A); {{instance}}, {{model}}, {{user.<key>}} (person id), {{rec.<key>}} come from the run and --ids.
//       The same placeholders are replaced inside step "data" and start "data".
//   { "task": "Comment on Referral", "as": "referee", "count": 1, "checkOnly": true }
//       "count": exact number of open todos with that name for the user (catches per-item correlation bugs); "checkOnly": assert without completing
// {
//     }
//   ]
// }
import { readFileSync, writeFileSync } from 'node:fs';
import { readSchema, parse, flatten, ext } from './lib/model.mjs';

const a = process.argv.slice(2);
const opt = n => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const file = a.find((x, i) => !x.startsWith('--') && !['--schema', '--url', '--json', '--ids'].includes(a[i - 1]));
const seedIds = opt('--ids') ? JSON.parse(readFileSync(opt('--ids'), 'utf8')) : { users: {}, records: {} };
if (!file || !opt('--schema')) { console.error('usage: node walk.mjs <scenario.json> --schema <file.bpmn> [--url http://localhost:21021] [--json out.json]'); process.exit(2); }
const base = (opt('--url') || process.env.WA_BACKEND_URL || 'http://localhost:21021').replace(/\/$/, '');
if (!/^(localhost|127(\.\d+){3}|::1|\[::1\])$/i.test(new URL(base).hostname)) { console.error(`REFUSED: ${base} is not a local backend.`); process.exit(1); }
const sc = JSON.parse(readFileSync(file, 'utf8'));

// decision alias/label → uid per task name, from the schema that is deployed
const { definitions } = await parse(readSchema(opt('--schema')));
// Covers user tasks and start events that carry a form (a draft step is a start event with decisions).
const decisionsByTask = new Map();
const decisionsById = new Map();
for (const { el } of flatten(definitions).all) {
  const settings = el.$type === 'bpmn:UserTask' ? ext(el, 'Shesha:UserTaskSettings')[0] : el.$type === 'bpmn:StartEvent' ? ext(el, 'Shesha:StartEventSettings')[0] : null;
  if (!settings) continue;
  const ds = (settings.userDecisions?.decision || []).map(d => ({ uid: d.uid, alias: d.alias, label: d.label }));
  if (!ds.length) continue;
  decisionsById.set(el.id, ds);
  decisionsByTask.set(el.name || el.id, ds);
}
// Decisions for a step: "decisionsFrom" (element id or name) wins, then an exact task name, then a fuzzy name only when it is unambiguous.
function decisionsFor(st) {
  if (st.decisionsFrom) return decisionsById.get(st.decisionsFrom) || decisionsByTask.get(st.decisionsFrom) || { error: `decisionsFrom "${st.decisionsFrom}" matches no user task or form start event in the schema` };
  if (decisionsByTask.has(st.task)) return decisionsByTask.get(st.task);
  const hits = [...decisionsByTask.entries()].filter(([n]) => sameTask(n, st.task));
  if (hits.length === 1) return hits[0][1];
  if (hits.length > 1) return { error: `task "${st.task}" matches several schema elements (${hits.map(h => h[0]).join(', ')}); use the exact name or "decisionsFrom"` };
  return [];
}
const WF = { 1: 'Draft', 2: 'InProgress', 3: 'Completed', 4: 'Cancelled', 5: 'Suspended' };

const tokens = new Map();
async function api(method, path, body, user) {
  const headers = { Accept: 'application/json' };
  if (user) headers.Authorization = `Bearer ${await login(user)}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { }
  if (!r.ok || j?.success === false) throw new Error(`${method} ${path} as ${user ?? 'anonymous'} → HTTP ${r.status}: ${j?.error?.message ?? ''} ${j?.error?.details ?? (j ? '' : t.slice(0, 160))}`.trim());
  return j?.result;
}
async function login(user) {
  if (tokens.has(user)) return tokens.get(user);
  const u = sc.users?.[user]; if (!u) throw new Error(`scenario has no user "${user}"`);
  const pw = String(u.password || '').startsWith('$') ? process.env[u.password.slice(1)] : u.password;
  if (!pw) throw new Error(`no password for "${user}" (set ${u.password})`);
  const r = await fetch(`${base}/api/TokenAuth/Authenticate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userNameOrEmailAddress: u.username, password: pw }) });
  const j = await r.json().catch(() => ({}));
  const t = j?.result?.accessToken; if (!t) throw new Error(`login failed for test user "${user}" (${u.username})`);
  tokens.set(user, t); return t;
}
const todos = (id, user) => api('GET', `/api/services/SheshaWorkflow/Process/MyActiveTodoItems?id=${id}`, undefined, user);
const sameTask = (actionText, name) => String(actionText || '').trim().toLowerCase() === String(name).trim().toLowerCase() || String(actionText || '').toLowerCase().includes(String(name).toLowerCase());

const results = [];
for (const p of sc.paths || []) {
  const log = []; let ok = true; let id;
  const fail = m => { ok = false; log.push(`FAIL ${m}`); };
  try {
    let modelId;
    const subst = v => typeof v === 'string' ? v.replace(/\{\{(\w+)(?:\.(\w+))?\}\}/g, (m, k, n) => k === 'instance' ? (id ?? m) : k === 'model' ? (modelId ?? m) : k === 'user' ? (seedIds.users?.[n]?.personId ?? m) : k === 'rec' ? (seedIds.records?.[n] ?? m) : m)
      : Array.isArray(v) ? v.map(subst) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([x, y]) => [x, subst(y)])) : v;
    const startData = subst(p.start?.data ?? null);
    const s = sc.definitionId
      ? await api('POST', '/api/services/SheshaWorkflow/Process/Start', { workflowDefinitionId: sc.definitionId, data: startData }, p.start?.as)
      : await api('POST', '/api/services/SheshaWorkflow/Process/StartByName', { workflowDefinitionId: sc.definition, data: startData }, p.start?.as);
    id = s.workflowInstanceId; log.push(`started ${id} as ${p.start?.as ?? 'anonymous'}${sc.definitionId ? ` (version ${sc.definitionId})` : ''}`);
    if (sc.modelOf) {
      const wf = await api('GET', `/api/dynamic/${sc.modelOf}/Crud/Get?id=${id}&properties=${encodeURIComponent('id model { id }')}`, undefined, p.start?.as);
      modelId = wf?.model?.id; if (!modelId) { fail(`modelOf ${sc.modelOf}: instance has no model`); results.push({ path: p.name, instance: id, ok, log }); continue; }
      log.push(`model ${modelId}`);
    }
    for (const [i, st] of (p.steps || []).entries()) {
      if (st.call) {
        const path = subst(st.call.path); if (/\{\{/.test(path)) { fail(`step ${i + 1}: unresolved placeholder in ${path} (pass --ids)`); break; }
        await api(st.call.method || 'POST', path, subst(st.call.body ?? {}), st.as);
        log.push(`step ${i + 1}: ${st.as} called ${st.call.method || 'POST'} ${path.split('?')[0]}`);
        continue;
      }
      const mine = await todos(id, st.as);
      if (st.count !== undefined) {
        const n = mine.filter(t => sameTask(t.actionText, st.task)).length;
        if (n !== st.count) { fail(`step ${i + 1}: "${st.as}" has ${n} "${st.task}" task(s), expected ${st.count}`); break; }
      }
      const todo = mine.find(t => sameTask(t.actionText, st.task));
      if (!todo) { fail(`step ${i + 1}: "${st.as}" has no task "${st.task}" (has: ${mine.map(t => t.actionText).join(', ') || 'nothing'})`); break; }
      for (const other of st.alsoVisibleTo || []) if (!(await todos(id, other)).some(t => sameTask(t.actionText, st.task))) fail(`step ${i + 1}: "${other}" should also see "${st.task}"`);
      for (const other of st.notVisibleTo || []) if ((await todos(id, other)).some(t => sameTask(t.actionText, st.task))) fail(`step ${i + 1}: "${other}" must not see "${st.task}"`);
      if (st.checkOnly) { log.push(`step ${i + 1}: ${st.as} holds "${todo.actionText}"${st.count !== undefined ? ` (exactly ${st.count})` : ''}`); continue; }
      const ds = decisionsFor(st);
      if (ds.error) { fail(`step ${i + 1}: ${ds.error}`); break; }
      const d = ds.find(x => x.alias === st.decision || x.label === st.decision || x.uid === st.decision);
      if (!d) { fail(`step ${i + 1}: task "${st.task}" has no decision "${st.decision}" in the schema (${ds.map(x => x.alias || x.label).join(', ')})`); break; }
      await api('POST', '/api/services/SheshaWorkflow/Process/UserTaskComplete', { id, todoId: todo.id, decisionUid: d.uid, userComments: st.comments ?? `walk: ${st.decision}`, data: subst(st.data ?? null) }, st.as);
      log.push(`step ${i + 1}: ${st.as} completed "${todo.actionText}" with ${d.alias || d.label}`);
    }
    if (ok && p.expect) {
      const det = await api('GET', `/api/services/SheshaWorkflow/Process/Details?id=${id}`, undefined, p.expect.as || p.start?.as);
      const status = WF[det?.status] ?? det?.status;
      if (p.expect.status && status !== p.expect.status) fail(`expected status ${p.expect.status}, got ${status} (${det?.statusText ?? ''})`);
      if (p.expect.subStatus !== undefined && det?.subStatus !== p.expect.subStatus) fail(`expected sub-status ${p.expect.subStatus}, got ${det?.subStatus}`);
      if (p.expect.waitingOn) { const w = await todos(id, p.expect.as); if (!w.some(t => sameTask(t.actionText, p.expect.waitingOn))) fail(`expected "${p.expect.as}" to hold "${p.expect.waitingOn}", has ${w.map(t => t.actionText).join(', ') || 'nothing'}`); }
      if (ok) log.push(`end: status ${status}, sub-status ${det?.subStatus ?? '-'}${p.expect.waitingOn ? `, waiting on ${p.expect.waitingOn}` : ''}`);
    }
  } catch (e) { fail(e.message); }
  results.push({ path: p.name, instance: id, ok, log });
}
const L = [`# Walk: ${sc.definition?.module}/${sc.definition?.name} on ${base}`, ''];
for (const r of results) L.push(`## ${r.ok ? 'PASS' : 'FAIL'} ${r.path}${r.instance ? ` (instance ${r.instance})` : ''}`, ...r.log.map(x => `- ${x}`), '');
L.push(`**Paths:** ${results.filter(r => r.ok).length}/${results.length} passed`);
console.log(L.join('\n'));
if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify(results, null, 1));
process.exit(results.every(r => r.ok) && results.length ? 0 : 1);
