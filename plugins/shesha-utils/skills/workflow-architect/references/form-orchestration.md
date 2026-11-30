# Form orchestration

Workflow Architect decides **which** form each user task needs and **what** it must do, then delegates building it to the Shesha form skills and binds the result to the BPMN. It does not author form JSON itself.

## Contents
1. Form discovery per user task
2. The BPMN ↔ form contract
3. Form specification (what to hand over)
4. Delegation recipe
5. Integration and validation

## 1. Form discovery per user task

For every user task (and the process details form, a start-event form if one is used, and the table views and menu entry in scope, form-conventions.md §3):

| Question | How |
|---|---|
| Does a form exist? | `forms-check.mjs <schema> --packages <repo>` (config packages) and/or `--backend <local url>`; `backend.mjs forms --module M` |
| Can it be reused as is? | same entity, the fields this task shows and captures, actions that map to this task's decisions |
| Does it need modification? | missing fields or actions, a wrong binding, wrong decision uids |
| Is a new form needed? | no suitable form, or the task needs a distinct interaction (approval panel, assignment picker) |

Prefer:
1. reuse;
2. modifying an existing form, which creates a **new form version**;
3. creating a new form.

Before deciding per task, group the tasks by what they show: sections shared by two or more screens become **shared subforms**, and each task form is a thin wrapper around them plus its own inputs and decisions ([form-conventions.md](form-conventions.md) §1). Never copy the same sections into several task forms.

A single form shared by several tasks is also valid when the repository does it. It is normally the **process details form** (`processSettings.detailsFormId`), which shows the item for any task. Task actions then find the current task from the todo item (`Process/UserTaskDetails` with the todo id), not from a `userTaskContext` component. A `userTaskContext` binds a form to **one** task element, so a form shared by several tasks has none, or one per task inside conditionally visible containers. When the tasks need different actions or fields, use one form per task, still composed from the shared subforms. `forms-check.mjs` reports shared forms as INFO and near-duplicate task forms as WARN.

## 2. The BPMN ↔ form contract

**Rules verified in the portal** (eReport v2 sandbox, 2026-11-24). Breaking any of them stops the workflow in the UI even when every API check passes:
- **Task forms and the process details form are bound to the workflow instance type** (`formSettings.modelType` = e.g. `Shesha.EReport.Domain.ReportsWorkflow.ReportWorkflow`), and read and write the item as `model.*` (`model.subject`, `model.template`, `model.capturedBy._displayName`).
  - The task page (`/shesha/workflow-action?id=<instance>&todoid=<todo>`) and the details page open the form with the **workflow instance id**.
  - An existing entity form bound to the item (e.g. `report-details` bound to `Report`) therefore loads the wrong record (400) and renders blank.
  - Existing entity forms are reused only *inside* a workflow form (sub-form, or a button that navigates to them), never as the task form.
  - `forms-check.mjs --instance-type <type>` FAILs this.
- **A form with no `userTaskContext` gets the task's decision buttons automatically** (plus Save). Add `userTaskContext` and buttons only when the buttons must be custom: the built-in `User Task Complete` action (owner `workflows`, argument `userDecisionUid`) validates, saves and completes.
- **Saving `model.*` from a task needs `[CascadeUpdateRules(canCreate: false, canUpdate: true)]` on the instance's `Model` property.** Otherwise completion fails with "`Model` is not allowed to be updated" (production: GPOtp workflows). This is a domain change; list it in design §11.
- Read-only references display as text with `_displayName` (`model.template._displayName`), and reference lists as a read-only dropdown with `referenceListId`.


- BPMN user task → `formIdentifier {module, name}`. Process → `processSettings.detailsFormId`.
- A task form carries a **`userTaskContext`** component: `workflowDefinitionId {name, module}` = this definition, and `userTaskUid` = **the BPMN element id of the task**. Keep element ids stable, because forms reference them.
- Completion from the form:
  - pattern C: a script calls `Process/UserTaskDetails` then `Process/UserTaskComplete` with a **decision uid** constant;
  - pattern A: a button calls the module's action endpoint, and the server completes by **decision alias**.

  Either way, the uids and aliases come from the BPMN and are in the spec.
