#!/usr/bin/env node
// Local Shesha dev-backend client for workflow definitions. Read-only unless --write is given.
//
// Safety rules (enforced, not advisory):
//   * Only local URLs (localhost, 127.x, ::1). Shared or production environments are refused.
//   * Never writes schema to a Live (3), Ready (2), Cancelled (4) or Retired (5) version: change a Live
//     definition by `new-version` (Draft copy), then `update-schema` on that Draft.
//   * Credentials come from WA_BACKEND_USER / WA_BACKEND_PASSWORD (never stored, never printed).
//
// Usage: node backend.mjs <command> [options] [--url http://localhost:21021] [--write] [--json]
//   list        [--class <FullClassName>] [--module <Module>]          definitions (latest + all versions)
//   versions    --module <M> --name <N>                                every version of one definition
//   instances   --id <definitionVersionId> | --module <M> --name <N>   instances per version and status
//   roles       [--name <text>]                                        ShaRole id/name
//   forms       --module <M> [--name <text>]                           form configurations (latest versions)
//   create      --module <M> --name <N> --label <L> --class <C> --schema <file.bpmn> [--description <d>]
//               [--set '<json>'] [--set-module <Module>]                  (write)
//               --set writes definition-class properties (e.g. '{"someProperty":{"id":"<guid>"}}') through
//               /api/dynamic/<module>/<Entity>/Crud/Update; the module comes from the backend's EntityConfig, --set-module overrides it.
//   delete      --id <Draft id>                                            Draft with no instances only   (write)
//   new-version --id <id of Live/Cancelled latest version>             Draft copy, prints new id      (write)
//   update-schema --id <Draft id> --schema <file.bpmn>                 Draft + latest only            (write)
//   validate    --id <id>                                              server ValidateSchema
//   publish     --id <id> --to ready|live                              Draft→Ready→Live              (write)
//
// Exit codes: 0 ok, 1 refused/failed, 2 usage.
import { readFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = n => { const i = argv.indexOf(`--${n}`); return i > 0 ? argv[i + 1] : undefined; };
const flag = n => argv.includes(`--${n}`);
const base = (opt('url') || process.env.WA_BACKEND_URL || 'http://localhost:21021').replace(/\/$/, '');
const WRITE = flag('write');
const STATUS = { 1: 'Draft', 2: 'Ready', 3: 'Live', 4: 'Cancelled', 5: 'Retired' };
const WF_STATUS = { 1: 'Draft', 2: 'InProgress', 3: 'Completed', 4: 'Cancelled', 5: 'Suspended' };
const die = (m, code = 1) => { console.error(m); process.exit(code); };

if (!cmd || flag('help')) die(readFileSync(new URL(import.meta.url)).toString().split('\n').filter(l => l.startsWith('//')).map(l => l.slice(3)).join('\n'), 2);

const host = new URL(base).hostname.replace(/^\[|\]$/g, '');
if (!/^(localhost|127(\.\d+){3}|::1)$/i.test(host))
  die(`REFUSED: ${base} is not a local backend. Workflow Architect only talks to local development backends.`);

const writes = new Set(['create', 'new-version', 'update-schema', 'publish', 'delete']);
if (writes.has(cmd) && !WRITE) die(`REFUSED: "${cmd}" changes the backend; re-run with --write once the developer has approved it.`);

let token;
async function call(method, path, body, { raw = false } = {}) {
  if (!token && !path.includes('TokenAuth')) await login();
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  else if (method !== 'GET') headers['Content-Length'] = '0';   // ValidateSchema returns 411 without it
  const res = await fetch(base + path, { method, headers, body: payload });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = undefined; }
  if (!res.ok || json?.success === false) {
    const err = new Error(`${method} ${path} → HTTP ${res.status}: ${json?.error?.message || ''} ${json?.error?.details || text.slice(0, 200)}`.trim());
    err.status = res.status; throw err;
  }
  return raw ? json : json?.result;
}
async function login() {
  const user = process.env.WA_BACKEND_USER, password = process.env.WA_BACKEND_PASSWORD;
  if (!user || !password) die('Set WA_BACKEND_USER and WA_BACKEND_PASSWORD (local dev credentials) in the environment.');
  const r = await call('POST', '/api/TokenAuth/Authenticate', { userNameOrEmailAddress: user, password });
  token = r?.accessToken || die('Authentication failed.');
}
const q = o => Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
const WD = '/api/services/SheshaWorkflow/WorkflowDefinition';
const allDefs = async () => (await call('GET', `${WD}/GetAll?${q({ maxResultCount: 1000 })}`))?.items || [];
const modName = d => d.module?.name || d.module?._displayName || d.moduleName || d.module || '';
const getDef = id => call('GET', `${WD}/Get?${q({ id })}`);
const versionsOf = async (module, name) => (await allDefs()).filter(d => d.name === name && (!module || modName(d) === module)).sort((a, b) => a.versionNo - b.versionNo);
const fmt = d => `${d.id}  ${modName(d)}/${d.name}  v${d.versionNo} ${STATUS[d.versionStatus] || d.versionStatus}${d.isLastVersion ? ' (latest)' : ''}  ${d.className || ''}`;
const out = (data, text) => console.log(flag('json') ? JSON.stringify(data, null, 1) : text);
const need = (...names) => { for (const n of names) if (!opt(n)) die(`--${n} is required for ${cmd}`, 2); };

