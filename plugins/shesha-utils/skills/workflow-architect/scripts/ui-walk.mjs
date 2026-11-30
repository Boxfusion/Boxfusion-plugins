#!/usr/bin/env node
// End-to-end check through the REAL portal UI (Playwright): a person starts the workflow from "Create New", opens each
// task from the task page, fills the form by label and clicks the decision button. A path passes only if every page
// renders (no "not found", no failed API call, no error message) and every decision is accepted by the backend.
// This catches what API walks (walk.mjs) cannot: missing or wrongly-bound forms, task pages that do not render,
// form data the backend rejects (e.g. "`Model` is not allowed to be updated"), buttons that are not there.
//
// Usage: node ui-walk.mjs <ui-scenario.json> [--portal http://localhost:3000] [--backend http://localhost:21021]
//                         [--out <dir for screenshots>] [--headed] [--json out.json]
// Passwords: "password" literal or "$ENV_VAR". Local URLs only. Needs Chromium for playwright-core (same as render.mjs).
// Exit codes: 0 all paths passed, 1 a path failed or was refused, 2 usage.
//
// Scenario (ui-scenario.json):
// {
//   "definition": { "module": "Shesha.EReport", "name": "ereport-wa-v2", "label": "eReport WA v2 (sandbox)" },
//   "users": { "admin": { "username": "admin", "password": "$WA_BACKEND_PASSWORD" }, "admA": { "username": "wa-test-adm-a", "password": "$WA_TEST_PASSWORD" } },
//   "paths": [ { "name": "portal start to closed",
//     "start": { "as": "admin" },                                   // clicks My Items → Create New → definition label
//     "steps": [
//       { "task": "Submit Draft", "as": "admin", "fill": [ { "label": "Subject", "text": "wa-test UI 1" }, { "label": "Template", "select": "wa-test-template" } ], "decision": "Submit" },
//       { "task": "Assign Report Owner", "as": "admA", "decision": "Take Ownership" }
//     ],
//     "expect": { "status": "Completed" } } ]
// }
// Options per path/scenario: "myItemsPath" (default /dynamic/Shesha.Workflow/workflows-my-items),
// "taskPath" (default /shesha/workflow-action?id={id}&todoid={todo}).
// "definitionId": "<version id>" (scenario): start THAT version (e.g. a Draft) through the API (Process/Start) instead of
//   "Create New", which always starts the Live version, then drive every task page in the portal. Use it to test a Draft
//   before the publish gate; the "Create New" entry itself is then not exercised, so run once more from Create New after
//   publishing. "expect": { "subStatus": <item value> } asserts the sub-status as well.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const a = process.argv.slice(2);
const opt = n => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const file = a.find((x, i) => !x.startsWith('--') && !['--portal', '--backend', '--out', '--json'].includes(a[i - 1]));
if (!file) { console.error('usage: node ui-walk.mjs <ui-scenario.json> [--portal url] [--backend url] [--out dir] [--headed] [--json out.json]'); process.exit(2); }
const portal = (opt('--portal') || 'http://localhost:3000').replace(/\/$/, '');
const backend = (opt('--backend') || process.env.WA_BACKEND_URL || 'http://localhost:21021').replace(/\/$/, '');
for (const u of [portal, backend]) if (!/^(localhost|127(\.\d+){3}|\[::1\])$/i.test(new URL(u).hostname)) { console.error(`REFUSED: ${u} is not local.`); process.exit(1); }
const sc = JSON.parse(readFileSync(file, 'utf8'));
const out = opt('--out'); if (out) mkdirSync(out, { recursive: true });
const myItemsPath = sc.myItemsPath || '/dynamic/Shesha.Workflow/workflows-my-items';
const taskPath = sc.taskPath || '/shesha/workflow-action?id={id}&todoid={todo}';
const WF = { 1: 'Draft', 2: 'InProgress', 3: 'Completed', 4: 'Cancelled', 5: 'Suspended' };

