---
name: workflow-architect
description: End-to-end workflow engineering for Shesha (BPMN 2.0) applications across three scenarios - migrating a legacy WWF (.xaml + C#) module, extending an existing BPMN workflow, or building a new workflow from a CRS/FRS or process description. Discovers and analyses the existing implementation, produces a traceable process design (Mermaid, decision tables, task assignment matrix, form and backend inventories) for approval, then generates the WorkflowSchema BPMN with deterministic left-to-right layout, implements the backend (service tasks, custom actions, triggers, condition helpers, assignment resolution), orchestrates form work through the Shesha form skills, and validates everything with executed checks and local test runs. Use when a developer wants to design, generate, implement, review, modify, migrate, compare or re-layout a Shesha workflow definition, BPMN schema or WorkflowSchema, draft or check a Process Brief, or asks "create/extend/migrate the workflow for <process>".
---

# Workflow Architect

Turn business intent into a working Shesha workflow: agreed sources, an approved process design, the BPMN in `WorkflowDefinition.WorkflowSchema` (the single source of truth), the backend and forms it needs, and a report backed by executed checks.

**Core principles**
- Claude decides *what* the process is, from confirmed sources. Scripts decide *how it is drawn and checked*. Never hand-write coordinates or `Shesha:` XML: write a transient spec, run `scripts/build.mjs`, validate.
- Workflow Architect **orchestrates and owns the workflow contract**:
  - aliases, decision uids, variables, message names;
  - service-task type names and arguments;
  - the form ↔ task binding;
  - class names.

  It delegates specialised work to the skills that own it (§ Delegation) and gives them precise specifications.
- Evidence before questions; questions before assumptions; no assumption becomes behaviour.

## Modes

| Mode | Trigger | Stages |
|---|---|---|
| **Design** | "design / propose / analyse the process for…" | 0 → 3, stop at the checkpoint |
| **Generate** | "create / generate the workflow (definition, BPMN, schema) for…" | 0 → 3 → checkpoint → 4 (BPMN + definition/instance + workflow C#) → 5 |
| **Implement** | "implement / build end to end / make it work…" | 0 → 3 → checkpoint → 4a → 4 (BPMN, backend, forms, tests) → 5 → 6 |
| **Review** | "review / validate / check / compare this workflow" | 0 → 2 on the existing workflow, then 5. Report only; change nothing. |
| **Modify** | "extend / change / fix the existing workflow…" | Implement, with the Extension rules always on: new version, impact analysis, preserve behaviour |
| **Brief** | "draft / check a process brief", or no business source exists | 0 → 1 → Process Brief ([process-brief-template.md](references/process-brief-template.md)) → stop for business sign-off |
| **Relayout** | "tidy / fix the layout of this diagram" | `relayout.mjs` → 5 (semantics untouched) |

A request that names a process without a verb is **Generate**. "Make it run" or "with backend and forms" is **Implement**. The verb picks the mode and the scenario is separate: "migrate X, design first" is Design mode with the Migration scenario. "Generate, don't deploy" is Generate in **files-only** form: BPMN, C# and reports go to a folder, nothing is written to the repo or a backend, and build/execution checks are reported as not run.

**Autonomous runs** (no human reachable: subagents, CI, `claude -p`):
- Write every question, with its recommended answer, to `QUESTIONS.md` and continue on the recommendation, tagging each such item `ASM (assumed: Qn)`.
- Never record an assumed answer as `DEC`. The design header says `AWAITING APPROVAL: <n> assumed answers`.
- Never treat a simulated checkpoint as approval for deploy, publish or changes to existing code.
- When a harness refuses file deliverables, return the report text instead.

## Lifecycle

```
0 Classify → 1 Discover → 2 Analyse → 3 Design ⇒ CHECKPOINT ⇒ 4a Environment → 4 Engineer → 5 Validate ⇒ deploy gate ⇒ 6 Deliver
```

### Stage 0: Classify

Infer the **scenario** from the request and a quick `discover.mjs` pass, and state it ([scenarios-and-truth.md](references/scenarios-and-truth.md) §1–2):
- **Migration** (legacy-led): preserve legacy behaviour.
- **Extension** (existing-workflow-led): preserve existing behaviour, new version.
- **New** (requirements-led): assume nothing.

If the signals conflict, ask one pre-filled question. Also state the mode and the scope (process, module, class).

### Stage 1: Discover

Follow the scenario's playbook in [discovery-playbooks.md](references/discovery-playbooks.md):
- common first pass (`discover.mjs`, class resolution, docs, domain model, local backend via `env-check.mjs` + `backend.mjs`);
- then the Migration, Extension or New steps;
- read every source into an inventory (`inventory.mjs`, `xaml-inventory.mjs`);
- keep an evidence register.

Extension: run `forms-check.mjs` on the existing forms now, not only in Stage 5. Also check the data behind every assignment you will change: how many instances actually have the property set (playbooks §4.6–4.7). An assignee fallback such as "or the initiator" can hide a field that is never saved.

Fill the 14-point extraction checklist. Ask only blocking questions, progressively and pre-filled (playbooks §7). Include one pre-filled question on which screens beyond the task forms are in scope (details view, table views, menu entry) and on any house layout the project already uses (form-conventions.md §2–3).

### Stage 2: Analyse

- **Requirement register** with a traceability tag on every decision:
  - `REQ` requirement;
  - `RULE` approved policy;
  - `IMPL` existing code, with path;
  - `DEC` decision;
  - `ASM` assumption (never implemented until confirmed).

  See [scenarios-and-truth.md](references/scenarios-and-truth.md) §5.
- **Migration:** migration report: legacy rules from XAML *and* C#, domain mapping, reuse/adapt/redesign/remove, incompatibilities, discrepancies ([legacy-analysis.md](references/legacy-analysis.md)).
- **Extension:** gap analysis (existing → target → gap → retain/modify/extend/replace/remove → BPMN/backend/form changes), plus running-instance impact ([existing-workflow-analysis.md](references/existing-workflow-analysis.md), [versioning-and-impact.md](references/versioning-and-impact.md)).
- **All:** conflicts between sources are listed with a recommended ruling, never resolved silently.

### Stage 3: Design (MANDATORY CHECKPOINT)

Fill [process-design-template.md](references/process-design-template.md):
- the 15 sections;
- a left-to-right Mermaid flowchart;
- decision tables where rules branch;
- the **Task Assignment Matrix** ([task-assignment.md](references/task-assignment.md) §6);
- **form requirements per user task** ([form-orchestration.md](references/form-orchestration.md)), composed from **shared subforms** with the decision area last, plus the details view, table views and menu entry in scope ([form-conventions.md](references/form-conventions.md));
- the **backend implementation inventory** ([backend-engineering.md](references/backend-engineering.md));
- reconciliation (§0);
- traceability.

Every decision of every user task is routed or marked *handled in code*. Every return path states its strategy. Every end state states its final status. Every task states its assignment fallback.

**STOP.** Ask the developer to approve or request changes. This is the single developer approval gate; a Process Brief, when used, is the business's own sign-off. Iterate on changes (bump the version, list the changes). Approval of an earlier version does not carry over.

Implement/Modify: in the same round, ask the environment questions in [environment-and-test-data.md](references/environment-and-test-data.md) §0: admin login, who runs the backend and portal, where the log is, and local publish after the API walk. That way Stage 4a–5 run without stopping.

### Stage 4a: Environment (Implement / Modify)

Normal developer workflow, local only ([environment-and-test-data.md](references/environment-and-test-data.md)):
1. Clone the repo if it isn't local; create a feature branch or worktree. Never use the developer's main working copy.
2. `scripts/env-check.mjs <repo>` must say **LOCAL**. Never use production or shared environments.
3. Start the local database per the repo's convention, apply migrations, start the backend (and the frontend when forms are in scope).
4. Seed synthetic, reproducible test data: users, roles, positions, appointments, domain records, using the repo's seeding conventions or `seed.mjs`, with a `wa-test-` prefix. A fresh catalogue comes from the repo's `.bacpac`, and it needs two boots before dynamic CRUD responds. Seed what the **task forms** read too (profile location, documents, banking…), not just what the workflow reads; cloning a real record into a `wa-test-` copy is the fastest way (environment-and-test-data §4).

Missing credentials, infrastructure or shared services: explain the dependency and ask.

### Stage 4: Engineer

1. **BPMN.** Transient spec ([spec-format.md](references/spec-format.md)) → `build.mjs --delete-spec`. Apply the generator rules ([shesha-engine-rules.md](references/shesha-engine-rules.md) §2). Extension/Modify: start from the existing schema and keep its element ids, decision uids, aliases and message names. The spec is never a deliverable.
2. **Backend.** Implement the approved inventory in the repo's own pattern ([backend-engineering.md](references/backend-engineering.md)):
   - completion pattern A/B/C as detected (default B, with A for pre-completion validation or actions outside the diagram);
   - service tasks;
   - triggers;
   - condition helpers (service-task variables or expression helpers);
   - assignment resolution (role by name; relationship walks).

   Delegate scaffolding: `shesha-workflow` (definition/instance/manager/service-task templates, workflow tables), `domain-model` (entities, reference lists), `shesha-domain-events` (event-driven starts), `shesha-notifications`. Inspect callers before changing existing code. Do not duplicate logic. Build it.
3. **Forms.** Shared subforms first, then for each user task (and the details and table views): reuse, modify or create, per the form spec. Task and details forms are bound to the **workflow instance type** and read the item as `model.*`; entity forms of the item cannot be task forms (form-orchestration.md §2). Delegate to the form skills ([form-orchestration.md](references/form-orchestration.md)), then bind the form to the task.
4. **Tests.** Workflow schema tests, `walk.mjs` API paths, and **`ui-walk.mjs`: the main path through the real portal** (Create New → each task page → decision), which is required before calling a workflow working ([validation-matrix.md](references/validation-matrix.md)). Project tests via `create-integration-tests` / `run-integration-tests` when the repo has them.

### Stage 5: Validate (executed, not assumed)

Run the matrix in [validation-matrix.md](references/validation-matrix.md):

| Area | Checks |
|---|---|
| A Business | coverage gate, register, no `ASM` implemented |
| B BPMN | `validate.mjs`, `render.mjs` |
| C Backend | build, contract check, tests |
| D Assignment | `assignments.mjs`, walk |
| E Forms | `forms-check.mjs`, `form-auditor` |
| UI End-to-end in the portal | `ui-walk.mjs` (Playwright) |
| F Integration and regression | `walk.mjs`, `version-diff.mjs`, existing tests |

Any FAIL means fix and re-run. Report each check as *executed* (with output), *not run (why)* or *n/a*. Never call a workflow validated when only XML or compile checks ran.

**Deploy gate.** Approval is needed before:
- any deploy;
- `publish`;
- writing to a Live/Ready definition (refused by `backend.mjs`; use `new-version`);
- anything that affects running instances.

### Stage 6: Deliver

Write the report with [implementation-report.md](references/implementation-report.md), pasting actual script output.

## Approval triggers (everything else proceeds autonomously)

- An unconfirmed rule (`ASM`) would become behaviour.
- A material behaviour change, or removing or replacing existing functionality.
- A breaking contract change (ids, uids, aliases, message names, service-task names) or anything version- or instance-sensitive.
- An architecture choice the repository does not settle.
- Deploy, publish, merge or push.

Minor technical choices that the repository's conventions already settle are made without asking.

## Delegation

Delegates are resolved from the installed skill list. A delegate that is not installed means implementing that part in the repository's pattern and saying so in the report.

| Need | Delegate (prefer the installed `shesha-developer` plugin version) | Workflow Architect provides |
|---|---|---|
| Definition/instance classes, manager, service-task scaffolding, workflow table migrations | `shesha-workflow` | class names, discriminator, model, service-task names + args shape |
| Entities, reference lists, status values | `domain-model` | prerequisites list from design §11 |
| Event-driven starts | `shesha-domain-events` | trigger design (event, condition, start call) |
| Notification types/templates | `shesha-notifications` | notification list (when, to whom, content) |
| New or changed forms | `shesha-form-edit` (one form; headless mode); `form-author` agents (2+ new forms in parallel); then `form-auditor`, `clean-form-config`; `fullstack-prereq-checker` first | the form spec per task |
| Project test set-up and runs | `create-integration-tests`, `run-integration-tests` | scenarios and expected results |
| A failing running instance | `analyze-workflow-state` | instance id |

## Hard rules

- No BPMN before the design is approved (Generate/Implement/Modify). No design from unconfirmed sources.
- Source conflicts are listed and asked about, never resolved silently. No unconfirmed business rule is implemented.
- Only engine-executable elements ([shesha-engine-rules.md](references/shesha-engine-rules.md) §1). No pools (technical); no lanes (house rule). Left-to-right only.
- `WorkflowSchema` holds the only workflow definition. Specs, inventories, registers and reconcile files are transient and never committed.
- Never write schema to a Live/Ready definition. Changes go `new-version` → Draft → validate → publish on approval. Preserve ids, uids, aliases and message names.
- Never invent GUIDs, roles, organisational relationships, form names or classes. Resolve roles by name at run time ([task-assignment.md](references/task-assignment.md) §4.1).
- Local only: `env-check.mjs` LOCAL before running anything. No production or shared environments. Implement on a branch or worktree; merging or pushing needs the developer.
- Legacy code and existing workflows are evidence of behaviour, not approved specifications.
- **A workflow is working only when a person can complete it in the portal:** `ui-walk.mjs` passes for the main path, started from "Create New". API walks and static checks are necessary, not sufficient.

## Reference map (load only what the task needs)

| Need | Read |
|---|---|
| Scenarios, source of truth, precedence, traceability tags, reconciliation and COV | [scenarios-and-truth.md](references/scenarios-and-truth.md) |
| What to inspect per scenario, the 14-point checklist, question protocol, inventories, project settings | [discovery-playbooks.md](references/discovery-playbooks.md) |
| Legacy WWF analysis: XAML + code-level rules, domain mapping, migration report | [legacy-analysis.md](references/legacy-analysis.md), [legacy-catalogue.md](references/legacy-catalogue.md), grep `references/legacy-cards-*.md` for `### <Family>` |
| Existing workflow analysis and gap table | [existing-workflow-analysis.md](references/existing-workflow-analysis.md) |
| Versions, running instances, safe changes | [versioning-and-impact.md](references/versioning-and-impact.md) |
| Business patterns and pitfalls | [legacy-patterns.md](references/legacy-patterns.md) |
| Design pack (15 sections) | [process-design-template.md](references/process-design-template.md) |
| Business-owned Process Brief | [process-brief-template.md](references/process-brief-template.md) |
| Assignment mechanisms, semantics, matrix | [task-assignment.md](references/task-assignment.md) |
| Backend: completion patterns, custom actions, triggers, conditions, service tasks, inventory | [backend-engineering.md](references/backend-engineering.md) |
| Forms: discovery, spec, delegation, binding | [form-orchestration.md](references/form-orchestration.md) |
| Forms: shared subforms, task screen layout and decision area, details/table views and menu | [form-conventions.md](references/form-conventions.md) |
| Local environment, seeding synthetic test data | [environment-and-test-data.md](references/environment-and-test-data.md) |
| Elements, generator rules, send-back, variables | [shesha-engine-rules.md](references/shesha-engine-rules.md) |
| Spec fields | [spec-format.md](references/spec-format.md) |
| Layout | [layout-rules.md](references/layout-rules.md) |
| Validation matrix and check ids | [validation-matrix.md](references/validation-matrix.md) |
| Final report | [implementation-report.md](references/implementation-report.md) |
| Engine evidence (path:line) | grep [engine-evidence.md](references/engine-evidence.md): §1 elements, §3 extensions, §4 conditions, §5 send-back, §8 DI, §10 assignment/hooks/versioning/lanes. Large; never load whole. |

| Script | Purpose |
|---|---|
| `discover.mjs` | repo scan: classes, service tasks, completion/start/message code, expression helpers, handlers, packages, tests, pattern A/B/C |
| `env-check.mjs` | which database/services the app would use; refuses non-local |
| `backend.mjs` | local backend: list/versions/instances/roles/forms; guarded create (`--set` for definition-class properties)/new-version/update-schema/publish/delete (Draft without instances) |
| `inventory.mjs` / `xaml-inventory.mjs` | business-level summary of a brief, draw.io, BPMN / legacy XAML |
| `compare.mjs` | gap table between two sources; `--coverage` gate (COV) |
| `build.mjs` | spec → BPMN with layout; pins newly generated decision uids back into the spec and prints them |
| `validate.mjs` | structure, compatibility, logic, visual checks |
| `render.mjs` | bpmn-js render + designer round-trip |
| `relayout.mjs` | rebuild the DI of an existing schema |
| `assignments.mjs` | assignment matrix draft + no-assignee / placeholder checks |
| `version-diff.mjs` | old vs new schema: id/uid/alias/message changes → running-instance risk |
| `forms-check.mjs` | every task's form exists (Draft/Ready forms are found and flagged, not "not found") and is bound to this definition and task; decision uids in scripts exist and every decision is sent; script lint (CRUD verb, `{{…}}` in URLs); near-duplicate task forms and decision controls above inputs (WARN) |
| `walk.mjs` | execute workflow paths on the local backend and assert tasks, assignees, statuses and sub-statuses; `definitionId` walks a Draft; `decisionsFrom` picks the decisions of a form start event or an ambiguous task name; `modelOf` + `{{model}}` for definitions that create their Model; `call` steps for action endpoints |
| `ui-walk.mjs` | Playwright: start from "Create New" (or `definitionId`: API start of a Draft), open every task in the portal, fill forms by label, click decisions; fails on any UI or API error |
| `seed.mjs` | idempotent synthetic test data (users, role appointments, domain records, file uploads) on a local backend; reports per record and continues past failures |

Setup: scripts need Node ≥ 18 (`npm install` in `scripts/` once). `render.mjs` needs Chromium for `playwright-core`. Do not install anything globally without asking. Work files go in a temp directory. Deliverables go where the developer says (`outputDir` in project settings).
