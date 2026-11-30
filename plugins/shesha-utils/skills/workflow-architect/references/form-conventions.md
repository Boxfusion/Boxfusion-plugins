# Form conventions for workflow screens

House conventions for the screens a workflow needs. They shape the form specs in design §10 (form-orchestration.md §3). The repository's own established pattern wins over this file: when the project already does it differently, follow the project and record that as `DEC`.

## Contents
1. Compose task forms from shared subforms
2. Task screen layout
3. Screens beyond the task forms (details view, table views, menu)
4. What goes into the design pack

## 1. Compose task forms from shared subforms

Most steps of a workflow show the same item: the same summary, the same details, the same documents and history. Building one standalone form per task copies those sections into every form. Every later change then has to be made N times and the copies drift. Build shared parts once and compose.

**Rule.** A section that appears on two or more workflow screens (task forms or the details view) is a **shared subform**. A task form is a **thin wrapper**: subforms for the context, plus only what this task captures and decides.

Typical shared subforms:

| Subform | Contents | Mode |
|---|---|---|
| `<process>-summary` | reference, subject, status, current step, initiator, dates | read-only |
| `<process>-details` | the item's business fields | read-only, or editable for capture and rework steps |
| `<process>-documents` | attachments | read-only, or upload where a task adds documents |
| `<process>-history` | previous decisions and comments, audit trail | read-only |

Name them `<process>-<section>` and the task forms `<process>-<task-alias>`, in the workflow's module.

How to apply:
1. In Stage 3, list what each user task shows and captures (design §10). Group the rows: a group of sections shared by 2+ screens becomes a subform (design §10a).
2. When capture and rework show the same editable fields, that set is one editable subform used by both tasks. It is not two copies.
3. One form per task is still right for a task whose interaction is genuinely different (an assignment picker, a scoring grid). Its context sections still come from the shared subforms.
4. Build the subforms first, then the wrappers (form-orchestration.md §4).
5. A change to a shared subform reaches every screen that embeds it, including other workflows'. In Extension/Modify, list those consumers in the impact analysis (versioning-and-impact.md) before changing it.

**Binding.** Subforms follow the same rule as task forms (form-orchestration.md §2): bound to the **workflow instance type**, reading the item as `model.*`. Embed them with the `subForm` component (`formId {module, name}`; component details in `shesha-form-edit`, `references/components/actions.md`). How a subform receives the parent task form's data is version-sensitive. Copy the repository's existing workflow-form pattern when there is one. Otherwise treat the binding as `[I]` until `ui-walk.mjs` shows the subform's data rendered on a real task page, and record the working configuration in the report.

`forms-check.mjs` warns when two task forms share most of their bound fields and embed no common subform (near-duplicates).

## 2. Task screen layout

Top to bottom:

1. **Header.** Item reference, status, current step, due date: the summary subform or a key-information bar.
2. **Context (read-only).** Details, documents and history subforms. Put long sections in collapsible panels or tabs. The details section starts expanded and the others start collapsed.
3. **Task inputs.** Only what this task captures, with validation.
4. **Decision area, always last.** The person reads, then fills, then decides.

Decision area:

| Situation | Control |
|---|---|
| 1–3 decisions, none needing its own inputs | Buttons in one bar at the bottom. Primary decision right-most and styled primary. Decline/Reject styled as danger and never the default. |
| More than 3 decisions, or decisions that need their own inputs (send back *to which step*, refer *to whom*, approve *with conditions*) | A **radio group of decisions** at the bottom, the inputs for the selected decision shown beneath it, and one **Submit** button. Submit completes with the decision uid mapped from the selected value (completion pattern C or A, backend-engineering.md). |
| Send back, reject, decline, cancel | **Required comment** (reason), shown when that decision is selected. Validation blocks completion without it. |
| Irreversible decision (decline, cancel, final approval with side effects) | Confirmation dialog. |
| Save without deciding | A separate **Save** button, left of or apart from the decisions. It is never in the decision group. |

- Decision labels in the BPMN are the button and radio labels: verb phrases ("Approve", "Send back to applicant").
- A form with no `userTaskContext` gets the framework's automatic decision buttons, placed by the framework (form-orchestration.md §2). That is acceptable for simple tasks. The radio pattern, the required comment and a custom position all need a custom decision area (`userTaskContext` plus completion wired per decision).
- `forms-check.mjs` warns when a completing control comes before an editable input in the form's component order.

## 3. Screens beyond the task forms

A workflow is used through more than its task pages. In Stage 1, ask one pre-filled question about which of these are in scope (recommended: all three for a new process; Extension: only those affected).

**Details view** (`processSettings.detailsFormId`). Always required. It is composed from the same shared subforms as the task forms (summary, details, documents, history), plus workflow progress where the repository shows it. It is read-only.

**Table view(s)** of the process's items:
- Columns: reference, subject, status, current step, current assignee, initiator, created, due. Keep only the columns the business uses.
- Quick search, filters on status and dates, default sort newest first.
- Table view selector for the business's lists, e.g. *My items*, *In progress*, *Completed*, *All* (permission-restricted).
- Row action opens the details view. A **Create New** button when the process is startable from the list.
- Data source: follow the repository's existing workflow tables. If they list the item entity rather than the workflow instance, opening a row must still reach the details view with the right id (form-orchestration.md §2). Check that in the portal.

**Menu entry.** Where the table view sits in the navigation and who sees it (role or permission). Building it is delegated to `shesha-form-edit` (its navigation-menu reference).

Build them like any other form: a spec per view, delegated to `shesha-form-edit` (table and details seeds in its `assets/examples/`). Verify each one in the portal: the table loads, filters work, a row opens the details view for that item, and the menu entry shows for the intended role (validation-matrix.md, area UI).

## 4. What goes into the design pack

- §10: every task row names the subforms it embeds and its decision control (buttons or radio + submit).
- §10a: the shared subform inventory (name, sections, mode, used by).
- §10b: the screens beyond task forms (details view, table views with columns and filters, menu entry), or "not in scope (DEC)".