// Dynamic CRUD route of an entity class: /api/dynamic/<module>/<Entity>/Crud. The module is the entity's configured module, read from
// the backend's EntityConfig (never guessed from the namespace). --set-module overrides it when the lookup is unavailable.
async function dynRoute(className) {
  const short = String(className || '').split('.').pop();
  if (opt('set-module')) return `/api/dynamic/${opt('set-module')}/${short}/Crud`;
  let rec;
  try {
    const r = await call('GET', `/api/services/app/EntityConfig/GetMainDataList?${q({ maxResultCount: 10000 })}`);
    // EntityConfig.className is the SHORT name; the full name is fullClassName.
    rec = (r?.items || []).find(e => e.fullClassName === className || (e.namespace && `${e.namespace}.${e.className}` === className));
  } catch (e) { die(`Cannot look up ${className} in EntityConfig (${e.message}); pass --set-module <Module>.`); }
  const module = typeof rec?.module === 'object' ? rec.module?.name : rec?.module;
  if (!module) die(`No EntityConfig module found for ${className}; pass --set-module <Module>.`);
  return `/api/dynamic/${module}/${rec.className || short}/Crud`;
}

async function guardDraft(id) {
  const d = await getDef(id);
  if (d.versionStatus !== 1) die(`REFUSED: ${d.name} v${d.versionNo} is ${STATUS[d.versionStatus]}. Only Draft versions are written. Use "new-version" on the latest Live version first.`);
  const latest = (await versionsOf(modName(d), d.name)).at(-1);
  if (latest && latest.id !== d.id) die(`REFUSED: ${d.name} v${d.versionNo} is not the latest version (v${latest.versionNo} is).`);
  return d;
}

