// Parse BPMN XML (or a config-item JSON with WorkflowSchema) with bpmn-moddle + the Shesha moddle.
import BpmnModdle from 'bpmn-moddle';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
export const sheshaModdle = JSON.parse(readFileSync(join(here, '..', 'shesha-moddle.json'), 'utf8'));

export function readSchema(path) {
  const raw = readFileSync(path, 'utf8').replace(/^﻿/, '');
  if (path.toLowerCase().endsWith('.json')) {
    const j = JSON.parse(raw);
    const s = j.WorkflowSchema ?? j.workflowSchema ?? j.Schema;
    if (!s) throw new Error(`${path}: no WorkflowSchema property`);
    return s;
  }
  return raw;
}

export async function parse(xml) {
  const moddle = new BpmnModdle({ Shesha: sheshaModdle });
  const res = await moddle.fromXML(xml, 'bpmn:Definitions');
  return { moddle, definitions: res.rootElement, warnings: res.warnings || [], elementsById: res.elementsById || {} };
}

/** Flatten all flow elements of the process (incl. nested subprocesses). */
export function flatten(definitions) {
  const processes = definitions.rootElements.filter(e => e.$type === 'bpmn:Process');
  const all = [];
  const walk = (container, parent) => {
    for (const el of container.flowElements || []) {
      all.push({ el, parent });
      if (el.$type === 'bpmn:SubProcess') walk(el, el);
    }
  };
  processes.forEach(p => walk(p, null));
  return { processes, all };
}

export function ext(el, type) {
  return (el?.extensionElements?.values || []).filter(v => v.$type === type);
}
