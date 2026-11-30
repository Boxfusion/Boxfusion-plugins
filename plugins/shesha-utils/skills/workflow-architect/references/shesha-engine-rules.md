# Shesha engine rules for generated workflows

These rules are authoritative. The engine source wins over the wiki: the wiki lists only 7 elements, but the engine runs more.
Evidence, as path:line, is in [engine-evidence.md](engine-evidence.md). To find a topic there, grep its section numbers:
- §1: element matrix
- §3: extensions
- §4: conditions
- §5: send-back
- §8: DI

## Contents
1. Element whitelist and blacklist
2. Eight generator rules
3. Choosing a send-back strategy
4. Decisions routed in BPMN vs handled in code
5. Choosing assignees
6. Statuses and the progress indicator
7. Variables and expressions

## 1. Elements

**Use these. The engine executes them:**

| Element | Notes |
|---|---|
| `startEvent` | Exactly one at top level. Add a form and decisions only when a draft step is wanted. |
| `endEvent` (plain) | Any **top-level** end event completes the whole workflow, even while parallel branches are active. |
| `userTask` | Needs a form, assignees and at least one decision. |
| `serviceTask` | C# `AsyncServiceTask<TWorkflow[,TArgs]>`, see [backend-engineering.md](backend-engineering.md). |
| `scriptTask` | Jint JS. In scope: process variables, `workflow`, `workflowPath`, `execution.setVariable`. |
| `sendTask` | Needs a notification module and name. Recipients are static or an expression. |
| `exclusiveGateway` | Conditions on outflows. Set `default` (rule 3). |
| `parallelGateway` | Split and join. Conditions are ignored. |
| `inclusiveGateway` | Every true flow is taken, else the default. The join waits for **all** incoming flows, so only pair it with a matching inclusive split whose branches always reach the join. |
| `subProcess` (embedded) | Can be multi-instance. Use for per-item loops that contain more than one step. |
| Multi-instance on a task or subProcess | `parallel` or `sequential`, using `inputCollection` (JS array), `inputElement` and `completionCondition`. |
| `boundaryEvent` timer | Interrupting or non-interrupting. Duration (`P5D`), date, or C# time calculator. |
| `boundaryEvent` message | Usually non-interrupting. Fired from C# with `EmitMessageAsync(name)`. **Not inside a parallel multi-instance scope:** the engine cannot trigger it while two or more items wait on that task (C9; engine-evidence §10.10 E6). |
| `intermediateCatchEvent` timer | A wait step. |

**Never use these.** Validator check C1 rejects them:

| Element | Why |
|---|---|
| manual, receive, business-rule and plain `task` | Runtime classes exist but no handler is wired, so the workflow fails when it reaches them. |
| event-based gateway | It forks every branch instead of waiting for the first event. |
| intermediate message catch | It does not wait. |
| error, signal and escalation boundary events | They never fire. |
| terminate end | It behaves as a plain end. Don't rely on it to cancel branches. |
| callActivity, data objects | Dropped silently or not used. |
| pools / collaboration (participants) | **Technical:** start needs a single startable process, and the designer's process settings need a single Process root (engine-evidence §10.8). |
| lanes | **House rule, not an engine limit:** the engine parses and ignores lanes inside one process. They are not generated, because left-to-right layout without swimlanes is the organisation's convention. |
| timer `timeCycle` | Not parsed. |

## 2. Eight generator rules

1. **Only gateways evaluate conditions.** A user task, service task or event with two or more outflows forks **in parallel**. Route decisions as `userTask → (optional service/script tasks) → exclusiveGateway`. `lastUserDecision` survives intervening tasks.
2. **One flow per target.** When several decisions lead to the same target, use one flow with `when.decisions: [...]` (an OR), labelled with the shared meaning, e.g. "Proceed". Production does this for "approved". Parallel flows from one gateway to the same target overlap and stack their labels (validator check V8 warns).
3. **Every branching exclusive gateway gets a `default` flow, and every decision gets an explicit condition.** When every branch completes or approves (e.g. approve/decline only), point the default back to the deciding user task: the item stays with a person and nothing ends by accident. A non-default flow without a condition is dead. If no condition matches and there is no default, the token stalls silently. Point the default at the safest branch: usually the one that keeps the item with a human, never one that completes or approves. For data gateways (thresholds, bands), condition every branch and default to the branch that **requires more approval**.
4. **jsonLogic only sees `lastUserDecision` and `workflow.*`.** For process variables such as `currentSignatory`, use `transitionConditionType="javascript"` (`return Boolean(x)`).
5. **Join parallel branches before any top-level end event.** End side branches of **non-interrupting** boundary events implicitly: the last node has no outgoing flow and there is no end event.
6. **Every user task, and every start event with a form, has at least one decision.** Decision uids are 21-char nanoids generated by `build.mjs`. When updating an existing definition, keep the existing uids: running instances and code reference them.
7. **Service tasks are identified by C# full type name plus configurable module name.** The class must exist (or be generated) and be registered.
8. **Every flow node has a shape and every flow an edge.** Malformed DI fails the schema, and the workflow cannot start.