const pw = u => { const x = sc.users?.[u] || {}; const p = String(x.password || ''); return p.startsWith('$') ? process.env[p.slice(1)] : p; };
const tokens = new Map();
async function token(user) {
  if (tokens.has(user)) return tokens.get(user);
  const r = await fetch(`${backend}/api/TokenAuth/Authenticate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userNameOrEmailAddress: sc.users[user].username, password: pw(user) }) });
  const t = (await r.json().catch(() => ({})))?.result?.accessToken; if (!t) throw new Error(`API login failed for "${user}"`);
  tokens.set(user, t); return t;
}
const api = async (path, user) => { const r = await fetch(backend + path, { headers: { Authorization: `Bearer ${await token(user)}` } }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`GET ${path} → ${r.status} ${j?.error?.message ?? ''}`); return j.result; };
const sameTask = (t, n) => String(t || '').toLowerCase().includes(String(n).toLowerCase());

const browser = await chromium.launch({ headless: !a.includes('--headed') });
const results = [];
let shot = 0;
for (const p of sc.paths || []) {
  const log = []; let ok = true; let id;
  const fail = m => { ok = false; log.push(`FAIL ${m}`); };
  const ctxs = new Map();
  // one browser context per user, logged in through the portal's own login page
  async function pageAs(user) {
    if (ctxs.has(user)) return ctxs.get(user);
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await ctx.newPage();
    page.apiErrors = [];
    page.on('response', async res => {
      if (!res.url().startsWith(backend) || res.status() < 400) return;
      let msg = ''; try { const j = await res.json(); msg = j?.error?.details || j?.error?.message || ''; } catch { }
      page.apiErrors.push(`${res.request().method()} ${res.url().replace(backend, '').split('?')[0]} → ${res.status()} ${msg}`.trim());
    });
    await page.goto(`${portal}/login`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('textbox', { name: 'Username' }).waitFor({ timeout: 60000 });
    await page.waitForLoadState('networkidle').catch(() => { });
    await page.getByRole('textbox', { name: 'Username' }).fill(sc.users[user].username);
    await page.getByRole('textbox', { name: 'Password' }).fill(pw(user));
    await page.getByRole('button', { name: 'Sign In' }).click();
    await page.waitForURL(u => !/\/login/.test(u.toString()), { timeout: 60000 }).catch(() => { throw new Error(`portal login failed for "${user}"`); });
    ctxs.set(user, page); return page;
  }
  const snap = async (page, label) => { if (!out) return; shot++; const f = join(out, `${String(shot).padStart(2, '0')}-${label.replace(/[^\w-]+/g, '_').slice(0, 60)}.png`); await page.screenshot({ path: f, fullPage: true }).catch(() => { }); return f; };
  const pageProblems = async page => {
    const body = await page.locator('body').innerText().catch(() => '');
    const probs = [];
    if (/\b404\b|not found/i.test(body) && /form/i.test(body)) probs.push(`page shows: ${(body.match(/[^\n]*not found[^\n]*/i) || ['not found'])[0].trim()}`);
    const errs = await page.locator('.ant-message-error, .ant-notification-notice-error, .ant-alert-error').allInnerTexts().catch(() => []);
    for (const e of errs) if (e.trim()) probs.push(`error shown: ${e.trim().slice(0, 200)}`);
    return probs;
  };
  try {
    const sp = await pageAs(p.start.as);
    if (sc.definitionId) {
      // ---- start a specific version (Draft) through the API; the task pages are still driven in the portal
      const r = await fetch(`${backend}/api/services/SheshaWorkflow/Process/Start`, { method: 'POST', headers: { Authorization: `Bearer ${await token(p.start.as)}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ workflowDefinitionId: sc.definitionId, data: p.start.data ?? null }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j?.result?.workflowInstanceId) throw new Error(`API start failed: HTTP ${r.status} ${j?.error?.details || j?.error?.message || ''}`);
      id = j.result.workflowInstanceId;
      log.push(`${p.start.as} started ${id} through the API (version ${sc.definitionId}; "Create New" not exercised)`);
    } else {
    // ---- start from the portal: My Items → Create New → definition
    await sp.goto(portal + myItemsPath, { waitUntil: 'domcontentloaded' });
    await sp.getByRole('button', { name: /Create New/ }).waitFor({ timeout: 60000 });
    const startResp = sp.waitForResponse(r => /\/Process\/Start(ByName)?\b/.test(r.url()) && r.request().method() === 'POST', { timeout: 60000 });
    await sp.getByRole('button', { name: /Create New/ }).click();
    await sp.getByRole('button', { name: sc.definition.label }).click();
    const sr = await startResp;
    const sj = await sr.json().catch(() => ({}));
    if (sr.status() >= 400 || !sj?.result?.workflowInstanceId) throw new Error(`start failed: HTTP ${sr.status()} ${sj?.error?.details || sj?.error?.message || ''}`);
    id = sj.result.workflowInstanceId;
    log.push(`${p.start.as} started ${id} from "Create New"`);
    await snap(sp, 'started');
    }

    for (const [i, st] of (p.steps || []).entries()) {
      const page = await pageAs(st.as);
      page.apiErrors.length = 0;
      // the task must exist for this user (the inbox would show it)
      let todos = [];
      for (let k = 0; k < 10 && !todos.some(t => sameTask(t.actionText, st.task)); k++) { todos = await api(`/api/services/SheshaWorkflow/Process/MyActiveTodoItems?id=${id}`, st.as); if (!todos.some(t => sameTask(t.actionText, st.task))) await new Promise(r => setTimeout(r, 1000)); }
      const todo = todos.find(t => sameTask(t.actionText, st.task));
      if (!todo) { fail(`step ${i + 1}: "${st.as}" has no "${st.task}" task (has: ${todos.map(t => t.actionText).join(', ') || 'nothing'})`); break; }
      await page.goto(portal + taskPath.replace('{id}', id).replace('{todo}', todo.id), { waitUntil: 'domcontentloaded' });
      // the task page renders its form and the decision button
      const button = page.getByRole('button', { name: st.decision, exact: true });
      await button.waitFor({ timeout: 60000 }).catch(() => { });
      await page.waitForLoadState('networkidle').catch(() => { });
      const probs = [...await pageProblems(page), ...page.apiErrors.map(e => `API error while loading: ${e}`)];
      if (probs.length) { await snap(page, `step${i + 1}-load-problem`); fail(`step ${i + 1} "${st.task}" page: ${probs.join('; ')}`); break; }
      if (!(await button.count())) { await snap(page, `step${i + 1}-no-button`); fail(`step ${i + 1}: no "${st.decision}" button on the "${st.task}" page`); break; }
      for (const f of st.fill || []) {
        const field = page.locator('.ant-form-item').filter({ has: page.locator('label', { hasText: f.label }) }).first();
        if (f.text !== undefined) await field.locator('input, textarea').first().fill(String(f.text));
        if (f.select !== undefined) {
          await field.locator('.ant-select').first().click();
          if (f.search) await page.keyboard.type(String(f.search));
          await page.locator('.ant-select-item-option', { hasText: f.select }).first().click({ timeout: 30000 });
        }
      }
      await snap(page, `step${i + 1}-${st.task}-filled`);
      const done = page.waitForResponse(r => /\/Process\/UserTaskComplete/.test(r.url()), { timeout: 60000 });
      await button.click();
      const dr = await done;
      if (dr.status() >= 400) { const j = await dr.json().catch(() => ({})); await snap(page, `step${i + 1}-rejected`); fail(`step ${i + 1}: "${st.decision}" on "${st.task}" rejected: HTTP ${dr.status()} ${j?.error?.details || j?.error?.message || ''}`.trim()); break; }
      await page.waitForLoadState('networkidle').catch(() => { });
      log.push(`step ${i + 1}: ${st.as} opened "${todo.actionText}" in the portal${(st.fill || []).length ? `, filled ${st.fill.map(f => f.label).join(', ')}` : ''}, clicked "${st.decision}"`);
    }
    if (ok && p.expect) {
      await new Promise(r => setTimeout(r, 1000));
      const det = await api(`/api/services/SheshaWorkflow/Process/Details?id=${id}`, p.start.as);
      const status = WF[det?.status] ?? det?.status;
      if (p.expect.status && status !== p.expect.status) fail(`expected status ${p.expect.status}, got ${status}`);
      else if (p.expect.subStatus !== undefined && det?.subStatus !== p.expect.subStatus) fail(`expected sub-status ${p.expect.subStatus}, got ${det?.subStatus}`);
      else log.push(`end: status ${status}, sub-status ${det?.subStatus ?? '-'}`);
    }
  } catch (e) { fail(e.message); }
  for (const pg of ctxs.values()) await pg.context().close();
  results.push({ path: p.name, instance: id, ok, log });
}
await browser.close();
const L = [`# UI walk: ${sc.definition.label} on ${portal} (backend ${backend})`, ''];
for (const r of results) L.push(`## ${r.ok ? 'PASS' : 'FAIL'} ${r.path}${r.instance ? ` (instance ${r.instance})` : ''}`, ...r.log.map(x => `- ${x}`), '');
L.push(`**Paths:** ${results.filter(r => r.ok).length}/${results.length} passed${out ? ` · screenshots in ${out}` : ''}`);
console.log(L.join('\n'));
if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify(results, null, 1));
process.exit(results.length && results.every(r => r.ok) ? 0 : 1);
