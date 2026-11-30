#!/usr/bin/env node
// Read-only repository scan: what a Shesha project already has for workflows, so discovery starts from evidence
// instead of questions. Prints Markdown (or --json) with file paths; never modifies anything.
//
// Usage: node discover.mjs <repo-root> [--json out.json] [--module <name-fragment>]
//
// Finds: WorkflowDefinition / workflow instance classes (and Model types), service tasks (args, display names),
// code that completes user tasks / starts workflows / emits messages (with the enclosing class), static extension
// methods callable from BPMN expressions (this WorkflowInstance / this <Instance>), workflow event handlers,
// workflow app services and managers, config packages (.shaconfig: workflow definitions with versions and classes,
// forms, roles, notifications; forms whose scripts complete tasks), and test projects touching workflows.
// Then summarises the user-task completion pattern(s) in use: A (action endpoint → manager → CompleteUserTask),
// B (service task writes a process variable → JS gateway), C (form script calls Process/UserTaskComplete).
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
import { readZip } from './lib/zip.mjs';

const args = process.argv.slice(2);
const root = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--json' && args[args.indexOf(a) - 1] !== '--module');
const jsonOut = (() => { const i = args.indexOf('--json'); return i >= 0 ? args[i + 1] : undefined; })();
const modFilter = (() => { const i = args.indexOf('--module'); return i >= 0 ? args[i + 1].toLowerCase() : undefined; })();
if (!root) { console.error('usage: node discover.mjs <repo-root> [--json out.json] [--module <fragment>]'); process.exit(2); }

const SKIP = new Set(['node_modules', 'bin', 'obj', '.git', '.vs', 'packages', 'dist', 'wwwroot', '.next', 'TestResults', 'App_Data']); // App_Data holds runtime uploads, not source
const files = [];
(function walk(d, depth) {
  if (depth > 12) return;
  for (const n of readdirSync(d)) {
    if (SKIP.has(n)) continue;
    const p = join(d, n); let s; try { s = statSync(p); } catch { continue; }
    if (s.isDirectory()) walk(p, depth + 1); else if (/\.(cs|shaconfig)$/i.test(n)) files.push(p);
  }
})(root, 0);
const rel = p => relative(root, p).replace(/\\/g, '/');
const inModule = p => !modFilter || rel(p).toLowerCase().includes(modFilter);
const cs = files.filter(f => f.endsWith('.cs') && inModule(f)).map(f => ({ path: rel(f), text: readFileSync(f, 'utf8') }));
const isTestPath = p => /(^|\/)(test|tests)\/|\.Tests?(\.|\/)/i.test(p);