## 3. Choosing a send-back strategy

Decide per return path and record the choice in the process design.

| Use **engine send-back** (`sendBack.allowByAssignee=true` on the sending task; `allowToThisTask` on the targets) when | Use a **manual loop** (decision → gateway → service task(s) → earlier task) when |
|---|---|
| A simple correction loop: return to an earlier fixed step and redo it | The loop must re-evaluate a dynamic approver list (`Get Next Approver`) |
| The user chooses the target step at run time | Status, sub-status or the execution log must change on return |
| No state needs resetting | It must survive **Resubmit**: the engine send-back target is not persisted (evidence §5.1) |
| | Already-completed work must be skipped on rework (a service task sets flags) |

Every production approval workflow uses manual loops (`submission-wf-definition-main-process-v1`). Engine send-back's `allowSendBackToTasks`, `allowSendBackToPreviousTask` and `sendBackToLastActor` are saved but never read, so don't rely on them.

## 4. Decisions routed in BPMN vs handled in code

Some actions end or alter the workflow outside the diagram:
- Production **Decline** cancels the workflow from the manager (`ApprovalWorkflowManagerBase.cs:282-288`).
- **Withdraw** and **Retract** are app-service actions (`IApprovalWorkflowActions`).
- **Refer** emits a message (`EmitMessageAsync("referralAdded")`) that a non-interrupting message boundary event catches.

For each decision, the process design states one of:
- `routed`: it gets a gateway flow (the default choice);
- `handledIn: code`: the C# that handles it must be generated or exist. Pass its alias to `validate.mjs --code-handled`.

Never leave a decision unrouted without saying which.

## 5. Choosing assignees

The right assignee type depends on the process. Take it from the CRS or the developer's context; ask when unclear.

