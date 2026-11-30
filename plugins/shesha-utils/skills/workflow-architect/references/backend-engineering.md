# Backend engineering: making the workflow executable

The BPMN is half of a workflow. This file covers what the backend must provide, where it goes (decided from the repository's own conventions), and what is delegated. Evidence for engine behaviour: [engine-evidence.md](engine-evidence.md) §10.

## Contents
1. Classes and schema delivery
2. The BPMN ↔ C# contract
3. Custom actions (logic around a user task): patterns A, B, C
4. Triggers and event handlers
5. Condition calculations
6. Service tasks
7. Assignment resolution
8. Messages, cancel, resubmit
9. Backend implementation inventory
10. Delegation and build

**First step, always:** run `node scripts/discover.mjs <backend-root> --json <tmp>/discover.json`. It lists what exists and which completion pattern the repository uses. Reuse before creating. Read the callers before changing anything. Never duplicate business logic that a manager already has.

## 1. Classes and schema delivery

- `WorkflowDefinition` (BPMN in `WorkflowSchema`) and `WorkflowInstanceWithTypedDefinition<TWfDef>` (one type parameter). The definition binds to the instance through an overridden `CreateInstance()`, which usually also sets `RefNumber = AssignReferenceNumber()` and builds the `Model`.
- **Is the workflow engine referenced at all?** Check the module `.csproj` files for `Shesha.Workflow` / `Shesha.Enterprise` package references, and `DependsOn(typeof(SheshaWorkflowModule))`. If they are absent, adding the engine to the solution is an **architecture decision: an approval trigger**. List it in design §11, with the packages, the module dependency, and the workflow tables migration from `shesha-workflow`.
- **How a portal start gets its item.** "Create New" starts the workflow with no data. If `CreateInstance()` does not create the item (`discover.mjs` flags it), the instance has no `Model`. The design must then:
  - assign the first task to the **initiator**, not `model.*`;
  - create or link the item in a first service task, for example `CreateDraftReportServiceTask` (if `Model == null`, create the item with the initiator as capturer and save the instance).

  `assignments.mjs --discover` FAILs a first task assigned through `model.*` in that case. A workflow started from code can pass the item as Start data (`{ model: { id } }`).
- **Task forms that edit the item** need `[CascadeUpdateRules(canCreate: false, canUpdate: true)]` on the instance's `Model` (form-orchestration.md §2).
- **Class resolution:**
  - exactly one subclass, one in the requested module, or the one the existing definition names → use it;
  - several → ask;
  - none → new classes and workflow tables. **Delegate the scaffolding to `shesha-workflow`**, giving it the class names, the discriminator, the `Model` type and the module.

Example (production shape):

```csharp
[DiscriminatorValue("sundry-payments")]
[JoinedProperty("SundryPayment_SundryPaymentWorkflowDefinitions")]
public class SundryPaymentWorkflowDefinition : WorkflowDefinition
{
    public override WorkflowInstance CreateInstance() =>
        new SundryPaymentWorkflow { WorkflowDefinition = this, RefNumber = AssignReferenceNumber(), Model = new SundryPayment() };
}
[JoinedProperty("SundryPayment_SundryPaymentWorkflows")]
[Prefix(UsePrefixes = false)]
[Entity(TypeShortAlias = "Boxfusion.SundryPayment.Domain.SundryPaymentWorkflows")]
public class SundryPaymentWorkflow : WorkflowInstanceWithTypedDefinition<SundryPaymentWorkflowDefinition>
{
    public virtual SundryPayment Model { get; set; }
}
```

`workflow.model.*` in conditions resolves through `Model`, in camelCase.

- **Schema delivery:** the local backend through `scripts/backend.mjs`:
  - new: `create`;
  - existing: `new-version` → `update-schema` (Draft) → `publish` on approval.

  For distribution, export the configuration package from the admin portal after publishing. Packages embed `<Module>\workflow-definition\<name>.json` (field `WorkflowSchema`) in `<Module>.Application/ConfigMigrations/*.shaconfig`. Never hand-craft package JSON for an existing definition.
- **Raw routes** (reference; `backend.mjs` wraps them):
  - `SheshaWorkflow/WorkflowDefinition/` `GetAll | Get?id= | GetByName | Create | UpdateSchema (PUT) | ValidateSchema?id=` (POST, empty body, `Content-Length: 0`);
  - versions: `app/ConfigurationItem/CreateNewVersion {id}` and `UpdateStatus {filter, status}`.

  `ValidateSchema` does not resolve service-task classes.

## 2. The BPMN ↔ C# contract

These names must match exactly. Workflow Architect owns them: they are written into the design (§4, §11) and passed to every delegate.

| BPMN | C# usage | Example |
|---|---|---|
| user task `alias` | constants, `workflowPath.<alias>`, completion by task | `FilingTaskAlias = "filing"` |
| decision `alias` / `uid` | `CompleteUserTaskAsync(todo, "<alias>")` (A); form scripts complete by uid (C) | `"submit"`, `"approve"`, `"sendBack"` |
| `serviceTaskIdentifier name` + `module` | full class name + configurable module of its assembly | `Boxfusion.SaGov.Submissions.Application.Services.Workflows.Submissions.NextSignatoryServiceTask` |
| `serviceTaskArguments` JSON | deserialised into `TArgs` (camelCase JSON) | `{"variableName":"currentSignatory"}` |
| process variables | `context.Pvc["name"]`; JS globals | `currentSignatory`, `submitOk` |
| message `name` / name expression | `EmitMessageAsync(new EmitMessageArgs { MessageName = ..., UpdatePvcAction = v => v["x"] = dto })` | `"referralAdded"`, `"referralAdded:" + unitId` |
| expression helpers | `public static T M(this <Instance or WorkflowInstance> w, ...)`, auto-registered in JS | `workflow.GetOcpolRoleId("M&E Officer")` |
| form `module/name` + `userTaskUid` | form configuration (`userTaskContext` component) | element id of the task |

## 3. Custom actions: logic around a user task

The framework has **no hook before task completion**. The only hooks are:
- `CompleteUserTaskArgs.DataBinding`, when your code calls `IProcessDomainService.CompleteUserTaskAsync`;
- `UserTaskCompletedEventData`, raised after completion.

Repositories use three patterns. `discover.mjs` reports which ones are in use: **follow the repository**.

| Pattern | Shape | Use when | Production example |
|---|---|---|---|
| **A: action endpoint** | the form calls `<X>WorkflowAppService.<Action>`, which calls a manager. The manager **validates** (throws `UserFriendlyException` / validation results), **updates entities**, then calls `CompleteUserTaskAsync(todo, decisionAlias, comments)`, or `CancelWorkflowAsync` for a decline handled in code | the decision must be validated or enriched **before** the task completes; actions outside the diagram (withdraw, refer, extension, take ownership with data) | pd-approvals `ApprovalWorkflowManagerBase.ProcessStepActionAsync`: load → guard → validate → update approver → complete or cancel → progress |
| **B: service task after the decision** | the form completes the task generically; the next element is a service task that calls a manager and writes the result to a process variable; a JS gateway routes on it | in-flow business operations and calculations after a decision; validation failures become a routed outcome (`submitOk = false` → back to the task) | GPOtp `SubmitSectionServiceTask`: `errors = await manager.SubmitAsync(id); context.Pvc["submitOk"] = errors.Count == 0` → gateway `return Boolean(submitOk);` |
| **C: form script** | the form script calls `Process/UserTaskDetails` then `Process/UserTaskComplete` with a decision uid; data is saved through dynamic CRUD | simple tasks with no server-side rule | pd-ExpenseClaims task forms |

**Defaults when the repository has no precedent** (developer decision):
- **B** for in-flow logic;
- **A** only for validation that must run before completion, or for actions outside the diagram;
- **C** only for trivial tasks.

The design states the pattern per task (design §10/§11).

Pattern A template (manager method; the app service only delegates):

```csharp
public async Task ApproveAsync(Guid todoId, ApproveInput input)
{
    var todo = await _todoRepo.GetAsync(todoId);                       // 1 load
    var wf = (PaymentWorkflow)todo.WorkflowTask.WorkflowInstance;
    if (wf.Model.Status != RefListPaymentStatus.Submitted)            // 2 guard
        throw new UserFriendlyException("This payment is no longer awaiting approval.");
    await _rules.ValidateApprovalAsync(wf.Model, input);              // 3 validate (throws)
    wf.Model.ApprovedAmount = input.Amount;                           // 4 update entities
    await _paymentRepo.UpdateAsync(wf.Model);
    await CompleteUserTaskAsync(todo, "approve", input.Comments);     // 5 complete (alias → uid via UserTaskDecision)
}
```

Keep the order: validate, update, then complete, in one unit of work, so a failed completion rolls back the update. Resolve the decision uid from the alias (`UserTaskDecision` by task configuration + alias), never hard-code it.

## 4. Triggers and event handlers

- **No built-in triggers.** Starts are code:
  - `IProcessDomainService.StartByNameAsync<TDef, TInstance>(new WorkflowDefinitionIdentifier(module, name), async wf => { wf.Model = item; wf.Subject = ...; })`, from a manager called by an app service, a scheduled job, or an event handler;
  - or a start-event form, or the Start API.
- **Start by name isolates definitions.** The definition is chosen by module and name, so several definitions can share one definition/instance class pair. A new workflow over the same Model normally needs a new definition, not a new class pair: reuse the existing pair and add classes only when the Model, `CreateInstance()` or the instance properties genuinely differ.
- Convention: **commit entity changes in a `RequiresNew` unit of work before starting**, because the engine starts the instance in its own unit of work.
- Event-driven starts (entity created or changed → start): design the event, the condition and the start call. **Delegate the handler to `shesha-domain-events`.** Guard against double starts (the item already has an active instance).
- **Reacting to workflow events:**
  - `IAsyncEventHandler<UserTaskCompletedEventData>` (after completion; not raised during resubmit replays);
  - `UserTaskAssignedEventData`;
  - entity events on `WorkflowTask` / `WorkflowExecutionLogItem`.

  Status changes made by the engine (`updateStatus` on flows, workflow status) use HQL and raise **no** entity events: do not build handlers that rely on them.
- Handler errors should be caught and logged when the handler is secondary (notifications), so that a notification failure never blocks the workflow.

## 5. Condition calculations

| Can the condition be expressed with… | Use |
|---|---|
| the user's decision | jsonLogic on `lastUserDecision` (decision uid) |
| fields on the item (`workflow.model.amount > 5000000`) | jsonLogic or JS on `workflow.*` |
| a value computed by business logic (budget available, policy check, approver exists, threshold from settings) | **backend calculation** |

Backend calculations come in two forms:
- **Service task → process variable → JS gateway:** pattern B, `context.Pvc["withinBudget"] = ...` then `return Boolean(withinBudget);`. Use it when the value must be computed once and kept (auditable), or when the calculation has side effects.
- **Expression helper:** a static extension method on the workflow instance type, auto-registered in JS: `return workflow.IsWithinBudget();`. Use it for a pure, cheap lookup. It runs every time the condition is evaluated.

Execution-verified rules for variables (engine-evidence §10.10):
- `[Serializable]` DTOs only.
- Wrap lists in a `[Serializable]` envelope object: a top-level list reloads as `JArray` and is then saved as `Null`.
- Gateways read primitives.
- Never `Array.isArray` on C# collections.
- `String(x)` for reloaded values.

Process-variable booleans can come back as strings after state persistence: compare robustly (`Boolean(x) && x !== "false"`) or store explicit values. The production `UpdateStatusServiceTask` has an `IsSet()` helper for this.

## 6. Service tasks

- Base classes (`Shesha.Workflow.Tasks`): `AsyncServiceTask<TWorkflow>` and `AsyncServiceTask<TWorkflow, TArgs>` (`TArgs : class, new()`); sync variants exist.
- Resolution: the engine resolves the class by full type name and configurable module, then from IoC, so it must be registered: `ITransientDependency`, or the bootstrapper.
- Attributes: `[Display(Name = "...")]`, and optionally `[ServiceTaskArguments("<form>")]` for the designer's argument editor.
- **Errors propagate and roll back:** an exception fails the start or complete call that triggered it, and the whole step rolls back, so the previous task stays open with its assignee. There is no incident record or auto-suspend. **The user does not see your message.** The engine invokes tasks by reflection, so even a `UserFriendlyException` reaches the portal as HTTP 500 "Task execution failed … (Exception has been thrown by the target of an invocation.)" (engine-evidence E10/E12). Still throw `UserFriendlyException` with a business message for rule failures, because it is what the log shows. When the user must read the reason, also validate in the submitting form or in a pattern-A action. Catch and log only where a failure must not block the flow (notifications).
- **Null-safe model access:** service tasks read the item (`Model.Traveller.Email`…). The API walk sends only the data you put in the scenario, so a reference the forms normally set can be null there. List each service task's model reads in the design (§11) and seed or send them (environment-and-test-data §4).
- **`context.IsResubmit`:** true during resubmit replays. Every task with side effects (creating records, cancelling referrals, notifying) must decide what to do on replay.
- **Process variables:**
  - every DTO written to `context.Pvc[...]` (or by `UpdatePvcAction`, or used as a multi-instance collection element) must be **`[Serializable]`**, otherwise the engine persists it as `Null`;
  - read object variables defensively (DTO in the same run, `JObject` after a reload);
  - gateways should read primitives.

  See [shesha-engine-rules.md](shesha-engine-rules.md) §7.
- **Thin task, logic in the manager:** the task calls a manager method (testable, reusable by pattern A).
- Reuse first: `discover.mjs` lists the module's tasks and shared bases (`GetNextApproverServiceTaskBase`, `UpdateExecutionLogServiceTaskBase` in Shesha.Approvals).
- Scaffolding templates: `shesha-workflow`. Workflow Architect fills in the body and contract.

```csharp
[Display(Name = "Check Budget")]
public class CheckBudgetServiceTask : AsyncServiceTask<PaymentWorkflow>, ITransientDependency
{
    private readonly PaymentManager _manager;
    public CheckBudgetServiceTask(PaymentManager manager) => _manager = manager;
    public override async Task RunAsync(ServiceTaskExecutionContext<PaymentWorkflow> context)
    {
        var model = context.WorkflowInstance.Model ?? throw new InvalidOperationException("Workflow has no payment.");
        context.Pvc["withinBudget"] = await _manager.IsWithinBudgetAsync(model);
    }
}
```

## 7. Assignment resolution

See [task-assignment.md](task-assignment.md):
- roles by name through an extension method;
- relationship walks (supervisor, head of department) in an extension method or a service task variable;
- a fallback guard before every dynamic task.

Check the framework mechanisms first. Write code only for resolution the BPMN cannot express.

## 8. Messages, cancel, resubmit

| Need | Call |
|---|---|
| Event during an open task (referral, extension) | `ProcessService.EmitMessageAsync(new EmitMessageArgs { WorkflowInstanceId, MessageName, UpdatePvcAction = v => v["referralItem"] = dto })`. **Inside a per-item scope, the name must be per item** (C9). |
| Close an open side task | `IProcessDomainService.TerminateUserTaskAsync(workflowTask)` (find it by explicit id) |
| End the workflow from an action | `IWorkflowHelper.CancelWorkflowAsync(instance, comment)`, then set the final status. The decision is `handledIn: code` in the BPMN. |
| Resubmit or move to the latest version | `IWorkflowHelper.ResubmitWorkflowAsync(instance, comment, options)` ([versioning-and-impact.md](versioning-and-impact.md) §4) |
| Suspend or resume | `IWorkflowHelper.SuspendWorkflowAsync` / `ResumeWorkflowAsync` |

## 9. Backend implementation inventory (design §11)

| Requirement | Category | Existing implementation (path) | Proposed implementation (location, pattern) | Action (reuse / modify / create) | Delegate |
|---|---|---|---|---|---|
| Validate approval amount before approving | custom action | — | `PaymentWorkflowManager.ApproveAsync` + `PaymentWorkflowAppService.Approve` (A) | create | — |
| Start on submission | trigger | `PaymentAppService.SubmitAsync` | call `StartByNameAsync` after commit | modify (approved) | — |
| Within budget? | condition calculation | `BudgetManager.GetAvailableAsync` | `CheckBudgetServiceTask` → `withinBudget` (B) | create | `shesha-workflow` scaffold |
| Finance role | assignment | `GetFinRoleId` | reuse | reuse | — |

Locations follow the repository: where `discover.mjs` shows existing managers, app services and service tasks. When there is no precedent:
- managers in `<Module>.Domain/.../<Name>Workflows/`;
- app services and service tasks in `<Module>.Application/Services/Workflows/<Name>/`.

## 10. Delegation and build

Delegates are skills from the installed plugin list. **If a delegate is not installed** (check the session's skill list), implement its part in the repository's own pattern, following that skill's conventions as far as they are known, and say so in the report.

| Work | Delegate | Workflow Architect gives |
|---|---|---|
| Definition/instance classes, manager, service-task scaffolding, workflow table migrations | `shesha-workflow` | names, discriminator, Model, module, task names + args |
| Entities, reference-list values, migrations | `domain-model` | the prerequisites list |
| App services, DTOs | follow the repo; `shesha-app-layer` conventions when present | endpoint names, inputs, the manager method to call |
| Event-driven start handler | `shesha-domain-events` | event, condition, start call |
| Notification types and templates | `shesha-notifications` | when, to whom, content |

After implementation, in the branch or worktree:
1. `dotnet build` the solution: 0 errors, and no new warnings in touched projects.
2. Run the repository's tests.
3. Check the contract: every BPMN `serviceTaskIdentifier` exists in `discover.mjs` output, args property names match, and every alias and message name used in C# appears in the BPMN.

Never modify existing code without reading its callers. Changes to existing behaviour are approval triggers.
