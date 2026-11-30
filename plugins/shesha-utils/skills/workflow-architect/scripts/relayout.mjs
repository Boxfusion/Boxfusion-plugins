#!/usr/bin/env node
// Recompute ONLY the diagram (BPMN DI) of an existing workflow schema. Process semantics are kept byte-for-byte:
// the <bpmn:process> part of the XML is not touched; only <bpmndi:BPMNDiagram> is replaced.
// Usage: node relayout.mjs <in.bpmn | config-item.json> --out <out.bpmn> [--roles roles.json] [--print-roles]
//   roles.json: { "<flowId>": "main|alt|exception|loop", ... } overrides the inferred branch roles.
import { readFileSync, writeFileSync } from 'node:fs';
import { readSchema, parse, flatten } from './lib/model.mjs';
import { layoutProcess } from './lib/layout.mjs';
import { diXml } from './lib/xml.mjs';

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--') && !a.endsWith('roles.json'));
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const out = opt('--out');
if (!file || (!out && !args.includes('--print-roles'))) { console.error('usage: node relayout.mjs <in.bpmn|config.json> --out <out.bpmn> [--roles roles.json] [--print-roles]'); process.exit(2); }
const overrides = opt('--roles') ? JSON.parse(readFileSync(opt('--roles'), 'utf8')) : {};

const xml = readSchema(file);
const { definitions } = await parse(xml);
const { all } = flatten(definitions);
const T = e => e.$type.replace('bpmn:', '');
const lc = s => s.charAt(0).toLowerCase() + s.slice(1);

const POS = /approv|submit|yes|enabled|exist|recommend|support|concur|complete|authori|accept|signatory first|proceed|valid|continue/i;
const NEG = /declin|reject|cancel|withdraw|not |no |fail|invalid|disabled|exception|error|send ?back|refer ?back|return/i;
const decisionLabel = new Map();
for (const { el } of all) for (const v of el.extensionElements?.values || []) for (const d of v.userDecisions?.decision || []) decisionLabel.set(d.uid, d.label || d.alias || '');

function roleOf(f, siblings) {
  if (overrides[f.id]) return overrides[f.id];
  const c = (f.extensionElements?.values || []).find(v => v.$type === 'Shesha:SequenceFlowSettings');
  const uids = [...String(c?.transitionCondition || '').matchAll(/"lastUserDecision"\},"([^"]+)"/g)].map(m => decisionLabel.get(m[1]) || '');
  const text = [f.name || '', ...uids, c?.transitionConditionJsExpression || ''].join(' ');
  if (/send ?back|refer ?back|return|resubmit/i.test(text)) return 'loop';
  if (NEG.test(text) && !POS.test(f.name || '')) return 'exception';
  if (siblings.length > 1 && f.sourceRef.default === f && !POS.test(text)) return 'exception';
  return 'main';
}

function scopeOf(container) {
  const els = all.filter(a => (a.parent || null) === container).map(a => a.el);
  const nodes = els.filter(e => T(e) !== 'SequenceFlow').map(e => {
    const n = { id: e.id, bpmnId: e.id, type: lc(T(e)), name: e.name };
    if (T(e) === 'BoundaryEvent') n.attachedTo = e.attachedToRef.id;
    if (T(e) === 'SubProcess') Object.assign(n, scopeOf(e));
    return n;
  });
  const flowEls = els.filter(e => T(e) === 'SequenceFlow');
  const flows = flowEls.map(f => {
    const sib = flowEls.filter(x => x.sourceRef === f.sourceRef);
    // main flows first, then by the main-ness of their label, keeping XML order otherwise
    return { from: f.sourceRef.id, to: f.targetRef.id, bpmnId: f.id, label: f.name, role: sib.length > 1 || /Boundary/.test(T(f.sourceRef)) ? roleOf(f, sib) : 'main' };
  });
  // guarantee one main continuation per split: if every outflow of a gateway is non-main, promote the first non-loop one
  for (const n of nodes) {
    const o = flows.filter(f => f.from === n.id);
    if (o.length > 1 && !o.some(f => f.role === 'main')) { const p = o.find(f => f.role !== 'loop') || o[0]; if (!overrides[p.bpmnId]) p.role = 'main'; }
  }
  return { nodes, flows };
}

const process0 = definitions.rootElements.find(r => r.$type === 'bpmn:Process');
const scope = scopeOf(null);
if (args.includes('--print-roles')) {
  const roles = {}; const walk = s => { for (const f of s.flows) roles[f.bpmnId] = `${f.role}  # ${f.from} -> ${f.to} ${f.label || ''}`; s.nodes.forEach(n => n.nodes && walk(n)); };
  walk(scope); console.log(JSON.stringify(roles, null, 2));
  if (!out) process.exit(0);
}
const layout = layoutProcess(scope);
const diagram = `<bpmndi:BPMNDiagram id="BPMNDiagram_1">\n    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="${process0.id}">\n${diXml(layout, 3)}    </bpmndi:BPMNPlane>\n  </bpmndi:BPMNDiagram>`;
const re = /<bpmndi:BPMNDiagram[\s\S]*<\/bpmndi:BPMNDiagram>/;
let result = re.test(xml) ? xml.replace(re, diagram) : xml.replace('</bpmn:definitions>', `  ${diagram}\n</bpmn:definitions>`);
// ensure DI namespaces exist
for (const [p, uri] of [['bpmndi', 'http://www.omg.org/spec/BPMN/20100524/DI'], ['dc', 'http://www.omg.org/spec/DD/20100524/DC'], ['di', 'http://www.omg.org/spec/DD/20100524/DI']])
  if (!new RegExp(`xmlns:${p}=`).test(result)) result = result.replace('<bpmn:definitions', `<bpmn:definitions xmlns:${p}="${uri}"`);
writeFileSync(out, result, 'utf8');
const before = xml.replace(re, ''), after = result.replace(/<bpmndi:BPMNDiagram[\s\S]*<\/bpmndi:BPMNDiagram>/, '');
console.log(`Relayout written to ${out}. Semantics unchanged: ${before.replace(/xmlns:(bpmndi|dc|di)="[^"]*"\s?/g, '') === after.replace(/xmlns:(bpmndi|dc|di)="[^"]*"\s?/g, '') ? 'yes' : 'NO — inspect diff'}`);
