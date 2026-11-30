#!/usr/bin/env node
// Establish which database and services a Shesha application would use before it is run, and refuse
// anything that is not local. Values are classified, never printed (passwords are always masked).
//
// Usage: node env-check.mjs <repo-or-host-project-dir> [--environment Development] [--json]
//
// Reads (when present): appsettings.json, appsettings.<Environment>.json, Properties/launchSettings.json
// (ASPNETCORE_ENVIRONMENT, applicationUrl), user secrets (<UserSecretsId> in the .csproj →
// %APPDATA%/Microsoft/UserSecrets/<id>/secrets.json or ~/.microsoft/usersecrets/<id>/secrets.json),
// .env files, docker-compose files, and process environment overrides (ConnectionStrings__*, *_URL).
// Later sources override earlier ones, as in ASP.NET Core configuration.
//
// Exit codes: 0 every endpoint that would be used is local; 1 a non-local endpoint would be used
// (or could not be classified); 2 usage / nothing found.
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import os from 'node:os';

const args = process.argv.slice(2);
const root = args.find(a => !a.startsWith('--'));
const optEnv = (() => { const i = args.indexOf('--environment'); return i >= 0 ? args[i + 1] : undefined; })();
if (!root || !existsSync(root)) { console.error('usage: node env-check.mjs <repo-or-host-project-dir> [--environment <Name>] [--json]'); process.exit(2); }

const SKIP = new Set(['node_modules', 'bin', 'obj', '.git', '.vs', 'packages', 'dist']);
function walk(dir, depth = 0, acc = []) {
  if (depth > 6) return acc;
  for (const n of readdirSync(dir)) {
    if (SKIP.has(n)) continue;
    const p = join(dir, n);
    let s; try { s = statSync(p); } catch { continue; }
    if (s.isDirectory()) walk(p, depth + 1, acc); else acc.push(p);
  }
  return acc;
}
const files = walk(root);
const unreadable = [];
const readJson = p => {
  if (!existsSync(p)) return undefined;
  try { return JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, '').replace(/^\s*\/\/.*$/gm, '')); }
  catch (e) { unreadable.push(`${p}: ${e.message}`); return undefined; }
};

// Host projects: folders with a launchSettings.json or an appsettings.json next to a *.csproj (tests are reported separately).
const hosts = [...new Set(files.filter(f => /appsettings\.json$/i.test(f)).map(dirname))];
if (!hosts.length) { console.error(`No appsettings.json found under ${root}.`); process.exit(2); }

const LOCAL_HOST = /^(localhost|127(\.\d+){3}|::1|\.|\(local\)|host\.docker\.internal|[a-z0-9_-]+)$/i; // a single label = docker-compose service or this machine
const isLocalHost = h => { h = String(h || '').trim(); return /^\(localdb\)/i.test(h) || LOCAL_HOST.test(h) || h.toLowerCase() === os.hostname().toLowerCase(); };
const hostOf = raw => {
  const h = String(raw).trim().replace(/^tcp:/i, '').replace(/,\d+$/, '');
  return /^\(localdb\)/i.test(h) ? h : h.split('\\')[0].replace(/:\d+$/, ''); // "server\instance" → server
};
function classifyConn(value) {
  const v = String(value).trim();
  if (!v) return { kind: 'empty', local: true, host: '' };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) { try { const u = new URL(v); return { kind: 'url', host: u.hostname, local: isLocalHost(u.hostname) }; } catch { return { kind: 'url', host: '?', local: false }; } }
  if (/^[/~.]|^\{/.test(v) && !v.includes('=')) return { kind: 'relative path or template', host: '', local: true, notEndpoint: true };
  const m = v.match(/(?:^|;)\s*(?:Data Source|Server|Address|Addr|Network Address|Host)\s*=\s*([^;]+)/i);
  if (m) { const h = hostOf(m[1]); return { kind: 'connection string', host: h, local: isLocalHost(h) }; }
  if (/(?:^|;)\s*(?:Filename)\s*=|Data Source=[^;]*\.(db|sqlite)\b/i.test(v)) return { kind: 'file database', host: 'file', local: true };
  if (/^[a-z0-9.-]+(:\d+)?$/i.test(v)) { const h = v.replace(/:\d+$/, ''); return { kind: 'host name', host: h, local: isLocalHost(h) }; }
  return { kind: 'unrecognised', host: '?', local: false };
}
const mask = s => String(s).replace(/(Password|Pwd|User ID|Uid|AccountKey|SharedAccessKey|apikey|secret)\s*=\s*[^;]*/gi, '$1=***');
const flatten = (o, pre = '', acc = {}) => { for (const [k, v] of Object.entries(o || {})) { const key = pre ? `${pre}:${k}` : k; if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, acc); else acc[key] = v; } return acc; };
const ENDPOINT_KEY = /^ConnectionStrings:|(Url|Uri|Address|Endpoint|Host|Server)$/i;
const IGNORE_KEY = /^(App:(ServerRootAddress|ClientRootAddress|CorsOrigins)|Kestrel:|Logging:|AllowedHosts$|.*:Swagger)/i; // the app's own address / CORS are not outbound dependencies

