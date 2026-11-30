#!/usr/bin/env node
// Idempotent synthetic test data for a LOCAL Shesha backend (environment-and-test-data.md §4).
// Creates users (+ persons) and role appointments, then domain records through dynamic CRUD, resolving references
// between them. Re-running finds what exists (by username / match fields) and creates only what is missing.
//
// Usage: node seed.mjs <seed.json> [--url http://localhost:21021] [--out ids.json]
// Admin credentials: WA_BACKEND_USER / WA_BACKEND_PASSWORD. Test-user password: WA_TEST_PASSWORD. Nothing is printed.
//
// seed.json:
// { "prefix": "wa-test-",
//   "users":   [ { "key": "capturer", "username": "wa-test-capturer", "firstName": "Capturer", "lastName": "Test", "roles": ["System Administrator"] } ],
//   "records": [ { "key": "tpl", "entity": "Shesha.EReport/ReportTemplate", "match": { "name": "wa-test-template" },
//                  "data": { "name": "wa-test-template", "allUnitsToComment": true } },
//                { "key": "unitA", "entity": "Shesha.EReport/ReportUnitAssignment", "match": { "...": "..." },
//                  "data": { "administrator": "@user:admA", "reportOwners": ["@user:ownerA"], "template": "@rec:tpl" } } ] }
// "@user:<key>" → { id: <personId> }, "@rec:<key>" → { id: <recordId> }; arrays of references are many-to-many lists.
// Every username and every match value must start with the prefix (safety: only test data is touched).
//   "files": [ { "owner": "@rec:profile", "ownerType": "My.Module.Domain.Profile", "propertyName": "identificationDocument",
//                "path": "C:/tmp/wa-test-id.pdf" } ]          // or "category": "<filesCategory>" instead of propertyName
//   uploads through /api/StoredFile/Upload; skipped when the property already holds a file (or the category holds the same name).
// A record that fails (e.g. 404: the entity has no dynamic CRUD on this version, such as Shesha.Enterprise/PositionAppointment
// on 0.43) is reported and the run continues; records that reference it are skipped. Exit code 1 if anything failed.
// Forms usually read more than the workflow needs (profile location, ID document, banking details…): seed what the TASK
// FORMS dereference too, or the portal walk fails where the API walk passed (environment-and-test-data.md §4).
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const a = process.argv.slice(2);
const opt = n => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const file = a.find((x, i) => !x.startsWith('--') && !['--url', '--out'].includes(a[i - 1]));
if (!file) { console.error('usage: node seed.mjs <seed.json> [--url <local url>] [--out ids.json]'); process.exit(2); }
const base = (opt('--url') || process.env.WA_BACKEND_URL || 'http://localhost:21021').replace(/\/$/, '');
if (!/^(localhost|127(\.\d+){3}|::1|\[::1\])$/i.test(new URL(base).hostname)) { console.error(`REFUSED: ${base} is not a local backend.`); process.exit(1); }
const seed = JSON.parse(readFileSync(file, 'utf8'));
const prefix = seed.prefix || 'wa-test-';
const die = m => { console.error(m); process.exit(1); };
for (const u of seed.users || []) if (!u.username?.startsWith(prefix)) die(`REFUSED: user "${u.username}" does not start with "${prefix}"`);
for (const r of seed.records || []) for (const v of Object.values(r.match || {})) if (typeof v === 'string' && !v.startsWith('@') && !v.startsWith(prefix)) die(`REFUSED: record "${r.key}" matches on "${v}", which does not start with "${prefix}" (only prefixed test data may be found or created)`);
if (!(seed.records || []).every(r => r.match && Object.keys(r.match).length)) die('every record needs "match" (prefixed fields) for idempotency');
const testPw = process.env.WA_TEST_PASSWORD; if ((seed.users || []).length && !testPw) die('Set WA_TEST_PASSWORD (password for the synthetic users).');
const user = process.env.WA_BACKEND_USER, pw = process.env.WA_BACKEND_PASSWORD; if (!user || !pw) die('Set WA_BACKEND_USER and WA_BACKEND_PASSWORD (local admin).');

