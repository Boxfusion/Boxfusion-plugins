#!/usr/bin/env node
// Gap analysis between two process sources, in business terms.
// Each side can be a BPMN (.bpmn / config-item .json), draw.io (.drawio), Process Brief (.md) or a saved .inventory.json.
//
// Usage: node compare.mjs <A> <B> [--labels "Brief,Generated"] [--json out.json]
//        node compare.mjs <source> <generated.bpmn> --coverage [--reconcile reconcile.json]
//
// --coverage: A is the authority (e.g. the approved brief); exit 1 if any A step, outcome, event or end state
//             is missing from B and is not ruled out in the reconciliation file.
// reconcile.json (transient, from the design's reconciliation table):
//   { "excluded": ["<A item name>", ...], "renamed": { "<A name>": "<B name>" } }
//   An item is a step name, "<step>.<outcome>", "<step>.*" (all its outcomes), "event:<name>" or "end:<name>".
import { readFileSync, writeFileSync } from 'node:fs';
import { load, similarity, norm } from './lib/inventory.mjs';

const args = process.argv.slice(2);
const files = args.filter((a, i) => !a.startsWith('--') && !['--labels', '--json', '--reconcile'].includes(args[i - 1]));
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
if (files.length !== 2) { console.error('usage: node compare.mjs <A> <B> [--labels "A,B"] [--json out.json] [--coverage] [--reconcile reconcile.json]'); process.exit(2); }
const [la, lb] = (opt('--labels') || 'A,B').split(',');
const coverage = args.includes('--coverage');
const rec = opt('--reconcile') ? JSON.parse(readFileSync(opt('--reconcile'), 'utf8')) : { excluded: [], renamed: {} };
const excluded = new Set((rec.excluded || []).map(norm));
// renamed keys/values accept the same prefixes as excluded ("event:<name>", "end:<name>"); the prefix is ignored for matching
const unprefix = s => String(s).replace(/^(event|end):\s*/i, '');
const renamed = new Map(Object.entries(rec.renamed || {}).map(([k, v]) => [norm(unprefix(k)), unprefix(v)]));

const A = await load(files[0]), B = await load(files[1]);
const SYSTEM = new Set(['service', 'script', 'send']);
const human = inv => inv.steps.filter(s => !SYSTEM.has(s.kind));

// Greedy best-first matching of names (≥ 0.5 similarity), honouring explicit renames.
function match(as, bs, nameA = x => x.name, nameB = x => x.name, min = 0.5) {
  const pairs = [];
  for (const a of as) for (const b of bs) {
    const target = renamed.get(norm(nameA(a)));
    const s = target ? (norm(target) === norm(nameB(b)) ? 1.01 : 0) : similarity(nameA(a), nameB(b));
    if (s >= min) pairs.push({ a, b, s });
  }
  pairs.sort((x, y) => y.s - x.s);
  const usedA = new Set(), usedB = new Set(), m = [];
  for (const p of pairs) if (!usedA.has(p.a) && !usedB.has(p.b)) { usedA.add(p.a); usedB.add(p.b); m.push(p); }
  return { matched: m, onlyA: as.filter(a => !usedA.has(a)), onlyB: bs.filter(b => !usedB.has(b)) };
}

const steps = match(human(A), human(B));
const L = [`# Gap analysis: ${la} vs ${lb}`, '', `- ${la}: ${A.source.file} (${A.source.kind})`, `- ${lb}: ${B.source.file} (${B.source.kind})`, ''];
const missing = [];
// "<step>.*" in reconcile.json excludes every outcome of that step (legacy outcomes are long condition chains)
const wild = (rec.excluded || []).filter(x => x.endsWith('.*')).map(x => norm(x.slice(0, -2)));
const isOut = key => excluded.has(norm(key)) || wild.some(w => norm(key).startsWith(w + ' ') || norm(key) === w);

