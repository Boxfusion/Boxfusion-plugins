#!/usr/bin/env node
// Business-level summary of a process source: BPMN (.bpmn / exported config-item .json), draw.io (.drawio),
// or a Process Brief (.md, references/process-brief-template.md).
// Usage: node inventory.mjs <file> [--json out.inventory.json]
// Prints Markdown; --json also writes the inventory (transient: keep it in the temp dir, never in the project).
import { writeFileSync } from 'node:fs';
import { load, toMarkdown } from './lib/inventory.mjs';

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--'));
const i = args.indexOf('--json');
if (!file) { console.error('usage: node inventory.mjs <file.bpmn|.json|.drawio|.md> [--json out.inventory.json]'); process.exit(2); }
const inv = await load(file);
if (i >= 0) writeFileSync(args[i + 1], JSON.stringify(inv, null, 1));
console.log(toMarkdown(inv));