- Data the task captures is saved to the entity (dynamic CRUD / GraphQL submitter, or the action endpoint). The workflow reads it through `workflow.model.*`.

## 3. Form specification (per form, handed to the form skill)

```markdown
### Form spec: <module>/<form-name> (<new | modify vN | reuse>)
1. Purpose: <task "Approve Claim": the approver reviews the claim and approves or sends it back>
2. Entity / model: modelType <Short class> (module <M>); data loader: default entity endpoints | none
3. Displays (read-only): <shared subforms embedded (module/name); other fields with labels; related data (e.g. unit name, due date)>
4. Captures (editable): <field — type — required? — validation rule (tag)>
5. Read-only vs editable rules: <e.g. amount editable only while status = Draft>
6. Validation: <field and cross-field rules; server-side rules stay in the action endpoint (pattern A)>
7. Conditional visibility: <e.g. "reason" visible when Send Back is chosen>
8. Actions (decision area last, form-conventions.md §2): control = buttons | radio + Submit; | Decision | Decision alias / uid | Call (Process/UserTaskComplete with uid | POST <module>/<X>WorkflowAppService/<Action>) | Required comment? | Confirm? |
9. Business rules affecting the form: <tags>
10. Workflow integration: userTaskContext { workflowDefinitionId: {module, name}, userTaskUid: <element id> }; task alias <alias>; process variables shown (if any)
```

Fields must exist on the entity (the form skill validates every `propertyName` against metadata). A missing field is a **domain prerequisite** (`domain-model`), never a form workaround.

## 4. Delegation recipe

| Situation | Delegate |
|---|---|
| Check that the backend is ready for a new entity-bound form (entity registered, properties, reference lists, CRUD) | dispatch the `fullstack-prereq-checker` agent (backend URL, token file, entity list) |
| Shared subforms and the forms that embed them | build and publish the subforms first, then the task forms, details view and table views that embed them; each subform gets its own spec (purpose, sections, mode, used by) |
| One form to create or modify | invoke the `shesha-form-edit` skill with the spec. In autonomous runs, pass its **context block**: Backend URL (local), Username, Password, Module, Working directory. It then runs headless (no questions) and ends with a summary naming every form created or modified (module + name + id). It handles the versioned lifecycle (new Draft from Live → edit → publish). |
| Two or more new forms | dispatch one `form-author` agent per form, in parallel. Each gets: the `shesha-form-edit` skill root, a seed from its `assets/examples/`, the target `modelType` + metadata, the spec, and an output path. It drafts and never pushes. Then push and publish through `shesha-form-edit`. |
| After authoring | dispatch a `form-auditor` per form (read-only verdict), then run `clean-form-config` on the Draft |
| Many existing forms need the same change | the `fleet-transformer` agent (pilot first) |
| Styling to a design | `shesha-design-system`; never for workflow work by default |

Do not use the `shesha-forms` (MCP wrapper) skill: `shesha-form-edit` supersedes it. Resolve skill and agent names from the installed plugin list, preferring the `shesha-developer` plugin. Credentials come from the developer for local use only. They are never written into a spec file, a skill file or the report.

## 5. Integration and validation

1. Put the final `module/name` of each form into the spec (§4 `form`) and rebuild the BPMN.
2. Run `forms-check.mjs <schema> --packages <repo> --backend <local> --definition <module>/<name>`. It checks:
   - every task form exists;
   - the `userTaskContext` binding points at this definition and this task;
   - decision uids in form scripts exist on that task.

   No source means **not checked**, which is reported as such.
3. `form-auditor` verdicts: PASS, or findings fixed.
4. Execution: `walk.mjs` drives the task through the API, which proves the workflow side. A UI check of the form (button → completion) uses the browser smoke test from `shesha-form-edit`, or a Playwright plan (`shesha-auto-testing`) when the repository has one.
