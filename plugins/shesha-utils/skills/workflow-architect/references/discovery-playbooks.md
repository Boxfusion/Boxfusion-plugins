# Discovery playbooks (Stage 1)

Investigate before asking. The developer should not have to describe what the repository, the backend or the legacy code already shows.

## Contents
1. Inputs accepted
2. Common first pass (every scenario)
3. Playbook: Migration
4. Playbook: Extension
5. Playbook: New
6. The extraction checklist (14 points)
7. Question protocol
8. Reading each source into an inventory
9. Project settings

## 1. Inputs accepted

Any of these, none mandatory:
- repository location;
- domain model or entities;
- process description;
- CRS/FRS or other requirements (Word/PDF/wiki/pasted);
- legacy module location;
- existing BPMN or definition name;
- requested changes;
- diagrams (draw.io, images);
- workshop notes.

A CRS is supported, never required.

## 2. Common first pass

Run these before forming any question:
1. `node scripts/discover.mjs <backend-root> [--module <fragment>] --json <tmp>/discover.json`. It finds definition and instance classes, service tasks, code that completes, starts or cancels tasks, message emitters, expression helpers, event handlers, app services and managers, config packages (definitions with versions, forms, roles, notifications) and tests. It also reports the completion pattern in use (A/B/C).
2. Resolve the WorkflowDefinition class:
   - exactly one, or one in the requested module, or the one an existing definition names → use it;
   - several → ask;
   - none → a new one is needed (delegate the scaffolding to `shesha-workflow`).
3. Project documentation: `docs/`, wiki (if a connector is available), CRS files, process briefs (`briefLocation` in project settings).
4. Domain model: the entity behind `Model`, its relationships (people, units, positions), and its status reference lists.
5. Local backend (Implement/Modify, or when the developer allows reading): `scripts/env-check.mjs <repo>` must say LOCAL, then:
   - `scripts/backend.mjs list --class <FullClassName>`;
   - `versions`;
   - `instances`;
   - `roles`;
   - `forms --module <M>`.

Record every source in the **evidence register** (transient):

| Source | Kind | Location | Authority (primary / supporting / evidence) | Confirmed by developer? |
|---|---|---|---|---|

## 3. Playbook: Migration

1. Find the family in [legacy-catalogue.md](legacy-catalogue.md) and its card (`legacy-cards-*.md`). Read the XAML: activities, transitions, decisions, conditions, actors, loops, exceptions, send-back.
2. **Read the C# around it.** This is where most rules live; see [legacy-analysis.md](legacy-analysis.md) for the search recipe:
   - helpers called from XAML expressions;
   - the response contract;
   - controller action handlers (`GetResponse`-style routing);
   - assignee helpers and resolvers;
   - SLA calculations;
   - workflow event handlers;
   - action-availability models;
   - G1 remnants.
3. Map the legacy domain to the new domain: entity by entity and status by status, reporting missing equivalents.
4. Identify framework incompatibilities: bookmarks, `ParallelForEach`, `Flowchart` loops, response-driven routing, DB-stored activity configuration.
5. Run the existing-assets check (§2) in the target project: something may already be partly built.
6. Produce the migration report (legacy-analysis.md §5) before the design.

## 4. Playbook: Extension

1. The definition:
   - all versions, which one is Live, instances per version (`backend.mjs versions|instances`) or the config package;
   - export the Live `WorkflowSchema`;
   - `inventory.mjs` and `validate.mjs` on it (existing defects are findings, not baseline behaviour to preserve).