const report = [];
let refuse = false;
for (const host of hosts) {
  const isTest = /(^|[.\-_])(unit|integration)?tests?$|\.Tests?\./i.test(basename(host));
  const ls = readJson(join(host, 'Properties', 'launchSettings.json'));
  const profile = ls && (Object.values(ls.profiles || {}).find(p => p.commandName === 'Project') || Object.values(ls.profiles || {}).find(p => p.commandName === 'IISExpress')) || {};
  const appUrl = profile.applicationUrl || (profile.commandName === 'IISExpress' ? ls?.iisSettings?.iisExpress?.applicationUrl : undefined);
  const envName = optEnv || process.env.ASPNETCORE_ENVIRONMENT || profile.environmentVariables?.ASPNETCORE_ENVIRONMENT || 'Production';
  const envNote = optEnv || process.env.ASPNETCORE_ENVIRONMENT || profile.environmentVariables?.ASPNETCORE_ENVIRONMENT ? '' : ' (ASPNETCORE_ENVIRONMENT not set: ASP.NET Core defaults to Production)';
  const layers = [];
  const add = (source, obj) => obj && layers.push({ source, values: flatten(obj) });
  add('appsettings.json', readJson(join(host, 'appsettings.json')));
  for (const f of readdirSync(host).filter(n => /^appsettings\.(.+)\.json$/i.test(n))) {
    const env = f.match(/^appsettings\.(.+)\.json$/i)[1];
    if (env.toLowerCase() === envName.toLowerCase() || (isTest && /test/i.test(env))) add(f, readJson(join(host, f)));
  }
  const csproj = readdirSync(host).find(n => n.endsWith('.csproj'));
  const secretsId = csproj && readFileSync(join(host, csproj), 'utf8').match(/<UserSecretsId>([^<]+)</)?.[1];
  if (secretsId) {
    const candidates = [join(process.env.APPDATA || '', 'Microsoft', 'UserSecrets', secretsId, 'secrets.json'), join(os.homedir(), '.microsoft', 'usersecrets', secretsId, 'secrets.json')];
    const found = candidates.find(existsSync);
    if (found) add(`user secrets (${secretsId})`, readJson(found)); else layers.push({ source: `user secrets (${secretsId}): none on this machine`, values: {} });
  }
  const envOverrides = {};
  for (const [k, v] of Object.entries({ ...profile.environmentVariables, ...process.env })) if (/^ConnectionStrings__|__(Url|Uri|Address|Endpoint|Host|Server)$/i.test(k)) envOverrides[k.replace(/__/g, ':')] = v;
  if (Object.keys(envOverrides).length) layers.push({ source: 'environment variables', values: envOverrides });

  const effective = {};
  for (const l of layers) for (const [k, v] of Object.entries(l.values)) if (ENDPOINT_KEY.test(k) && !IGNORE_KEY.test(k) && typeof v === 'string') effective[k] = { value: v, source: l.source };
  const endpoints = Object.entries(effective).map(([key, { value, source }]) => ({ key, source, ...classifyConn(value) })).filter(e => !e.notEndpoint);
  for (const e of endpoints) if (!e.local && !isTest) refuse = true;
  report.push({ project: host, environment: envName + envNote, test: isTest, applicationUrl: appUrl, sources: layers.map(l => l.source), endpoints });
}

// docker-compose and .env: listed for the developer (services the app may expect), not part of the verdict.
if (unreadable.length) refuse = true;
const extras = files.filter(f => /docker-compose.*\.ya?ml$|(^|[\\/])\.env(\.[\w-]+)?$/i.test(f)).map(f => f.slice(root.length + 1));

if (args.includes('--json')) { console.log(JSON.stringify({ verdict: refuse ? 'REFUSE' : 'LOCAL', hosts: report, unreadable, extras }, null, 1)); process.exit(refuse ? 1 : 0); }
console.log(`# Environment check: ${root}\n`);
for (const r of report) {
  console.log(`## ${r.project.slice(root.length + 1) || '.'}${r.test ? ' (test project)' : ''}\n- environment: ${r.environment}${r.applicationUrl ? `; app URL ${r.applicationUrl}` : ''}\n- configuration read: ${r.sources.join(' → ')}`);
  if (!r.endpoints.length) console.log('- outbound endpoints: none configured');
  for (const e of r.endpoints) console.log(`- ${e.local ? 'LOCAL    ' : 'NON-LOCAL'} ${e.key} (${e.kind}, host "${e.host}", from ${e.source})`);
  console.log('');
}
if (unreadable.length) console.log(['UNREADABLE configuration (cannot tell which endpoints apply):', ...unreadable.map(u => `- ${u}`), ''].join('\n'));
if (extras.length) console.log(`Also present (services the app may expect; check before starting): ${extras.join(', ')}\n`);
console.log(refuse
  ? 'VERDICT: REFUSE. A non-local database or service would be used. Do not run, migrate or test against it; ask the developer for a local configuration (e.g. user secrets or appsettings.Development.json pointing at a local database).'
  : 'VERDICT: LOCAL. Every endpoint the host would use is local.');
process.exit(refuse ? 1 : 0);
