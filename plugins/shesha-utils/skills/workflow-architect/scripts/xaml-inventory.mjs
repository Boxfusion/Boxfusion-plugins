#!/usr/bin/env node
// Legacy WWF .xaml → business-level inventory (steps, outcomes, ends) plus the rules it can see
// (decision conditions, human-task settings, C# helper calls). Usage: node xaml-inventory.mjs <file.xaml> [--json out.inventory.json] [--rules]
import { writeFileSync } from 'node:fs';
import { fromXaml } from './lib/xaml.mjs';
import { toMarkdown } from './lib/inventory.mjs';
const a = process.argv.slice(2);
const file = a.find(x => !x.startsWith('--') && a[a.indexOf(x) - 1] !== '--json');
if (!file) { console.error('usage: node xaml-inventory.mjs <file.xaml> [--json out.inventory.json] [--rules]'); process.exit(2); }
const inv = fromXaml(file);
const j = a.indexOf('--json'); if (j >= 0) writeFileSync(a[j + 1], JSON.stringify(inv, null, 1));
console.log(toMarkdown(inv));
if (a.includes('--rules')) { console.log('\n**Rules visible in the XAML:**'); for (const r of inv.rules) console.log(`- [${r.kind}] ${r.where}: \`${String(r.expr).replace(/\s+/g, ' ').slice(0, 220)}\``); }
