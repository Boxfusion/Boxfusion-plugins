#!/usr/bin/env node
// Check the forms a workflow's user tasks use (form-orchestration.md):
//   1. every user task (and the process details form) names a form, and the form exists;
//   2. task forms bind to this task: userTaskContext.workflowDefinitionId = --definition, userTaskUid = the task's element id;
//   3. decision uids hard-coded in form scripts (UserTaskComplete calls) exist among that task's decisions, and
//      (pattern C forms) every decision of the task is sent by some script: a decision no button sends is unreachable;
//   4. script lint: dynamic CRUD verbs (Crud/Update is PUT-only, Crud/Create is POST-only: the wrong verb returns 405 and
//      the save is silently lost) and unresolved {{mustache}} inside script URLs (scripts do not template them);
//   5. form conventions (form-conventions.md), WARN only: near-duplicate task forms (most bound fields shared, no common
//      subForm: extract shared subforms), embedded subforms that cannot be found, and decision controls placed above an
//      editable input (the decision area goes last).
//
// Usage: node forms-check.mjs <file.bpmn|json> [--packages <repo-or-dir>] [--backend http://localhost:21021]
//                             [--definition <module>/<name>] [--json out.json]
//   --packages: scans .shaconfig files under the folder (ConfigMigrations); --backend: local backend (WA_BACKEND_USER/PASSWORD).
//   --instance-type <Full.Name.Of.WorkflowInstance>: task/details forms must be bound to it (FAIL otherwise).
//   Without either source, existence and binding are reported as NOT CHECKED (never as passed).
// Exit codes: 0 no FAIL, 1 FAIL, 2 usage.
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSchema, parse, flatten, ext } from './lib/model.mjs';
import { readZip } from './lib/zip.mjs';

const a = process.argv.slice(2);
const opt = n => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const file = a.find((x, i) => !x.startsWith('--') && !['--packages', '--backend', '--definition', '--json', '--instance-type'].includes(a[i - 1]));
if (!file) { console.error('usage: node forms-check.mjs <file.bpmn|json> [--packages <dir>] [--backend <local url>] [--definition <module>/<name>] [--json out.json]'); process.exit(2); }
const [defModule, defName] = (opt('--definition') || '/').split('/');

const { definitions } = await parse(readSchema(file));
const { processes, all } = flatten(definitions);
const tasks = [];
const procSettings = processes.flatMap(p => ext(p, 'Shesha:ProcessSettings'));
const detailsForm = procSettings[0]?.detailsFormId;
for (const { el } of all) {
  if (el.$type !== 'bpmn:UserTask' && !(el.$type === 'bpmn:StartEvent' && ext(el, 'Shesha:StartEventSettings')[0]?.formId)) continue;
  const s = ext(el, el.$type === 'bpmn:UserTask' ? 'Shesha:UserTaskSettings' : 'Shesha:StartEventSettings')[0];
  tasks.push({ id: el.id, name: el.name || el.id, form: s?.formId ? { module: s.formId.module, name: s.formId.name } : null, decisions: (s?.userDecisions?.decision || []).map(d => ({ uid: d.uid, alias: d.alias, label: d.label })) });
}

