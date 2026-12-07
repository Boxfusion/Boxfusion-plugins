#!/usr/bin/env node
// Generates unique FluentMigrator migration numbers (yyyyMMddHHmmss, UTC, real seconds)
// and checks new migrations for clashes. Node 18+, no dependencies.
//
//   node migration-number.mjs                     one number for the repo in the current folder
//   node migration-number.mjs --count 3           three consecutive numbers (one per new migration)
//   node migration-number.mjs --root ../other     also avoid numbers used in another repo (repeatable)
//   node migration-number.mjs --check <file.cs>   validate the numbers in new migration files
//
// Exit code 0 = ok, 1 = a --check problem was found, 2 = usage error.

import fs from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set(['node_modules', 'bin', 'obj', '.git', '.vs', 'packages', 'dist', 'build']);
const MIGRATION_RE = /\[\s*(?:FluentMigrator\.)?Migration(?:Attribute)?\s*\(\s*(\d{12,14})\s*[,)]/g;

function parseArgs(argv) {
  const opts = { roots: [], count: 1, check: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') opts.roots.push(argv[++i]);
    else if (a === '--count') opts.count = Number(argv[++i]);
    else if (a === '--check') { while (argv[i + 1] && !argv[i + 1].startsWith('--')) opts.check.push(argv[++i]); }
    else if (a === '--help' || a === '-h') opts.help = true;
    else { console.error(`Unknown argument: ${a}`); process.exit(2); }
  }
  if (!Number.isInteger(opts.count) || opts.count < 1 || opts.count > 50) { console.error('--count must be 1..50'); process.exit(2); }
  return opts;
}

function findRepoRoot(start) {
  let dir = path.resolve(start);
  while (true) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return path.resolve(start);
    dir = up;
  }
}

// Map of number -> list of files that declare it.
function scan(roots) {
  const found = new Map();
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(path.join(dir, e.name)); }
      else if (e.name.endsWith('.cs')) {
        const file = path.join(dir, e.name);
        const text = fs.readFileSync(file, 'utf8');
        for (const m of text.matchAll(MIGRATION_RE)) {
          const n = m[1];
          if (!found.has(n)) found.set(n, []);
          found.get(n).push(file);
        }
      }
    }
  };
  roots.forEach(walk);
  return found;
}

const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;

// A number ending in 00 looks hand-typed (…120000, …103000) and is exactly what other
// projects tend to pick, so skip those seconds even when the clock genuinely lands on them.
const looksRounded = (n) => n.endsWith('00');

function next(count, taken) {
  const out = [];
  const d = new Date();
  d.setUTCMilliseconds(0);
  while (out.length < count) {
    const n = fmt(d);
    if (!taken.has(n) && !looksRounded(n)) { out.push(n); taken.add(n); }
    d.setUTCSeconds(d.getUTCSeconds() + 1);
  }
  return out;
}

function validDate(n) {
  if (!/^\d{14}$/.test(n)) return false;
  const [y, mo, da, h, mi, s] = [n.slice(0, 4), n.slice(4, 6), n.slice(6, 8), n.slice(8, 10), n.slice(10, 12), n.slice(12, 14)].map(Number);
  const d = new Date(Date.UTC(y, mo - 1, da, h, mi, s));
  return d.getUTCFullYear() === y && d.getUTCMonth() === mo - 1 && d.getUTCDate() === da && d.getUTCHours() === h && d.getUTCMinutes() === mi && d.getUTCSeconds() === s;
}

function check(files, found) {
  let problems = 0;
  for (const f of files) {
    const abs = path.resolve(f);
    let text;
    try { text = fs.readFileSync(abs, 'utf8'); } catch { console.log(`FAIL ${f}: cannot read file`); problems++; continue; }
    const nums = [...text.matchAll(MIGRATION_RE)].map((m) => m[1]);
    if (!nums.length) { console.log(`FAIL ${f}: no [Migration(...)] attribute found`); problems++; continue; }
    for (const n of nums) {
      const issues = [];
      if (!validDate(n)) issues.push('not a real yyyyMMddHHmmss date-time');
      if (looksRounded(n)) issues.push('ends in 00, which looks rounded; take a real number from this script');
      const others = (found.get(n) || []).filter((p) => path.resolve(p) !== abs);
      if (others.length) issues.push(`already used by ${others.join(', ')}`);
      const cls = text.match(/class\s+M(\d{12,14})\b/);
      if (cls && cls[1] !== n) issues.push(`class name M${cls[1]} does not match the attribute`);
      if (issues.length) { problems++; console.log(`FAIL ${f}: ${n} - ${issues.join('; ')}`); }
      else console.log(`OK   ${f}: ${n}`);
    }
  }
  return problems;
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help) {
  console.log('Usage: node migration-number.mjs [--count N] [--root <dir>]... [--check <file.cs>...]');
  process.exit(0);
}
const roots = [findRepoRoot(process.cwd()), ...opts.roots.map((r) => path.resolve(r))];
const found = scan(roots);

if (opts.check.length) process.exit(check(opts.check, found) ? 1 : 0);
console.log(next(opts.count, new Set(found.keys())).join('\n'));
