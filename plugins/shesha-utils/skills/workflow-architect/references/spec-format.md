# Transient process spec (input to `scripts/build.mjs`)

The spec is **scratch input**. Write it to a temp directory, build, and delete it (`build.mjs --delete-spec`).
- **Never** save it next to project files, commit it, or present it as a workflow definition.
- The BPMN XML that `build.mjs` produces is the deliverable. It goes into `WorkflowDefinition.WorkflowSchema` and is the single source of truth.
- To change an existing workflow later, derive a fresh transient spec from its BPMN. Keep its element ids (`bpmnId`) and decision `uid`s.
- **Change the source, not the output.** A rebuild regenerates the BPMN from the spec (or from the script that writes the spec) and silently reverts anything adjusted only in the BPMN or in a previously generated spec: class names, sub-status list names, uids. Make every change in the spec or its generator. If you hand-edit the BPMN, port the edit back before the next build, then diff the rebuilt BPMN against the previous one.

## Contents
1. Top level
2. Nodes by type
3. Flows, roles and conditions
4. Minimal example

## 1. Top level

```json
{
  "workflowDefinitionClass": "My.Module.Domain.Payments.PaymentWorkflowDefinition",
  "process": {
    "name": "Payment",
    "module": "My.Module",
    "detailsForm": "payment-details",
    "subStatusRefList": "My.Module.PaymentSubStatus",
    "isStartable": true,
    "notifications": { "assigneeOnAssignment": true, "initiatorOnCompletion": false, "slaReminders": false },
    "bpmnId": "Process_abc1234"
  },
  "defaults": { "notifyAssigneeOnAssignment": "yes", "reassignPermission": "workflow:ReassignUserTask" },
  "nodes": [ ... ],
  "flows": [ ... ]
}
```

- `workflowDefinitionClass` is informational; it goes into the generation report.
- `notifications` is optional.
- `process.bpmnId` is only needed to keep the id of an existing process.
- A form, notification or ref-list value can be `"name"` (module = `process.module`) or `{ "module": "...", "name": "..." }`.
- `subStatusRefList` must be the name the backend **registered**. A C# enum `[ReferenceList("My.Module", "PaymentSubStatus")]` is registered as `My.Module.PaymentSubStatus` (shesha-engine-rules.md §6), so write `"My.Module.PaymentSubStatus"`. Data-driven lists use their plain name.

## 2. Nodes

Every node has these common fields:
- `id`: a short spec id; it becomes a stable `Activity_xxxxxxx` id.
- `type`
- `name`: the display label. Tasks are verb-noun, e.g. "Review Payment".
- `bpmnId`: optional; keeps an existing id.