const auth = await (await fetch(`${base}/api/TokenAuth/Authenticate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userNameOrEmailAddress: user, password: pw }) })).json();
const token = auth?.result?.accessToken || die('Admin authentication failed.');
async function api(method, path, body) {
  const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { }
  if (!r.ok || j?.success === false) { const e = new Error(`${method} ${path} → HTTP ${r.status}: ${j?.error?.message ?? ''} ${JSON.stringify(j?.error?.validationErrors ?? j?.error?.details ?? t.slice(0, 200))}`); e.status = r.status; throw e; }
  return j?.result;
}
const crud = entity => { const [mod, name] = entity.split('/'); return `/api/dynamic/${mod}/${name}/Crud`; };
const findOne = async (entity, match) => {
  // reference values ({ id }) match on <key>.id; at least one match value must be a prefixed string or a reference to seeded data
  const filter = JSON.stringify({ and: Object.entries(match).map(([k, v]) => v && typeof v === 'object' && v.id ? { '==': [{ var: `${k}.id` }, v.id] } : { '==': [{ var: k }, v] }) });
  const r = await api('GET', `${crud(entity)}/GetAll?maxResultCount=2&properties=id&filter=${encodeURIComponent(filter)}`);
  if ((r?.items || []).length > 1) throw new Error(`${entity} ${JSON.stringify(match)} matches more than one record`);
  return r?.items?.[0]?.id;
};

const ids = { users: {}, records: {} };
const log = [];
for (const u of seed.users || []) {
  const email = u.email || `${u.username}@wa-test.local`;
  let personId = await findOne('Shesha/Person', { emailAddress1: email }).catch(() => undefined);
  if (!personId) {
    const r = await api('POST', '/api/services/app/UserManagement/Create', { userName: u.username, password: testPw, passwordConfirmation: testPw, firstName: u.firstName || u.key, lastName: u.lastName || 'Test',
      emailAddress: email, mobileNumber: u.mobile || null, typeOfAccount: { itemValue: 1 }, requireChangePassword: false });
    personId = r?.id || await findOne('Shesha/Person', { emailAddress1: email });
    log.push(`created user ${u.username}`);
  } else log.push(`user ${u.username} exists`);
  ids.users[u.key] = { username: u.username, personId };
  for (const roleName of u.roles || []) {
    const roles = await api('GET', `/api/dynamic/Shesha/ShaRole/Crud/GetAll?maxResultCount=10&properties=id%20name&filter=${encodeURIComponent(JSON.stringify({ '==': [{ var: 'name' }, roleName] }))}`);
    const role = roles?.items?.[0] || die(`role "${roleName}" not found: create it as configuration first`);
    // Shesha ≥ 0.43.40 locks the generic CRUD and offers AddToRole; older versions only have the generic CRUD.
    const existing = await findOne('Shesha/ShaRoleAppointedPerson', { role: { id: role.id }, person: { id: personId } }).catch(() => undefined);
    if (existing) { log.push(`  already in ${roleName}`); continue; }
    try { await api('POST', '/api/services/app/ShaRoleAppointedPersonActions/AddToRole', { roleId: role.id, personId }); log.push(`  appointed to ${roleName} (AddToRole)`); }
    catch (e) {
      if (/already|exist|duplicate/i.test(e.message)) { log.push(`  already in ${roleName}`); continue; }
      if (e.status !== 404) throw e;
      await api('POST', `${crud('Shesha/ShaRoleAppointedPerson')}/Create`, { role: { id: role.id }, person: { id: personId } });
      log.push(`  appointed to ${roleName} (generic CRUD; AddToRole not available on this version)`);
    }
  }
}
const failed = new Set();
const resolve = v => {
  if (Array.isArray(v)) return v.map(resolve);
  if (typeof v === 'string' && v.startsWith('@user:')) { const u = ids.users[v.slice(6)]; if (!u) throw new Error(`unknown user ref ${v}`); return { id: u.personId }; }
  if (typeof v === 'string' && v.startsWith('@rec:')) { const k = v.slice(5); const r = ids.records[k]; if (!r) throw new Error(failed.has(k) ? `depends on ${v}, which failed` : `unknown record ref ${v} (define it earlier)`); return { id: r }; }
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)]));
  return v;
};
const hint = e => e.status === 404 ? ' (the entity has no dynamic CRUD on this backend: create it through its app service, the admin UI, or a local SQL insert, then re-run; see environment-and-test-data.md §4)'
  : e.status === 405 ? ' (wrong HTTP verb for this endpoint)' : '';
for (const r of seed.records || []) {
  try {
    let id = await findOne(r.entity, resolve(r.match));
    if (!id) { const res = await api('POST', `${crud(r.entity)}/Create`, resolve(r.data)); id = res?.id; log.push(`created ${r.entity} ${r.key} (${id})`); }
    else log.push(`${r.entity} ${r.key} exists (${id})`);
    ids.records[r.key] = id;
  } catch (e) { failed.add(r.key); log.push(`FAIL ${r.entity} ${r.key}: ${e.message}${hint(e)}`); }
}
for (const f of seed.files || []) {
  const label = `file ${f.path} → ${f.owner}.${f.propertyName || f.category}`;
  try {
    const owner = resolve(f.owner)?.id; if (!owner) throw new Error('owner did not resolve');
    if (!basename(f.path).startsWith(prefix)) throw new Error(`file name must start with "${prefix}"`);
    const q = `ownerId=${owner}&ownerType=${encodeURIComponent(f.ownerType)}`;
    const existing = f.propertyName
      ? await api('GET', `/api/StoredFile/EntityProperty?${q}&propertyName=${encodeURIComponent(f.propertyName)}`).catch(() => null)
      : (await api('GET', `/api/StoredFile/FilesList?${q}&filesCategory=${encodeURIComponent(f.category)}`).catch(() => []))?.find?.(x => x.name === basename(f.path));
    if (existing?.id) { log.push(`${label} exists`); continue; }
    const form = new FormData();
    form.append('ownerId', owner); form.append('ownerType', f.ownerType);
    if (f.propertyName) form.append('propertyName', f.propertyName); else form.append('filesCategory', f.category);
    form.append('file', new Blob([readFileSync(f.path)]), basename(f.path));
    const r = await fetch(`${base}/api/StoredFile/Upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.success === false) throw new Error(`upload → HTTP ${r.status}: ${j?.error?.message ?? ''}`);
    log.push(`uploaded ${label}`);
  } catch (e) { failed.add(f.path); log.push(`FAIL ${label}: ${e.message}`); }
}
console.log(log.join('\n'));
if (opt('--out')) writeFileSync(opt('--out'), JSON.stringify(ids, null, 1));
if (failed.size) { console.log(`\n${failed.size} item(s) failed; ids of everything else were written.`); process.exit(1); }
