#!/usr/bin/env node
// Build Shesha BPMN XML (semantics + DI) from a TRANSIENT process spec.
// Usage: node build.mjs <spec.json> --out <workflow.bpmn> [--delete-spec]
// The spec is scratch input only: keep it in a temp dir; --delete-spec removes it after a successful build.
// The produced BPMN is what goes into WorkflowDefinition.WorkflowSchema.
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { normalise } from './lib/spec.mjs';
import { layoutProcess } from './lib/layout.mjs';
import { toXml } from './lib/xml.mjs';

const args = process.argv.slice(2);
const specPath = args.find(a => !a.startsWith('--'));
const outIdx = args.indexOf('--out');
const out = outIdx >= 0 ? args[outIdx + 1] : null;
if (!specPath || !out) { console.error('usage: node build.mjs <spec.json> --out <workflow.bpmn> [--delete-spec]'); process.exit(2); }

const spec = JSON.parse(readFileSync(specPath, 'utf8'));
const model = normalise(spec);
model.defaults = spec.defaults || {};
if (model.errors.length) {
  console.error(`Spec errors (${model.errors.length}):`);
  for (const e of model.errors) console.error(`  - ${e}`);
  process.exit(1);
}
const layout = layoutProcess(model);
writeFileSync(out, toXml(model, layout), 'utf8');
const count = (t) => JSON.stringify(spec).split(`"type":"${t}"`).length - 1;
console.log(`Built ${out}: ${layout.shapes.length} shapes, ${layout.edges.length} edges (userTask ${count('userTask')}, serviceTask ${count('serviceTask')}, gateways ${count('exclusiveGateway') + count('parallelGateway') + count('inclusiveGateway')})`);
const codeHandled = [...new Set(model.nodes.flatMap(n => (n.decisions || []).filter(d => d.handledIn === 'code').map(d => d.alias)))];
if (codeHandled.length) console.log(`Decisions handled in C# (pass to validate.mjs): --code-handled ${codeHandled.join(',')}`);
if (model.generatedUids?.length) {
  // New decision uids are part of the contract (forms hard-code them, open tasks and conditions reference them).
  // Pin them in the spec so a rebuild reproduces them, and print them for the form work.
  console.log(`New decision uids (${model.generatedUids.length}):\n  ${model.generatedUids.join('\n  ')}`);
  if (!args.includes('--delete-spec')) { writeFileSync(specPath, JSON.stringify(spec, null, 1), 'utf8'); console.log(`Pinned them in ${specPath}: rebuilding keeps them.`); }
}
if (args.includes('--delete-spec')) rmSync(specPath);
