# Validation matrix (Stage 5)

Validate the whole workflow, not just the XML. Report each check as **executed** (paste the output), **not run** (say why) or **n/a**. Never say "validated" when only structure or compilation was checked. Distinguish actual errors (FAIL), warnings (WARN, each with a stated reason) and organisational conventions (marked as such).

## Contents
1. Commands
2. Matrix by area (A–F)
3. BPMN check catalogue
4. Exit criteria per mode
5. Workflow tests (schema tests, walk scenarios)

## 1. Commands

```bash
node scripts/validate.mjs  <wf>.bpmn --require <tmp>/requirements.json [--code-handled a,b] [--max-crossings N]
node scripts/render.mjs    <wf>.bpmn --png <tmp>/<wf>.png
node scripts/compare.mjs   <authoritative source> <wf>.bpmn --coverage --reconcile <tmp>/reconcile.json
node scripts/assignments.mjs <wf>.bpmn --discover <tmp>/discover.json
node scripts/forms-check.mjs <wf>.bpmn --packages <repo> [--backend <local>] --definition <module>/<name>
node scripts/version-diff.mjs <live>.bpmn <wf>.bpmn --instances <tmp>/instances.json        # Extension / Modify
node scripts/walk.mjs <scenarios>.json --schema <wf>.bpmn [--ids ids.json]                   # Implement / Modify (API); "definitionId" walks a Draft
node scripts/ui-walk.mjs <ui-scenario>.json --portal <local portal> --backend <local> --out <shots>  # Implement / Modify (real portal); "definitionId" drives a Draft's task pages
dotnet build <solution>;  <repo test command>
```

`requirements.json` comes from the **approved** design: `{ "activities": [...], "decisions": ["<Task>.<Decision label>"], "endStates": [...] }`. `reconcile.json` comes from design §0 (`excluded`, `renamed`; `"<step>.*"` excludes all outcomes of a step).

## 2. Matrix by area