// ---- form sources ----
const forms = new Map(); // "module/name" → { v, status?, markup, src }
const VERSION_STATUS = { 1: 'Draft', 2: 'Ready', 3: 'Live', 4: 'Cancelled', 5: 'Retired' };
const key = (m, n) => `${m}/${n}`.toLowerCase();
let sources = [];
if (opt('--packages')) {
  sources.push(`packages under ${opt('--packages')}`);
  const walk = d => { for (const n of readdirSync(d)) { if (/^(node_modules|bin|obj|\.git|App_Data)$/.test(n)) continue; const p = join(d, n); const s = statSync(p); if (s.isDirectory()) walk(p); else if (n.endsWith('.shaconfig')) for (const e of readZip(p)) { const en = e.name.replace(/\\/g, '/'); const m = en.match(/^([^/]+)\/form[^/]*\/(.+)\.json$/i); if (!m) continue; try { const j = JSON.parse(e.read()); const k = key(j.ModuleName || m[1], j.Name || m[2]); const prev = forms.get(k); if (!prev || (j.VersionNo ?? 0) >= prev.v) forms.set(k, { v: j.VersionNo ?? 0, markup: String(j.Markup || ''), src: p }); } catch { } } } };
  walk(opt('--packages'));
}
if (opt('--backend')) {
  const base = opt('--backend').replace(/\/$/, '');
  if (!/^https?:\/\/(localhost|127(\.\d+){3}|\[::1\])(:\d+)?$/i.test(base)) { console.error(`REFUSED: ${base} is not a local backend.`); process.exit(1); }
  sources.push(`backend ${base}`);
  const u = process.env.WA_BACKEND_USER, pw = process.env.WA_BACKEND_PASSWORD;
  if (!u || !pw) { console.error('Set WA_BACKEND_USER and WA_BACKEND_PASSWORD for --backend.'); process.exit(1); }
  const auth = await (await fetch(`${base}/api/TokenAuth/Authenticate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userNameOrEmailAddress: u, password: pw }) })).json();
  const token = auth?.result?.accessToken; if (!token) { console.error('Authentication failed.'); process.exit(1); }
  const getForm = async f => {
    if (!f?.module || !f?.name || forms.has(key(f.module, f.name))) return;
    const r = await fetch(`${base}/api/services/Shesha/FormConfiguration/GetByName?module=${encodeURIComponent(f.module)}&name=${encodeURIComponent(f.name)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (r.ok) { const j = await r.json(); forms.set(key(f.module, f.name), { v: j.result?.versionNo, markup: String(j.result?.markup || ''), src: 'backend' }); return; }
    // GetByName only returns a published form. A form that exists only as Draft/Ready has no such answer: look up its latest
    // version (any status) and load it by id, so it is checked and reported with its status instead of as "not found".
    const filter = JSON.stringify({ and: [{ '==': [{ var: 'isLast' }, true] }, { '==': [{ var: 'module.name' }, f.module] }, { '==': [{ var: 'name' }, f.name] }] });
    const l = await fetch(`${base}/api/services/Shesha/FormConfiguration/GetAll?MaxResultCount=1&Filter=${encodeURIComponent(filter)}`, { headers: { Authorization: `Bearer ${token}` } });
    const item = l.ok ? (await l.json()).result?.items?.[0] : null;
    if (!item?.id) return;
    const g = await fetch(`${base}/api/services/Shesha/FormConfiguration/Get?id=${encodeURIComponent(item.id)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (g.ok) { const j = await g.json(); forms.set(key(f.module, f.name), { v: j.result?.versionNo ?? item.versionNo, status: VERSION_STATUS[item.versionStatus] || item.versionStatus, markup: String(j.result?.markup || ''), src: 'backend' }); }
  };
  for (const f of [...tasks.map(t => t.form), detailsForm]) await getForm(f);
  // one level of embedded subforms, so their existence can be reported
  for (const f of [...forms.values()]) for (const sf of subFormRefs(f.markup)) await getForm(sf);
}
const checked = sources.length > 0;
const isLive = f => f.status === undefined || f.status === 'Live' || f.status === 3;

// Components in document order (depth first). A component is an object with a string `type` and an `id`.
function components(markup) {
  let json; try { json = JSON.parse(markup); } catch { return []; }
  const out = [];
  (function w(o) { if (Array.isArray(o)) o.forEach(w); else if (o && typeof o === 'object') { if (typeof o.type === 'string' && o.id) out.push(o); Object.values(o).forEach(w); } })(json.components ?? json);
  return out;
}
// A component's own settings, without its child components (so a container is not judged by what it holds).
const CHILD_KEYS = new Set(['components', 'columns', 'tabs', 'panes', 'content']);
const own = c => JSON.stringify(Object.fromEntries(Object.entries(c).filter(([k]) => !CHILD_KEYS.has(k))));
function subFormRefs(markup) {
  const out = new Map();
  for (const c of components(markup)) if (c.type === 'subForm' && c.formId && typeof c.formId === 'object' && c.formId.name) out.set(key(c.formId.module, c.formId.name), { module: c.formId.module, name: c.formId.name });
  return [...out.values()];
}
const NON_FIELD = new Set(['userTaskContext', 'button', 'buttonGroup', 'buttons', 'subForm', 'container', 'columns', 'tabs', 'collapsiblePanel', 'sectionSeparator', 'text', 'alert']);
function boundFields(markup) {
  return new Set(components(markup).filter(c => typeof c.propertyName === 'string' && c.propertyName && !NON_FIELD.has(c.type)).map(c => c.propertyName.replace(/^model\./, '')));
}
// The first control that completes the task, when it sits before the last editable input (null when the order is fine).
const INPUT = /^(textField|textArea|numberField|dateField|dropdown|autocomplete|checkbox|checkboxGroup|radio|entityPicker|entityReference|fileUpload|attachmentsEditor|richTextEditor|notes|timePicker|switch)$/;
function decisionOrder(markup) {
  const cs = components(markup);
  const isDecision = c => (/^(button|buttonGroup|buttons)$/.test(c.type) && /UserTaskComplete|completeUserTask|User Task Complete|"actionName":"[^"]*complete|"userDecisionUid":"[A-Za-z0-9_-]{21}"/i.test(own(c)))
    || (c.type === 'radio' && /decision/i.test(c.propertyName || ''));
  const isInput = c => INPUT.test(c.type) && c.propertyName && !/decision/i.test(c.propertyName) && c.readOnly !== true && c.editMode !== 'readOnly' && c.hidden !== true;
  const d = cs.findIndex(isDecision); if (d < 0) return null;
  let last = -1; cs.forEach((c, i) => { if (isInput(c)) last = i; });
  return last > d ? { decision: cs[d].label || cs[d].propertyName || cs[d].type, input: cs[last].label || cs[last].propertyName } : null;
}
// ---- checks ----
const issues = [];
const add = (level, m) => issues.push({ level, m });
const rows = [];
if (detailsForm) { if (checked && !forms.has(key(detailsForm.module, detailsForm.name))) add('FAIL', `process details form ${detailsForm.module}/${detailsForm.name} not found in ${sources.join(' + ')}`); }
else add('WARN', 'process has no details form (processSettings formIdentifier)');
for (const t of tasks) {
  const row = { task: t.name, id: t.id, form: t.form ? `${t.form.module}/${t.form.name}` : '—', exists: 'not checked', binding: 'not checked', decisions: 'not checked', subforms: 'not checked' };
  if (!t.form) { add('FAIL', `${t.name}: no form`); row.exists = 'no form'; rows.push(row); continue; }
  if (/^<.*>$|TODO/i.test(t.form.name)) { add('FAIL', `${t.name}: placeholder form ${t.form.name}`); row.exists = 'placeholder'; rows.push(row); continue; }
  if (checked) {
    const f = forms.get(key(t.form.module, t.form.name));
    if (!f) { add('FAIL', `${t.name}: form ${row.form} not found in ${sources.join(' + ')}`); row.exists = 'missing'; rows.push(row); continue; }
    row.exists = `v${f.v ?? '?'}${isLive(f) ? '' : ` ${f.status}`}`;
    if (!isLive(f)) add('WARN', `${t.name}: form ${row.form} exists only as ${f.status} (v${f.v ?? '?'}); publish it before running the workflow`);
    // Task and details pages open the form with the WORKFLOW INSTANCE id: the form must be bound to the workflow instance
    // type and read the item through model.*. A form bound to the item entity (e.g. Report) loads the wrong id and fails.
    const mt = (() => { try { const m = JSON.parse(f.markup).formSettings?.modelType; return typeof m === 'string' ? m : m ? `${m.module}.${m.name}` : ''; } catch { return ''; } })();
    const inst = opt('--instance-type');
    if (mt && inst && mt !== inst && !mt.endsWith('.' + inst.split('.').pop())) add('FAIL', `${t.name}: form ${row.form} is bound to ${mt}, but task pages pass the workflow instance id: bind it to ${inst} and read fields as model.*`);
    else if (mt && !inst && !/Workflow/i.test(mt)) add('WARN', `${t.name}: form ${row.form} is bound to ${mt}, which does not look like a workflow instance type: task pages pass the workflow instance id (pass --instance-type to check exactly)`);
    const ctx = [...f.markup.matchAll(/"type":"userTaskContext"[^}]*?"workflowDefinitionId":\{"name":"([^"]*)","module":"([^"]*)"\}[^}]*?"userTaskUid":"([^"]*)"/g)].map(m => ({ name: m[1], module: m[2], uid: m[3] }));
    const shared = tasks.filter(x => x.form && key(x.form.module, x.form.name) === key(t.form.module, t.form.name)).length > 1;
    if (!ctx.length) { row.binding = 'no userTaskContext'; add(shared ? 'INFO' : 'WARN', `${t.name}: form ${row.form} has no userTaskContext component${shared ? ' (shared details form; actions must find the task another way)' : ': task actions may not bind to this task'}`); }
    else {
      const mine = ctx.find(c => c.uid === t.id);
      row.binding = mine ? 'bound to this task' : `bound to ${ctx.map(c => `${c.module}/${c.name}#${c.uid}`).join(', ')}`;
      if (!mine && !shared) add('FAIL', `${t.name}: form ${row.form} binds userTaskUid ${ctx.map(c => c.uid).join(', ')}, not this task (${t.id})`);
      if (defName && mine && (mine.name !== defName || mine.module !== defModule)) add('FAIL', `${t.name}: form ${row.form} binds definition ${mine.module}/${mine.name}, expected ${defModule}/${defName}`);
    }
    const uids = completingUids(f.markup);
    if (uids.length) {
      const known = new Set(t.decisions.map(d => d.uid));
      const bad = uids.filter(u => !known.has(u));
      row.decisions = bad.length ? `unknown uid(s) ${bad.join(', ')}` : `${uids.length} uid(s) match`;
      if (bad.length && !shared) add('FAIL', `${t.name}: form script completes with decision uid(s) ${bad.join(', ')} that this task does not have (${t.decisions.map(d => `${d.alias || d.label}=${d.uid}`).join(', ')})`);
      const unsent = t.decisions.filter(d => !uids.includes(d.uid));
      if (unsent.length && !shared) { row.decisions += `; not sent: ${unsent.map(d => d.alias || d.label).join(', ')}`; add('FAIL', `${t.name}: form ${row.form} completes with hard-coded uids but no script sends ${unsent.map(d => `${d.alias || d.label} (${d.uid})`).join(', ')}: add a button for it or the decision is unreachable`); }
    } else row.decisions = 'no hard-coded uids';
    for (const m of lintScripts(f.markup)) add(m.level, `${t.name}: form ${row.form}: ${m.m}`);
    const subs = subFormRefs(f.markup);
    row.subforms = subs.length ? subs.map(x => `${x.module}/${x.name}${forms.has(key(x.module, x.name)) ? '' : ' (not found)'}`).join(', ') : 'none';
    for (const x of subs) if (!forms.has(key(x.module, x.name))) add('WARN', `${t.name}: form ${row.form} embeds subform ${x.module}/${x.name}, not found in ${sources.join(' + ')}`);
    const order = decisionOrder(f.markup);
    if (order) add('WARN', `${t.name}: form ${row.form}: decision control "${order.decision}" comes before the editable input "${order.input}": put the decision area last (form-conventions.md §2)`);
  }
  rows.push(row);
}
// Near-duplicate task forms: distinct task forms that share most of their bound fields and embed no common subform.
{
  const seen = new Map();
  for (const t of tasks) {
    if (!t.form) continue;
    const k = key(t.form.module, t.form.name); const f = forms.get(k);
    if (!f) continue;
    if (!seen.has(k)) seen.set(k, { name: `${t.form.module}/${t.form.name}`, tasks: [], fields: boundFields(f.markup), subs: new Set(subFormRefs(f.markup).map(x => key(x.module, x.name))) });
    seen.get(k).tasks.push(t.name);
  }
  const list = [...seen.values()];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const A = list[i], B = list[j];
    const shared = [...A.fields].filter(x => B.fields.has(x));
    const union = new Set([...A.fields, ...B.fields]).size;
    const commonSub = [...A.subs].some(x => B.subs.has(x));
    if (shared.length >= 5 && union && shared.length / union >= 0.6 && !commonSub)
      add('WARN', `near-duplicate task forms ${A.name} (${A.tasks.join(', ')}) and ${B.name} (${B.tasks.join(', ')}): ${shared.length} of ${union} bound fields shared (${Math.round(100 * shared.length / union)}%) and no common subform; extract the shared sections into subforms (form-conventions.md §1)`);
  }
}
// Decision uids a form actually completes with:
//  - every 21-char literal inside a script that completes a task (UserTaskComplete / completeUserTask / a decisionUid
//    variable), so `decisionUid = cond ? 'a' : 'b'` yields both;
//  - a userDecisionUid property only when its action-config is a completing action (actionName contains "complete");
//    wizard configs and confirmation dialogs (e.g. a Close button) carry userDecisionUid but complete nothing.
function completingUids(markup) {
  let json; try { json = JSON.parse(markup); } catch { json = null; }
  const found = new Set();
  const lit = /['"`]([A-Za-z0-9_-]{21})['"`]/g;
  const visit = (o, parent) => {
    if (typeof o === 'string') {
      if (/UserTaskComplete|completeUserTask|decisionUid\s*[=:]/i.test(o)) for (const m of o.matchAll(lit)) found.add(m[1]);
    } else if (Array.isArray(o)) o.forEach(x => visit(x, parent));
    else if (o && typeof o === 'object') {
      if (typeof o.userDecisionUid === 'string' && /^[A-Za-z0-9_-]{21}$/.test(o.userDecisionUid) && /complete/i.test(parent?.actionName || '')) found.add(o.userDecisionUid);
      for (const [k, v] of Object.entries(o)) visit(v, k === 'actionArguments' ? o : parent);
    }
  };
  if (json) visit(json, null);
  else for (const m of markup.matchAll(/(?:DECISION_UID|decisionUid|DecisionUid)\W{0,8}['"]([A-Za-z0-9_-]{21})['"]/g)) found.add(m[1]);
  return [...found];
}
// Script lint over every string in the form markup (scripts live in actionConfiguration expressions, events, etc.).
function lintScripts(markup) {
  const out = []; let json; try { json = JSON.parse(markup); } catch { return out; }
  const strings = []; (function w(o) { if (typeof o === 'string') { if (/http\.(get|post|put|delete)\s*\(/.test(o)) strings.push(o); } else if (o && typeof o === 'object') Object.values(o).forEach(w); })(json);
  const seen = new Set();
  for (const code of strings) {
    const consts = new Map([...code.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*[`'"]([^`'"]+)[`'"]/g)].map(m => [m[1], m[2]]));
    for (const m of code.matchAll(/http\.(post|put|get|delete)\s*\(\s*(?:[`'"]([^`'"]+)[`'"]|(\w+))/g)) {
      const verb = m[1].toUpperCase(); const url = m[2] ?? consts.get(m[3]) ?? '';
      const msg = /\/Crud\/Update\b/i.test(url) && verb !== 'PUT' ? `${verb} to ${url}: Crud/Update only accepts PUT (405, the save is lost)`
        : /\/Crud\/Create\b/i.test(url) && verb !== 'POST' ? `${verb} to ${url}: Crud/Create only accepts POST (405)`
        : /\{\{[^}]+\}\}/.test(url) ? `${verb} to ${url}: {{mustache}} is not resolved inside scripts (use data.* in JS)` : null;
      if (msg && !seen.has(msg)) { seen.add(msg); out.push({ level: 'FAIL', m: msg }); }
    }
  }
  return out;
}
const L = [`# Forms check: ${file}`, '', `Sources: ${checked ? sources.join(' + ') : 'NONE: form existence and binding NOT CHECKED (pass --packages and/or --backend)'}`, '',
  '| UserTask | Form | Exists | Binding (userTaskContext) | Decision uids in scripts | Subforms |', '|---|---|---|---|---|---|', ...rows.map(r => `| ${r.task} | ${r.form} | ${r.exists} | ${r.binding} | ${r.decisions} | ${r.subforms} |`)];
const fails = issues.filter(i => i.level === 'FAIL').length;
L.push('', `**Checks:** FAIL ${fails} · WARN ${issues.filter(i => i.level === 'WARN').length} · INFO ${issues.filter(i => i.level === 'INFO').length}${checked ? '' : ' (existence/binding not checked)'}`, ...issues.map(i => `- ${i.level} ${i.m}`));
console.log(L.join('\n'));
if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify({ sources, rows, issues }, null, 1));
process.exit(fails ? 1 : 0);