const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;
const enclosingClass = (text, idx) => { const m = [...text.slice(0, idx).matchAll(/\bclass\s+(\w+)/g)].pop(); return m?.[1]; };
const enclosingMethod = (text, idx) => { const m = [...text.slice(0, idx).matchAll(/\b(?:public|protected|private|internal)[^;{=]*?\s(\w+)\s*\([^;{]*\)\s*(?:where[^{]*)?\{/g)].pop(); return m?.[1]; };
const all = (re, fn) => { const out = []; for (const f of cs) for (const m of f.text.matchAll(re)) out.push(fn(f, m)); return out; };

const R = {};
R.definitions = all(/class\s+(\w+)\s*:\s*(?:[\w.]+\.)?WorkflowDefinition\b(?!\w)/g, (f, m) => ({ class: m[1], file: f.path, line: lineOf(f.text, m.index),
  discriminator: f.text.match(/\[DiscriminatorValue\("([^"]+)"\)\]/)?.[1], createsInstance: f.text.match(new RegExp(`CreateInstance\\(\\)[\\s\\S]{0,200}?new\\s+(\\w+)`))?.[1],
  // does CreateInstance() link the item? If not, the start code must (Start data { model: { id } } or prepareInstanceAsync)
  setsModel: (() => {
    const i = f.text.indexOf('CreateInstance()'); if (i < 0) return undefined;
    const rest = f.text.slice(i + 16); const next = rest.search(/\n\s*(public|protected|private|internal)\s/); // up to the next member
    return /\bModel\s*=/.test(next < 0 ? rest : rest.slice(0, next));
  })() }));
R.instances = all(/class\s+(\w+)(?:<[^>]+>)?\s*:\s*(?:[\w.]+\.)?(WorkflowInstanceWithTypedDefinition<\s*(\w+)\s*>|ApprovalWorkflow<[^>]+>|WorkflowInstance\b)/g, (f, m) => {
  const body = f.text.slice(m.index, m.index + 3000);
  return { class: m[1], base: m[2], definition: m[3], file: f.path, line: lineOf(f.text, m.index), model: body.match(/public\s+virtual\s+([\w.<>?]+)\s+Model\s*\{/)?.[1],
    methods: [...body.matchAll(/public\s+(?:virtual\s+|override\s+|async\s+)*[\w<>?,\s]+\s(\w+)\s*\(/g)].map(x => x[1]).filter(n => !['get', 'set'].includes(n)) };
});
R.serviceTasks = all(/class\s+(\w+)(?:<[^>]+>)?\s*:\s*(?:[\w.]+\.)?(Async)?ServiceTask<\s*([\w.]+)(?:\s*,\s*([\w.]+))?\s*>|class\s+(\w+)\s*:\s*(\w*ServiceTask\w*Base)<([^>{]+)>/g, (f, m) => {
  const head = f.text.slice(Math.max(0, m.index - 600), m.index);
  return { class: m[1] || m[5], workflow: m[3] || (m[7] || '').split(',')[0]?.trim(), args: m[4], base: m[2] ? 'AsyncServiceTask' : m[5] ? m[6] : 'ServiceTask',
    display: head.match(/\[Display\(Name\s*=\s*"([^"]+)"/g)?.pop()?.match(/"([^"]+)"/)?.[1], argsSlug: head.match(/\[ServiceTaskArguments\("([^"]+)"\)\]/)?.[1],
    usesIsResubmit: /IsResubmit/.test(f.text.slice(m.index, m.index + 4000).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), /* code, not comments */ file: f.path, line: lineOf(f.text, m.index), namespace: f.text.match(/namespace\s+([\w.]+)/)?.[1] };
}).filter(t => t.class && !/^(Async)?ServiceTask$/.test(t.class));
const callSites = re => all(re, (f, m) => ({ file: f.path, line: lineOf(f.text, m.index), class: enclosingClass(f.text, m.index), method: enclosingMethod(f.text, m.index), test: isTestPath(f.path) }))
  .filter(x => !/(ProcessDomainService|WorkflowHelper|IProcessDomainService)$/.test(x.class || ''));
R.completeUserTask = callSites(/\b(CompleteUserTaskAsync|ResumeUserTaskAsync)\s*\(/g);
R.startWorkflow = callSites(/\b(StartByNameAsync|StartByAccessorAsync|InitiateWorkflow\w*Async)\s*[<(]/g);
R.emitMessage = all(/EmitMessageAsync\s*\(([\s\S]{0,400}?)\)\s*;/g, (f, m) => ({ file: f.path, line: lineOf(f.text, m.index), class: enclosingClass(f.text, m.index),
  name: m[1].match(/MessageName\s*=\s*([^,}\n]+)/)?.[1]?.trim() || m[1].match(/"([^"]+)"/)?.[1] }));
R.cancelOrResubmit = callSites(/\b(CancelWorkflowAsync|ResubmitWorkflowAsync|ResubmitAsync|TerminateUserTaskAsync|SuspendWorkflowAsync)\s*\(/g);
const instanceNames = new Set(['WorkflowInstance', ...R.instances.map(i => i.class)]);
R.expressionHelpers = all(/public\s+static\s+([\w<>?,\s]+?)\s+(\w+)\s*\(\s*this\s+([\w.]+)\s+(\w+)([^)]*)\)/g, (f, m) => ({ method: m[2], returns: m[1].trim(), on: m[3].split('.').pop(), params: m[5].replace(/^\s*,\s*/, ''), file: f.path, line: lineOf(f.text, m.index) }))
  .filter(h => instanceNames.has(h.on));
R.eventHandlers = all(/class\s+(\w+)[^{]*?I(?:Async)?EventHandler<\s*([\w.]+(?:<[\w.]+>)?)\s*>/g, (f, m) => ({ class: m[1], event: m[2], file: f.path, line: lineOf(f.text, m.index) }))
  .filter(h => /Workflow|UserTask|Todo|ExecutionLog/i.test(h.event) || instanceNames.has(h.event.replace(/.*<|>/g, '')) || /Workflow/i.test(h.class));
R.appServices = all(/class\s+(\w*(?:Workflow|Process)\w*AppService\w*)\b[^{]*/g, (f, m) => ({ class: m[1], file: f.path, line: lineOf(f.text, m.index),
  actions: [...f.text.slice(m.index).matchAll(/public\s+(?:virtual\s+)?async\s+Task(?:<[^>]+>)?\s+(\w+)\s*\(/g)].map(x => x[1]).slice(0, 30) }));
R.managers = all(/class\s+(\w*Workflow\w*Manager\w*)\b/g, (f, m) => ({ class: m[1], file: f.path, line: lineOf(f.text, m.index) }));
// Process variables written from C#: Pvc["name"] = ..., UpdatePvcAction v => v["name"] = ..., plus string constants in *Variables classes
R.pvcVariables = [...new Set([
  ...all(/(?:Pvc|\bv)\s*\[\s*"(\w+)"\s*\]\s*=(?!=)/g, (f, m) => m[1]),
  ...all(/class\s+\w*Variables\w*\s*\{([\s\S]*?)\n\s*\}/g, (f, m) => [...m[1].matchAll(/const\s+string\s+\w+\s*=\s*"(\w+)"/g)].map(x => x[1])).flat(),
])];
R.tests = [...new Set(cs.filter(f => isTestPath(f.path) && /WorkflowSchema|WorkflowTestBase|bpmn|ServiceTask|Workflow\b/i.test(f.text)).map(f => f.path))];

// Config packages
R.packages = [];
for (const p of files.filter(f => f.endsWith('.shaconfig') && inModule(f))) {
  let entries; try { entries = readZip(p); } catch (e) { R.packages.push({ file: rel(p), error: e.message }); continue; }
  const pkg = { file: rel(p), workflowDefinitions: [], forms: 0, completingForms: [], roles: [], notifications: [] };
  for (const e of entries) {
    const entryName = e.name.replace(/\\/g, '/');   // some packages use backslash separators
    const [, kind, name] = entryName.match(/^[^/]+\/([^/]+)\/(.+)\.json$/) || [];
    if (!kind) continue;
    if (/workflow-definition/i.test(kind)) {
      try { const j = JSON.parse(e.read()); pkg.workflowDefinitions.push({ name: j.Name || name, versionNo: j.VersionNo, versionStatus: j.VersionStatus, className: j.ClassName || j.ItemSubType, module: j.ModuleName || entryName.split('/')[0],
        userTasks: (String(j.WorkflowSchema || '').match(/<bpmn:userTask\b/g) || []).length }); } catch { pkg.workflowDefinitions.push({ name, error: 'unreadable' }); }
    } else if (/^form/i.test(kind)) {
      pkg.forms++;
      const t = e.read();
      if (/UserTaskComplete|CompleteUserTask/.test(t)) pkg.completingForms.push(name);
    } else if (/role/i.test(kind)) pkg.roles.push(name);
    else if (/notification/i.test(kind)) pkg.notifications.push(name);
  }
  R.packages.push(pkg);
}

// Completion patterns in use
const nonTest = a => a.filter(x => !x.test);
const patterns = [];
if (nonTest(R.completeUserTask).length) patterns.push(`A (action → manager → CompleteUserTask): ${[...new Set(nonTest(R.completeUserTask).map(x => x.class))].join(', ')}`);
const pvcWriters = R.serviceTasks.filter(t => { const f = cs.find(c => c.path === t.file); return f && /context\.Pvc\[[^\]]+\]\s*=/.test(f.text); });
if (pvcWriters.length) patterns.push(`B (service task writes a process variable → gateway): ${pvcWriters.map(t => t.class).join(', ')}`);
const formCompleters = R.packages.flatMap(p => p.completingForms);
if (formCompleters.length) patterns.push(`C (form script completes the task): ${[...new Set(formCompleters)].join(', ')}`);
R.completionPatterns = patterns;

if (jsonOut) writeFileSync(jsonOut, JSON.stringify(R, null, 1));
const L = [`# Workflow discovery: ${basename(root)}${modFilter ? ` (module filter "${modFilter}")` : ''}`, ''];
const sec = (title, rows, fmt) => { L.push(`## ${title} (${rows.length})`); if (!rows.length) L.push('none found'); else rows.forEach(r => L.push(`- ${fmt(r)}`)); L.push(''); };
sec('Workflow definition classes', R.definitions, d => `\`${d.class}\`${d.discriminator ? ` [${d.discriminator}]` : ''}${d.createsInstance ? ` → creates \`${d.createsInstance}\`` : ''}${d.setsModel === false ? ' — CreateInstance() does not set Model: the start code must link the item (Start data { model: { id } } or prepareInstanceAsync)' : ''} (${d.file}:${d.line})`);
sec('Workflow instance classes', R.instances, i => `\`${i.class}\` : ${i.base}${i.model ? `, Model \`${i.model}\`` : ''}${i.methods.length ? `, methods ${i.methods.join(', ')}` : ''} (${i.file}:${i.line})`);
sec('Service tasks', R.serviceTasks, t => `\`${t.namespace}.${t.class}\` <${t.workflow}${t.args ? `, ${t.args}` : ''}>${t.display ? ` "${t.display}"` : ''}${t.argsSlug ? ` args-slug ${t.argsSlug}` : ''}${t.usesIsResubmit ? ' (handles IsResubmit)' : ''} (${t.file}:${t.line})`);
sec('Code completing user tasks', R.completeUserTask, x => `${x.class}.${x.method ?? '?'}${x.test ? ' [test]' : ''} (${x.file}:${x.line})`);
sec('Code starting workflows', R.startWorkflow, x => `${x.class}.${x.method ?? '?'}${x.test ? ' [test]' : ''} (${x.file}:${x.line})`);
sec('Message emitters', R.emitMessage, x => `${x.class}: ${x.name ?? '?'} (${x.file}:${x.line})`);
sec('Cancel / resubmit / terminate / suspend calls', R.cancelOrResubmit, x => `${x.class}.${x.method ?? '?'} (${x.file}:${x.line})`);
sec('Helpers callable from BPMN expressions (extension methods on workflow instances)', R.expressionHelpers, h => `\`workflow.${h.method}(${h.params.trim()})\` → ${h.returns} on ${h.on} (${h.file}:${h.line})`);
sec('Workflow event handlers', R.eventHandlers, h => `\`${h.class}\` handles ${h.event} (${h.file}:${h.line})`);
sec('Workflow app services', R.appServices, a => `\`${a.class}\`: ${a.actions.join(', ') || '—'} (${a.file}:${a.line})`);
sec('Workflow managers', R.managers, m => `\`${m.class}\` (${m.file}:${m.line})`);
sec('Config packages', R.packages, p => p.error ? `${p.file}: ${p.error}` : `${p.file}: ${p.workflowDefinitions.map(w => `definition ${w.module}/${w.name} v${w.versionNo} status ${w.versionStatus} class ${w.className} (${w.userTasks} user tasks)`).join('; ') || 'no definitions'}; ${p.forms} forms${p.completingForms.length ? ` (${p.completingForms.length} complete tasks from script)` : ''}; roles: ${p.roles.join(', ') || 'none'}; notifications: ${p.notifications.length}`);
sec('Tests touching workflows', R.tests, t => t);
L.push('## User-task completion pattern(s) in use', patterns.length ? patterns.map(p => `- ${p}`).join('\n') : '- none detected (no precedent: follow backend-engineering.md defaults)');
console.log(L.join('\n'));