const commands = {
  async list() {
    let defs = await allDefs();
    if (opt('class')) defs = defs.filter(d => d.className === opt('class'));
    if (opt('module')) defs = defs.filter(d => modName(d) === opt('module'));
    out(defs, defs.map(fmt).join('\n') || '(none)');
  },
  async versions() { need('module', 'name'); const v = await versionsOf(opt('module'), opt('name')); out(v, v.map(fmt).join('\n') || '404: no such definition'); },
  async instances() {
    const ids = opt('id') ? [opt('id')] : (need('module', 'name'), (await versionsOf(opt('module'), opt('name'))).map(d => d.id));
    const rows = [];
    for (const id of ids) {
      const filter = JSON.stringify({ '==': [{ var: 'workflowDefinition.id' }, id] });
      const r = await call('GET', `/api/dynamic/Shesha.Workflow/WorkflowInstance/Crud/GetAll?${q({ maxResultCount: 1000, properties: 'id status', filter })}`);
      const byStatus = {};
      for (const i of r?.items || []) { const s = WF_STATUS[i.status] || i.status || 'unknown'; byStatus[s] = (byStatus[s] || 0) + 1; }
      rows.push({ definitionVersionId: id, total: r?.totalCount ?? 0, byStatus });
    }
    out(rows, rows.map(r => `${r.definitionVersionId}: ${r.total} instance(s) ${JSON.stringify(r.byStatus)}`).join('\n'));
  },
  async roles() {
    const r = await call('GET', `/api/dynamic/Shesha/ShaRole/Crud/GetAll?${q({ maxResultCount: 1000, properties: 'id name' })}`);
    const items = (r?.items || []).filter(x => !opt('name') || x.name?.toLowerCase().includes(opt('name').toLowerCase()));
    out(items, items.map(x => `${x.id}  ${x.name}`).join('\n') || '(none)');
  },
  async forms() {
    need('module');
    const filter = JSON.stringify({ and: [{ '==': [{ var: 'isLast' }, true] }, { '==': [{ var: 'module.name' }, opt('module')] }] });
    const r = await call('GET', `/api/services/Shesha/FormConfiguration/GetAll?${q({ MaxResultCount: 1000, Filter: filter })}`);
    const items = (r?.items || []).filter(f => !opt('name') || f.name?.includes(opt('name')));
    out(items, items.map(f => `${f.id}  ${opt('module')}/${f.name}  v${f.versionNo} ${STATUS[f.versionStatus] || f.versionStatus}`).join('\n') || '(none)');
  },
  async create() {
    need('module', 'name', 'label', 'class', 'schema');
    let props;
    if (opt('set')) { try { props = JSON.parse(opt('set')); } catch { die('--set must be a JSON object', 2); } if (!props || typeof props !== 'object' || Array.isArray(props)) die('--set must be a JSON object', 2); }
    if ((await versionsOf(opt('module'), opt('name'))).length) die(`REFUSED: ${opt('module')}/${opt('name')} already exists. Use new-version + update-schema to change it.`);
    const mods = await call('GET', `/api/dynamic/Shesha/Module/Crud/GetAll?${q({ maxResultCount: 1000, properties: 'id name' })}`);
    const mod = (mods?.items || []).find(m => m.name === opt('module')) || die(`Module ${opt('module')} not found.`);
    const d = await call('POST', `${WD}/Create`, { moduleId: mod.id, name: opt('name'), label: opt('label'), description: opt('description') || '', className: opt('class') });
    await call('PUT', `${WD}/UpdateSchema`, { id: d.id, workflowSchema: readFileSync(opt('schema'), 'utf8') });
    const v = await call('POST', `${WD}/ValidateSchema?${q({ id: d.id })}`);
    if (props) await call('PUT', `${await dynRoute(opt('class'))}/Update`, { id: d.id, ...props });
    out({ id: d.id, validate: v, set: props }, `created ${d.id} (Draft v1); ValidateSchema: ${JSON.stringify(v)}${props ? `; set ${Object.keys(props).join(', ')}` : ''}`);
  },
  async delete() {
    need('id');
    const d = await guardDraft(opt('id'));
    const filter = JSON.stringify({ '==': [{ var: 'workflowDefinition.id' }, d.id] });
    const r = await call('GET', `/api/dynamic/Shesha.Workflow/WorkflowInstance/Crud/GetAll?${q({ maxResultCount: 1, properties: 'id', filter })}`);
    const count = r?.totalCount ?? r?.items?.length;
    if (count === undefined) die(`REFUSED: could not count the instances of ${d.name} v${d.versionNo}; not deleting.`);
    if (count > 0) die(`REFUSED: ${d.name} v${d.versionNo} has instances; deleting would orphan them.`);
    await call('DELETE', `${await dynRoute(d.className)}/Delete?${q({ id: d.id })}`);
    out({ deleted: d.id }, `deleted ${d.name} v${d.versionNo} (${d.id})`);
  },
  async ['new-version']() {
    need('id');
    const d = await getDef(opt('id'));
    const latest = (await versionsOf(modName(d), d.name)).at(-1);
    if (latest?.id !== d.id) die(`REFUSED: v${d.versionNo} is not the latest version; latest is v${latest?.versionNo} (${STATUS[latest?.versionStatus]}). Work on that one.`);
    if (![3, 4].includes(d.versionStatus)) die(`REFUSED: new versions are created from the latest Live or Cancelled version; this one is ${STATUS[d.versionStatus]}${d.versionStatus === 1 ? ' (edit it directly with update-schema)' : ''}.`);
    const r = await call('POST', '/api/services/app/ConfigurationItem/CreateNewVersion', { id: d.id });
    const nid = r?.id || r;
    out({ id: nid, from: d.id }, `new Draft ${nid} (v${d.versionNo + 1}) from ${d.name} v${d.versionNo}`);
  },
  async ['update-schema']() {
    need('id', 'schema');
    const d = await guardDraft(opt('id'));
    await call('PUT', `${WD}/UpdateSchema`, { id: d.id, workflowSchema: readFileSync(opt('schema'), 'utf8') });
    const v = await call('POST', `${WD}/ValidateSchema?${q({ id: d.id })}`);
    const back = await getDef(d.id);
    const same = back.workflowSchema === readFileSync(opt('schema'), 'utf8');
    out({ id: d.id, validate: v, stored: same }, `updated ${d.name} v${d.versionNo} (Draft); ValidateSchema: ${JSON.stringify(v)}; stored schema identical: ${same}`);
    if (!v?.isValid || !same) process.exit(1);
  },
  async validate() { need('id'); const v = await call('POST', `${WD}/ValidateSchema?${q({ id: opt('id') })}`); out(v, JSON.stringify(v)); if (!v?.isValid) process.exit(1); },
  async publish() {
    need('id', 'to');
    const target = { ready: 2, live: 3 }[opt('to')] || die('--to must be ready or live', 2);
    const d = await getDef(opt('id'));
    const steps = d.versionStatus === 1 ? (target === 3 ? [2, 3] : [2]) : d.versionStatus === 2 && target === 3 ? [3] : die(`Cannot move ${STATUS[d.versionStatus]} to ${STATUS[target]}.`);
    for (const s of steps) await call('PUT', '/api/services/app/ConfigurationItem/UpdateStatus', { filter: JSON.stringify({ in: [{ var: 'Id' }, [d.id]] }), status: s });
    const after = await getDef(d.id);
    out(after, `${d.name} v${d.versionNo}: ${STATUS[d.versionStatus]} → ${STATUS[after.versionStatus]}`);
  },
};

if (!commands[cmd]) die(`unknown command ${cmd}; run with --help`, 2);
try { await commands[cmd](); } catch (e) { die(e.message); }