L.push('## Steps', '', `| ${la} | ${lb} | Match | Differences |`, '|---|---|---|---|');
for (const { a, b, s } of steps.matched) {
  const diffs = [];
  const short = x => x.length > 50 ? x.slice(0, 47) + "…" : x;
  if (A.source.kind === B.source.kind && a.actor && b.actor && norm(a.actor) !== norm(b.actor)) diffs.push(`actor: ${short(a.actor)} ≠ ${short(b.actor)}`);
  if (!!a.multi !== !!b.multi) diffs.push(`per-item: ${a.multi ? 'yes' : 'no'} ≠ ${b.multi ? 'yes' : 'no'}`);
  const dm = match(a.decisions, b.decisions, d => d.label, d => d.label, 0.34);
  // Outcomes labelled differently but going to the same place (e.g. "Yes" vs "Approve") are the same outcome.
  const sameTarget = (x, y) => x.to.some(p => y.to.some(q => similarity(p, q) >= 0.5));
  for (const da of [...dm.onlyA]) {
    const db = dm.onlyB.find(y => sameTarget(da, y));
    if (!db) continue;
    dm.onlyA.splice(dm.onlyA.indexOf(da), 1); dm.onlyB.splice(dm.onlyB.indexOf(db), 1);
    diffs.push(`"${da.label}" is labelled "${db.label}"`);
  }
  for (const d of dm.onlyA) { diffs.push(`outcome only in ${la}: "${d.label}"`); if (!isOut(`${a.name}.${d.label}`)) missing.push(`${a.name}.${d.label}`); }
  for (const d of dm.onlyB) diffs.push(`outcome only in ${lb}: "${d.label}"`);
  for (const { a: da, b: db } of dm.matched) {
    const ta = da.to.map(norm), tb = db.to.map(norm);
    if (ta.length && tb.length && !ta.some(x => tb.some(y => similarity(x, y) >= 0.5))) diffs.push(`"${da.label}" goes to ${da.to.join(', ')} ≠ ${db.to.join(', ')}`);
  }
  L.push(`| ${a.name} | ${b.name} | ${s > 1 ? 'renamed' : s >= 1 ? 'same' : 'similar'} | ${diffs.join('; ') || '—'} |`);
}
for (const a of steps.onlyA) { L.push(`| **${a.name}** | — | missing in ${lb} | ${a.actor ? `actor ${a.actor}` : ''} |`); if (!isOut(a.name)) missing.push(a.name); }
for (const b of steps.onlyB) L.push(`| — | **${b.name}** | only in ${lb} | ${b.actor ? `actor ${b.actor}` : ''} |`);

const sysm = match(A.steps.filter(s => SYSTEM.has(s.kind)), B.steps.filter(s => SYSTEM.has(s.kind)));
L.push('', '**System steps** (service/script/send):', `- Both: ${sysm.matched.map(p => p.a.name === p.b.name ? p.a.name : `${p.a.name} ≈ ${p.b.name}`).join(', ') || 'none'}`,
  `- Only ${la}: ${sysm.onlyA.map(s => s.name).join(', ') || 'none'}`, `- Only ${lb}: ${sysm.onlyB.map(s => s.name).join(', ') || 'none'}`);
for (const a of sysm.onlyA) if (A.source.kind !== 'bpmn' && !isOut(a.name)) missing.push(a.name);

const ev = match(A.events, B.events, e => e.message || e.name || e.on, e => e.message || e.name || e.on, 0.34);
// Events named differently (message name vs business name) are the same event if they occur during the same step and start the same step.
for (const a of [...ev.onlyA]) {
  const b = ev.onlyB.find(y => similarity(a.on, y.on) >= 0.5 && a.to.some(p => y.to.some(q => similarity(p, q) >= 0.5)));
  if (!b) continue;
  ev.onlyA.splice(ev.onlyA.indexOf(a), 1); ev.onlyB.splice(ev.onlyB.indexOf(b), 1); ev.matched.push({ a, b, s: 0.5 });
}
L.push('', '## Events during steps', '', `| ${la} | ${lb} |`, '|---|---|');
const evText = e => `${e.kind}${e.message ? ` \`${e.message}\`` : ''} ${e.name ? `"${e.name}"` : ''} on ${e.on ?? '?'} → ${e.to.join(', ') || '?'}`;
for (const { a, b } of ev.matched) L.push(`| ${evText(a)} | ${evText(b)} |`);
for (const a of ev.onlyA) { L.push(`| ${evText(a)} | **missing** |`); if (!isOut(`event:${a.name || a.message}`)) missing.push(`event:${a.name || a.message}`); }
for (const b of ev.onlyB) L.push(`| **missing** | ${evText(b)} |`);
if (!A.events.length && !B.events.length) L.push('| none | none |');

const en = match(A.ends.map(n => ({ name: n })), B.ends.map(n => ({ name: n })), x => x.name, x => x.name, 0.34);
L.push('', '## End states', '', `- Both: ${en.matched.map(p => p.a.name === p.b.name ? p.a.name : `${p.a.name} ≈ ${p.b.name}`).join(', ') || 'none'}`,
  `- Only ${la}: ${en.onlyA.map(x => x.name).join(', ') || 'none'}`, `- Only ${lb}: ${en.onlyB.map(x => x.name).join(', ') || 'none'}`);
for (const x of en.onlyA) if (!isOut(`end:${x.name}`)) missing.push(`end:${x.name}`);

L.push('', '## Issues found in each source');
for (const [lab, inv] of [[la, A], [lb, B]]) L.push('', `**${lab}:** ${inv.issues.length ? '' : 'none'}`, ...inv.issues.map(i => `- ${i}`));

if (coverage) {
  L.push('', '## Coverage', '', missing.length
    ? `FAIL: ${missing.length} ${la} item(s) not in ${lb} and not excluded in the reconciliation: ${missing.join('; ')}`
    : `PASS: every ${la} step, outcome, event and end state is in ${lb} or explicitly excluded`);
}
const out = L.join('\n');
console.log(out);
if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify({ A, B, steps: steps.matched.map(p => [p.a.name, p.b.name]), onlyA: steps.onlyA.map(s => s.name), onlyB: steps.onlyB.map(s => s.name), missing }, null, 1));
process.exit(coverage && missing.length ? 1 : 0);