| type | Fields |
|---|---|
| `startEvent` | Optional `form`, `decisions`, `alias`. Give it a form only when the draft is a workflow step; otherwise the first initiator task acts as the draft. |
| `userTask` | `form`; `alias` (camelCase, the C# contract); `assignees[]` **or** `assigneeExpression`; `decisions[]`. Optional: `sendBack {allowByAssignee, allowToThisTask, subStatus}`, `sla {model: none, businessDays or calendarDays; days; reminderDaysBefore}`, `notifications {onAssignment, onCompletion}` (yes/no/inherited), `progress {show, trigger (default processStart, or taskStart when the task has assigneeExpression; processStart resolves the assignees when every instance starts), sortOrder}`, `nameExpression`, `explicitUidExpression`, `allowReassign`, `multiInstance`. |
| `serviceTask` | `class` (C# full type name); `module` (configurable module name, default `process.module`); `args` (object, serialised to JSON); optional `multiInstance`. The designer's args form needs a configured form for `[ServiceTaskArguments]`; without one the task carries JSON `args` only. |
| `scriptTask` | `script` (JS). |
| `sendTask` | `notification`; `recipients[]` (`{type: initiator}`, `{type: person, personId}`, `{type: role, role: {module, name}}`) **or** `recipientsExpression` (JS with `recipientsBuilder`, e.g. `return recipientsBuilder.addPerson(id).build();`); optional `dataExpression`. |
| `exclusiveGateway`, `inclusiveGateway`, `parallelGateway` | `name` is optional (a question for exclusive gateways, e.g. "Approved?"). |
| `boundaryEvent` | `attachedTo` (node id); `event` is the **string** `"timer"` or `"message"`, with its settings on the node (`{ "type": "boundaryEvent", "event": "timer", "duration": "P3D", "attachedTo": "approve" }`): `timer` (`duration` ISO-8601 such as `P5D`, or `date`, or `calculator {module, name, args}`) or `message` (`message` name, and/or `messageExpression`: JS returning the name, **required inside a multi-instance scope**, e.g. `return 'referralAdded:' + unit.id;`); `interrupting` (default **false**). |
| `intermediateCatchEvent` | `event: "timer"` plus `duration`, `date` or `calculator`. |
| `subProcess` | `nodes[]` and `flows[]` (its own scope, with its own start and end); optional `multiInstance`. |
| `endEvent` | `name` = the end state, e.g. "Approved" or "Declined". |

**Decision** fields: `{ "alias": "approve", "label": "Approve", "outcome": "positive|negative|neutral", "handledIn": "code" }`.
- `alias` is camelCase.
- `handledIn: "code"` marks a decision the BPMN deliberately does not route (see shesha-engine-rules.md §4).
- `uid` is generated; pass it only to keep an existing one. Without `--delete-spec`, `build.mjs` **writes generated uids back into the spec** and prints them, so a rebuild keeps them. Forms hard-code these uids (form-orchestration.md §2), so hand the printed list to the form work and never rebuild from a copy of the spec that lacks them.

**multiInstance:** `{ "parallel": true, "inputCollection": "return workflow.model.stakeholders", "inputElement": "stakeholder", "completionCondition": "return false" }`.

## 3. Flows

```json
{ "from": "gwVerify", "to": "bas", "label": "Approved", "when": { "decision": "verify.approve" }, "role": "main" }
```

**when** (gateway outflows only):

| Form | Use |
|---|---|
| `{ "decision": "<nodeId>.<alias>" }` | One decision |
| `{ "decisions": ["n.approve", "n.recommend"] }` | OR of several decisions |
| `{ "jsonLogic": {...} }` | Rules over `workflow.*` |
| `{ "js": "return Boolean(currentSignatory);" }` | Process variables |

Other flow fields:
- `"default": true` marks the gateway's default flow. It may also have a `when`: give every decision a condition, and put `default` on the safest branch.
- `"status": { "newStatus": 3 }` sets the sub-status when the flow is taken.
- **role** drives the layout:
  - `main`: the happy path, centre row.
  - `alt`: an alternative continuation, placed above.
  - `exception`: decline, reject, cancel or error, placed below.
  - `loop`: send-back or rework that returns to an earlier step, routed through a channel above.

  Mark every non-main gateway outflow. The first `main` outflow of a node continues its row.

## 4. Minimal example (approve / send back / decline)

```json
{
  "process": { "name": "Leave Request", "module": "My.Leave", "detailsForm": "leave-details" },
  "nodes": [
    { "id": "start", "type": "startEvent", "name": "Start" },
    { "id": "capture", "type": "userTask", "name": "Capture Leave Request", "alias": "captureRequest", "form": "wf-capture-leave",
      "assignees": [{ "type": "initiator" }], "decisions": [{ "alias": "submit", "label": "Submit", "outcome": "positive" }] },
    { "id": "approve", "type": "userTask", "name": "Approve Leave", "alias": "supervisorApproval", "form": "wf-approve-leave",
      "assignees": [{ "type": "workflowProperty", "propertyPath": "model.employee.supervisor" }],
      "decisions": [{ "alias": "approve", "label": "Approve", "outcome": "positive" }, { "alias": "sendBack", "label": "Send Back", "outcome": "neutral" }, { "alias": "decline", "label": "Decline", "outcome": "negative" }] },
    { "id": "gw", "type": "exclusiveGateway", "name": "Supervisor decision?" },
    { "id": "approved", "type": "serviceTask", "name": "Set Status Approved", "class": "My.Leave.Application.Workflows.SetLeaveStatusServiceTask", "args": { "status": "Approved" } },
    { "id": "endOk", "type": "endEvent", "name": "Approved" },
    { "id": "declined", "type": "serviceTask", "name": "Set Status Declined", "class": "My.Leave.Application.Workflows.SetLeaveStatusServiceTask", "args": { "status": "Declined" } },
    { "id": "endNo", "type": "endEvent", "name": "Declined" }
  ],
  "flows": [
    { "from": "start", "to": "capture" }, { "from": "capture", "to": "approve" }, { "from": "approve", "to": "gw" },
    { "from": "gw", "to": "approved", "label": "Approved", "when": { "decision": "approve.approve" } },
    { "from": "gw", "to": "capture", "label": "Send back", "when": { "decision": "approve.sendBack" }, "role": "loop", "default": true },
    { "from": "gw", "to": "declined", "label": "Declined", "when": { "decision": "approve.decline" }, "role": "exception" },
    { "from": "approved", "to": "endOk" }, { "from": "declined", "to": "endNo" }
  ]
}
```

`build.mjs` rejects the spec, with a list of errors, if any of these hold:
- a type is unsupported;
- a decision reference is unknown;
- a user task lacks a form, assignees or decisions;
- a condition sits on a non-gateway flow;
- a service task lacks its class;
- an id is duplicated.