| Situation | Assignee | Spec |
|---|---|---|
| The person who started the workflow (draft, rework, upload) | initiator | `{"type":"initiator"}` |
| A person decided at run time (next signatory, the claimant's supervisor, the referral target) | workflow property, or expression over a process variable | `{"type":"workflowProperty","propertyPath":"model.supervisor"}` (must resolve to a Person), or `"assigneeExpression":"return assigneesBuilder.addPerson(currentSignatory.personId).build();"` |
| A team, registry or office | role | `{"type":"role","roleId":"<ShaRole GUID>"}` |
| An organisational post | position | `{"type":"position","positionId":"<GUID>"}` |
| A fixed named person (rare) | person | `{"type":"person","personId":"<GUID>"}` |

- **Full rules, semantics and the matrix: [task-assignment.md](task-assignment.md).** In short:
  - Nobody resolved means a silent stall, so design a fallback.
  - Several assignees means any one of them; "all must act" needs multi-instance.
  - Reassignment is UI-only; delegation does not exist.
- Role, position and person ids are environment-specific GUIDs, and importing a configuration package can create new ids. **Resolve roles by name at run time** with an extension method on the workflow instance (task-assignment.md §4.1) instead of putting GUIDs in the BPMN. Static ids only when the developer supplies them for a single environment. Otherwise emit `<ROLE:Name>` placeholders, listed in the generation report. A placeholder on a task resolved at process start makes **every start fail** (the engine loads static assignees of top-level, non-multi-instance tasks without `explicitUidExpression` into the progress indicator when an instance starts; `wf/WorkflowHelper.cs` `CreateProgressIndicatorItemsAsync`), so C3 fails it: **never deploy a schema with placeholders**. **Never invent GUIDs.**
- Multi-instance user tasks also need `explicitUidExpression` so each instance is distinct, and it must be **unique across tasks**. The engine finds an existing task by explicit id alone, so prefix it with the task alias: `return 'approve:' + String(item.id);` (check C10). If application code parses the explicit uid (for example an app service that splits it on `:` to find the item), the uid must follow the format that code expects: search the consumers before choosing one.

## 6. Statuses and the progress indicator

- **Main status** (draft, submitted, approved…): set by a service task, the production pattern (`UpdateStatusServiceTask`).
- **Sub-status** (the stage the item is in): set with `status: {newStatus: N}` on a flow (`updateStatus`). The process needs `subStatusRefList`. **Use the name the backend registered:** a C# enum `[ReferenceList("My.Module", "Status")]` is registered as `My.Module.Status` (module-prefixed) on 0.43 (engine-evidence E13). Confirm before building with `GET /api/services/app/ReferenceList/GetByName?module=<M>&name=<N>`, then deploy and check `workflow_definitions.sub_status_ref_list_name`. A wrong name deploys without error, and the statuses then show as raw numbers. Enum reference lists need no migration, only a backend restart.
- **Every end state sets its final status explicitly.** If the entity has no status property or the ref list lacks the needed values, do not invent one: list it in design §11 as a domain prerequisite (hand off to `domain-model` / `shesha-workflow`), and offer end-event names only as the fallback, saying what reporting loses. Legacy defects included declines setting "Approved" and processes never setting a final status.
- **Progress indicator:** user tasks show by default. `sortOrder` is generated in step order. `progress.trigger` is the engine's `inclusionTrigger`: `processStart` (engine default) lists the task on the indicator from the first moment but resolves its assignees, including assignee expressions, when every instance starts, so a failing or slow expression blocks the start; `taskStart` adds the task only when reached and skips that resolution. The generator keeps `processStart`, except that a task with an `assigneeExpression` defaults to `taskStart`. Set `taskStart` explicitly for any other task whose static assignee may not exist at start. `validate.mjs` C3 warns on a `processStart` task with an assignee expression.

## 7. Variables and expressions

| Where | Can see |
|---|---|
| jsonLogic | `lastUserDecision`, `workflow.*` (camelCase path, e.g. `workflow.model.estimatedCost`) |
| JS conditions | process variables, `workflow`, `workflowPath.<alias>.{isCompleted,isActive,decisionTaken}` |
| Script task | the above, plus `execution.setVariable(name, value)` |
| Assignee expression | process variables, `workflow`, `assigneesBuilder` (`addInitiator`, `addPerson(id)`, `addRole(id)`, `addPosition(id)`, `build`) |
| Service task C# | `context.WorkflowInstance`, `context.Arguments`, `context.Pvc[name]` (read/write process variables), `context.IsResubmit` |

**A C# object is only persisted in a process variable if its type is `[Serializable]`** (or `JObject`, `ExpandoObject`, or an array of those).
- Anything else is saved as `type="Null"`: the value is lost at the next step, and the instance state can fail to reload ("Failed to load workflow instance state").
- `List<T>` and `Dictionary<,>` are `[Serializable]`, but their element type must be too.
- **A top-level list survives only one save.** It reloads as a `JArray`, which is not persistable, and is saved as `Null` next time. Wrap lists in a `[Serializable]` object (`UnitsEnvelope { Items }`), which reloads as a `JObject` (§10.10 E3).
- Source: `Shesha.BpmnEngine/State/ProcessVariableBase.cs` (`GetVariableType` / `IsSerializableObject`). Production follows this: pd-approvals `RoutingItemDto` is `[Serializable]`.
- So **mark every DTO stored with `context.Pvc[...]`, `UpdatePvcAction` or a multi-instance collection `[Serializable]`.** Verified by execution: a per-item DTO without it became `unit type="Null"`, and the next completion failed.

**Object variables written from C# are not JavaScript values** (verified by execution, 2026-11-24).
- Variables set with `context.Pvc[...] = <C# object>` reach JS as CLR objects while still in memory (same run). After a reload they are deserialised JSON: Newtonsoft `JArray`/`JObject`, because `VariableTypes.Object` uses `JsonConvert.DeserializeObject` (engine-evidence §10.5).
- So in conditions and expressions:
  - never use `Array.isArray(x)` or `x.length` on such a variable: both CLR lists and `JArray` expose **`Count`**. Use `return x != null && x.Count > 0;`.
  - prefer primitives (`bool`, `string`, numbers) for anything a gateway reads, e.g. a service task sets `context.Pvc["hasUnits"] = units.Count > 0;`.
- In C#, read an object variable defensively. The same variable can be the original DTO (PascalCase when re-serialised) or `JObject` (camelCase), so use `JObject.FromObject(v).GetValue("id", StringComparison.OrdinalIgnoreCase)` or `.ToObject<T>()`.
- Test any expression that reads an object variable after a reload with `walk.mjs`: a static check cannot prove it.