2. Instance and definition classes, the `Model` and its relationships.
3. Per user task:
   - form (`formIdentifier`, the form's `userTaskContext` binding);
   - assignment (mechanism and rule);
   - decisions and their routing;
   - SLA;
   - send-back settings.
4. Service tasks, gateway conditions, process variables, message boundaries and their emitters.
5. Code around the workflow (`discover.mjs`):
   - app-service actions and managers;
   - event handlers;
   - expression helpers;
   - start triggers;
   - jobs;
   - tests;
   - data access inside app services, managers and helpers: search every way the code reads or writes data, not one pattern. Include `IRepository<`, `IDynamicRepository`, `.GetAll()`, `GetAllList`/`GetAllListAsync`, `.Query`/`.Where`, `ToListAsync`, `FirstOrDefault(Async)`, `GetAsync`/`InsertAsync`/`UpdateAsync`, and raw SQL (`ISession`, `CreateSQLQuery`, `ExecuteSql`). A narrow pattern list produces a confident but incomplete audit;
   - the definition class's `CreateInstance()`: if it creates the Model, task data must carry `model.id` (engine-evidence E14; walk `modelOf`);
   - service tasks: the model properties each one reads. These are the preconditions the walk data must satisfy.
6. **Forms as they are now:** run `forms-check.mjs <live schema> --backend <url>` **in discovery**, not only in Stage 5. It maps the uids hard-coded in form scripts to tasks, finds decisions no script sends, and lints scripts for the wrong CRUD verb (`Crud/Update` is PUT-only) and unresolved `{{…}}` in URLs. Every FAIL in an existing form is a finding: a broken save there corrupts the data your design relies on.
7. **Verify the data behind every assignment you change.** An existing assignee list can hide a defect. For example, `[model.recommender, initiator]` "works" while `recommender` is never saved, because the initiator takes the task. Before removing or replacing an assignee, or making a property-based assignee mandatory, query the running and completed instances: how many have the property set? (`SELECT COUNT(*), COUNT(<Col>Id) FROM <ModelTable> m JOIN <InstanceTable> w ON w.ModelId = m.Id`). Few or none set means the form or code that should fill it is broken. Trace that writer (step 6 lint, form scripts, app services) and put the fix in the design, or the new assignment stalls in production.
8. Produce the gap analysis and the version-impact analysis ([existing-workflow-analysis.md](existing-workflow-analysis.md), [versioning-and-impact.md](versioning-and-impact.md)) before the design.

## 5. Playbook: New

1. Domain model and relationships: who is related to the item (submitter, unit, department, positions), and the statuses.
2. CRS/FRS: transcribe the process into a Process Brief draft ([process-brief-template.md](process-brief-template.md)), citing sections. Visual sources (images, PDF diagrams) are transcribed and **confirmed before designing**.
3. Project conventions (`discover.mjs`):
   - existing patterns A/B/C;
   - helper style;
   - naming;
   - form naming;
   - test projects.
4. Fill the extraction checklist (§6) from the sources; every gap becomes a question or an `ASM`.

## 6. The extraction checklist

Establish each point from evidence, or mark it as an open question. Tags are from [scenarios-and-truth.md](scenarios-and-truth.md) §5.

| # | Point | Where it usually comes from |
|---|---|---|
| 1 | Initiation and triggers (who starts it, from where, automatic starts) | CRS; `discover.mjs` start calls; legacy controller `Submit` |
| 2 | Participants and actors | CRS; legacy assignee helpers; existing assignees |
| 3 | Stages and activities | CRS; XAML; existing BPMN |
| 4 | Approval and rejection rules | CRS; legacy `GetResponse` / helpers; existing gateways |
| 5 | Send-back and resubmission | CRS; legacy refer-back types; existing loops |
| 6 | Assignment rules | see [task-assignment.md](task-assignment.md) §5 |
| 7 | Delegation and reassignment | CRS; *framework: reassignment is UI-only, delegation not supported* |
| 8 | Escalation and deadlines | CRS; legacy SLA helpers (`BusinessCalendar`); SLA settings |
| 9 | Notifications | CRS; legacy event handlers; notification configs |
| 10 | Forms and data capture | CRS; legacy views; existing forms |
| 11 | External integrations | CRS; legacy services; jobs |
| 12 | Completion criteria and final statuses | CRS; legacy status updates; ref lists |
| 13 | Exception handling (withdraw, cancel, errors, missing assignee) | CRS; legacy action handlers; app-service actions |
| 14 | Domain data and relationships used by rules | domain model |

## 7. Question protocol

- **Before asking**, check the code, existing workflows, the documentation, the domain model, and whether an installed skill or framework convention already decides it.
- Ask only what **materially** changes business behaviour or implementation. Everything else is a proposed decision in the design, with a recommendation, resolved at the checkpoint.
- **Progressive, not a questionnaire.** At most 6 questions in a round, each pre-filled with what was found and with a recommended answer. Blocking questions first. Further rounds only when an answer opens new blocking questions.
- **Fast path:** when the developer supplied the process and discovery found nothing that conflicts, state the sources you will use and continue without asking.
- Never implement an unconfirmed rule (`ASM`).

## 8. Reading each source into an inventory

`scripts/inventory.mjs <file> [--json <tmp>/<name>.inventory.json]` gives one business-level shape for every source: steps, actors, outcomes and their targets, events during steps, end states, and issues. Inventories are transient.

| Source | How |
|---|---|
| Process Brief (`.md`) | `inventory.mjs brief.md` (reads §3, §4, §7, §9 tables) |
| draw.io (compressed or not) | `inventory.mjs flow.drawio` |
| existing definition (`.bpmn`, exported `.json`) | `inventory.mjs` + `validate.mjs` |
| legacy `.xaml` | `xaml-inventory.mjs`, plus the family card and the code recipe |
| CRS, image, PDF, notes | transcribe into a brief draft, then `inventory.mjs` the draft. Visual sources need confirmation before use. |

Compare two sources with `scripts/compare.mjs <A> <B> --labels "A,B"`.

## 9. Project settings

Projects may keep `.claude/workflow-architect.json` (read it if present; never create it unasked):

```json
{
  "briefLocation": "wiki:/Processes or docs/processes",
  "legacyRepo": "../PD-SmartGov/app",
  "backendRoot": "backend",
  "devBackendUrl": "http://localhost:21021",
  "formNaming": "<entity>-<purpose>",
  "outputDir": "docs/workflows"
}
```

Credentials never go in this file or in any skill file. Backend credentials come from `WA_BACKEND_USER` / `WA_BACKEND_PASSWORD`. Without the file, ask for each value when it is first needed.