| Area | Checks | Tool | Required in |
|---|---|---|---|
| **A Business** | every confirmed requirement is present (COV against the authoritative source; Extension: also existing → new); every significant decision traceable (design §15); approval, rejection, send-back and resubmission paths covered (L5, L6, walk paths); exceptions handled (design §8); **no `ASM` implemented** (register) | `compare.mjs --coverage`, design review, `walk.mjs` | all generating modes |
| **B BPMN** | well-formed, namespaces, ids, references, incoming/outgoing, DI shapes and edges, conditions, loops and joins, reachability and completion, Shesha extensions preserved, readable, round-trip | `validate.mjs` (§3), `render.mjs` | all |
| **C Backend** | build succeeds; contract (every `serviceTaskIdentifier` class exists with matching args; aliases, messages and variables used in C# exist in the BPMN); custom actions run in the right order (validate → update → complete); triggers fire; condition calculations produce the expected values; DI registration; error handling; existing behaviour preserved | `dotnet build`, `discover.mjs` (contract), repository tests, `walk.mjs` | Generate (build + contract), Implement, Modify |
| **D Assignment** | every task has a mechanism and a stated fallback; no placeholders or non-GUID static ids; no hard-coded environment GUIDs (WARN); dynamic rules resolve to the expected synthetic person; any-one vs each behaves as designed | `assignments.mjs`, `validate.mjs` C3, `walk.mjs` (`as`, `alsoVisibleTo`, `notVisibleTo`) | all / execution in Implement |
| **E Forms** | every task has the right form; forms exist; bound to this definition and task (`userTaskContext`); decision uids in scripts exist **and every decision is sent by some script** (a new decision with no button is unreachable); **script lint** (dynamic CRUD verb: `Crud/Update` PUT-only, `Crud/Create` POST-only; no `{{…}}` inside script URLs); correct entity; fields and validation per spec; **no near-duplicate task forms** (shared sections are subforms) and **decision area last** (WARN, form-conventions.md); `form-auditor` verdict. Run it in discovery too (discovery-playbooks §4.6). | `forms-check.mjs`, `form-auditor` agent | when forms are in scope |
| **UI End-to-end in the portal** | a person can do it: start from "Create New", every task opens on the task page with its form and decision buttons, form data is accepted, the path ends in the expected status. Fails on any 4xx/5xx, "not found" page, error message or missing button. Shared subforms render the item's data on the task page. Table views and menu entries in scope: the table loads, a row opens the details view for that item, the menu entry shows for the intended role (Playwright MCP or a Playwright plan until `ui-walk.mjs` covers it). Before publishing, `"definitionId"` drives a Draft's task pages after an API start; repeat from "Create New" once it is Live. Wizard-style forms (steps, maps/places pickers) that `fill` by label cannot drive: walk them interactively with the Playwright MCP and report each step. | `ui-walk.mjs` (Playwright; screenshots per step) | Implement, Modify |
| **F Integration and regression** | definition ↔ instance association (class name, `CreateInstance`); service tasks execute; custom actions interact correctly with completion; variables available at the right stages; existing workflows not broken (`version-diff` HIGH = 0 or approved; baseline walk paths still pass); repository tests pass | `walk.mjs`, `version-diff.mjs`, repository tests | Implement, Modify |

## 3. BPMN check catalogue (`validate.mjs`, `render.mjs`)

| ID | Area | Checks | Typical fix |
|---|---|---|---|
| S1 | Structural | Parses with bpmn-moddle + Shesha moddle; no unknown elements | Fix XML; remove unsupported tags |
| S2 | Structural | Unique ids | Rebuild from spec |
| S3 | Structural | sourceRef/targetRef/attachedToRef/default resolve; default is an outflow of its gateway | Fix flow endpoints |
| S4 | Structural | `incoming`/`outgoing` match flows | Rebuild |
| S5 | Structural | Shape for every flow node; edge (≥2 waypoints) for every flow; no orphan DI | Rebuild / relayout |
| C1 | Compatibility | Only engine-executable elements; no pools (technical), no lanes (house rule), no error/signal boundaries, no timeCycle | Supported pattern (shesha-engine-rules.md §1) |
| C2 | Compatibility | ≥1 decision on user tasks and form start events | Add decision(s) |
| C3 | Compatibility | Form + assignees on user tasks. Static role/person/position ids are GUIDs. Placeholders: **FAIL** on tasks resolved at process start (top-level, not multi-instance, no `explicitUidExpression`, on the indicator from start: they stop every start); elsewhere WARN. Also WARN: a top-level task with an assignee expression and `inclusionTrigger="processStart"` (the expression runs when every instance starts) | Real id, role-by-name expression (task-assignment.md §4.1) or workflow property; placeholders only in undeployed files |
| C4 | Compatibility | Conditions only on gateway outflows | Insert an exclusive gateway |
| C5 | Compatibility | Branching gateways: no unconditioned non-default flow (FAIL); default present (WARN) | Add condition / set `default` |
| C6 | Compatibility | jsonLogic parses; vars only `lastUserDecision`/`workflow.*`; decision uids exist | Use JS for process variables; fix decision refs |
| C7 | Compatibility | Service task identifier (module + C# full name); send task notification; script body | Complete settings |
| C8 | Naming (WARN) | camelCase aliases, uids as 21-char nanoid or a readable identifier (preserve uids that existing forms hard-code), named tasks | Rename |
| C9 | Compatibility | No message boundary inside a **parallel** multi-instance scope (the engine cannot trigger it while 2+ items wait: §10.10 E6). Inside a sequential scope it needs a per-item name expression | Separate workflow for per-item side processes; `messageExpression` per item otherwise |
| C10 | Compatibility | `explicitUidExpression` is unique per user task (the engine matches tasks by explicit id alone) | Prefix with the task alias: `return 'approve:' + String(item.id);` |
| L1 | Logical | One top-level start; all nodes reachable | Connect or remove |
| L2 | Logical | Every node can reach an end; implicit ends only on non-interrupting boundary branches | Add path / remove end from side branch |
| L3 | Logical | No implicit parallel fork from a task/event with >1 outflow | Gateway |
| L4 | Logical | Parallel branches join before a root end | Join first |
| L5 | Logical | Every decision of a multi-decision task routed (or `--code-handled`) | Conditioned flow per decision |
| L6 | Logical | Approved design activities, decisions and end states present (`--require`) | Add, or update the design with the developer |
| V1 | Visual | No overlapping shapes | Rebuild; check roles |
| V2 | Visual | No label overlapping shapes, labels or edges | Shorten label; rebuild |
| V3 | Visual | No edge through an unrelated shape | Rebuild; roles/order |
| V4 | Visual | Crossings ≤ allowance (default 0) | Reorder; justify `--max-crossings` |
| V5/V6 | Visual | Orthogonal edges; no overlapping segments | Rebuild |

For a large process with many return paths, V2/V4/V6 may be unsatisfiable. Run `validate.mjs --allow V2,V4,V6` to report them as WARN instead of FAIL, and give a one-line justification in the generation report. Only V-checks can be allowed.
| V7 | Visual | Left-to-right; start left-most; not taller than 1.2× width | Restructure |
| V8 | Visual (WARN) | One flow per gateway→target pair | Merge with `when.decisions` |
| R1 | Designer | bpmn-js 15.2.2 imports without warnings | Fix moddle-invalid XML |
| R2 | Designer | Import → export keeps every Shesha element/attribute | Fix extension XML shape |
| COV | Business | Every authoritative-source step, outcome, event and end state is in the BPMN or excluded in §0 | Add, or record an excluded ruling |
| SRV | Server | `ValidateSchema` on the local backend returns no errors (does not resolve service-task classes) | Via `backend.mjs` |

## 4. Exit criteria per mode

| Mode | Must PASS (executed) |
|---|---|
| Design | design complete; no *open* §0 rows; blocking §14 items answered (autonomous runs: assumed answers listed as `ASM`, and the design stays AWAITING APPROVAL) |
| Generate | S*, C1–C9, L1–L6, V1–V7 (WARN with reasons), R1–R2, COV (when an authoritative source exists), assignments (FAIL 0), backend build + contract for generated C# |
| Implement | Generate, plus SRV, forms-check (FAIL 0, sources and `--instance-type` given), `form-auditor` PASS for new or changed forms, every designed path walked (`walk.mjs` all PASS), **`ui-walk.mjs` PASS for at least the main path started from the portal**, repository tests pass. **API walks alone do not prove a workflow works:** in the eReport run they passed while the portal could not get past the first task. |
| Modify | Implement, plus `version-diff` (HIGH = 0 or each approved with an instance plan), baseline paths re-walked on the new version, old-version instance continues (when old instances must keep working) |
| Review | run everything that can run read-only; report findings; change nothing |

## 5. Workflow tests

- **Schema tests (repository, xUnit):** the pd-approvals pattern opens the newest `.shaconfig` (or the BPMN file), parses `WorkflowSchema` with `XDocument`, and asserts critical structure: a decline route exists, SLA settings, decision uids used by code exist. Add them when the repository has a test project. Use `create-integration-tests` for project set-up, `run-integration-tests` to run them.
- **Walk scenarios (local backend):** one `walk.mjs` scenario file per process, with a path per designed route: happy path, each send-back loop, each rejection, each conditional branch (thresholds both sides), the per-item fan-out (two items, each with its own assignee), and events during steps (a referral reaches only its own item). Users come from the seed (environment-and-test-data.md §4).
  - **Test the Draft before publishing:** `"definitionId": "<draft version id>"` starts that version (`Process/Start`); `StartByName` always runs Live.
  - **Definitions that create their Model** (`CreateInstance` sets `Model`): add `"modelOf": "<module>/<InstanceEntity>"` and send `{ "model": { "id": "{{model}}", … } }` in step data.
  - **Assert every end state's status:** `"expect": { "status": "Completed", "subStatus": <value> }`. A workflow waiting on its draft task has status `Draft`.
  - **Guards:** a path that must be refused (e.g. self-approval) ends with a `checkOnly` step proving the previous task is still with its assignee. The step's HTTP 500 is the expected refusal.
  - **An API walk passes without the forms.** It cannot see form-script bugs (wrong CRUD verb, a field the form never saves) or the data the forms dereference. That is why forms-check lint and `ui-walk.mjs` are required, not optional.
- For tasks repeated per item, assert with `"count": 1` per user, not `notVisibleTo`: a sibling item's task has the same name.
- When a walk step fails with HTTP 500 "Task execution failed … elementId", read the host's `App_Data/Logs/App_<machine>.log` (not the console) for the inner exception, and the instance state (`Shesha.Workflow/WorkflowInstanceState`) for variable types (`type="Null"` means it was not persisted).
- Execution tests need the local backend running the branch's code (Stage 4a). If it cannot run, report execution checks as **not run**, with the reason.
