# Task assignment: mechanisms, semantics, matrix

Every user task gets an assignment **rule** from a source (CRS, legacy code, existing workflow, a developer or business decision), then a **mechanism** that implements it. Never choose a mechanism first. Evidence for every statement below is in [engine-evidence.md](engine-evidence.md) §10.

## Contents
1. Mechanisms the engine supports
2. Runtime semantics that change the design
3. Choosing the mechanism from the rule
4. Patterns (role by name, chains, per-item, fallback)
5. Decomposing a natural-language rule
6. Task Assignment Matrix
7. Checks

## 1. Mechanisms

`<Shesha:userTaskAssignees>` holds either static assignees or one JS expression (`useExpression="true"`).

| Mechanism | BPMN | Resolves to | Use for |
|---|---|---|---|
| initiator | `userTaskInitiatorAssignee` | `workflow.SubmittedBy` (null if the instance has no initiator) | draft, rework, upload by the person who started it |
| workflow property | `userTaskWorkflowPropertyAssignee propertyPath="model.claimant"` | a `Person` reached by reflection from the instance; anything else resolves to nobody | a person stored on the item (claimant, owner) |
| role | `userTaskRoleAssignee roleId` | every person appointed to the `ShaRole` (`ShaRoleAppointedPerson`) | a team or registry, where any member may act |
| position | `userTaskPositionAssignee positionId` | the person or people with an **active** `PositionAppointment` (Shesha.Enterprise) | an organisational post (HOD, Finance Manager) |
| person | `userTaskPersonAssignee personId` | that person | rare: a fixed named individual |
| expression | `assigneesBuilder.addPerson(id) / addRole(id) / addPosition(id) / addInitiator()` then `.build()` | any mix, computed at run time from process variables, `workflow`, and C# extension methods | everything dynamic: next signatory, the unit's administrator, role by name, lists |

Production usage across the consumer repos: expression ≈30, initiator 11, role 6 (all one hard-coded id), workflow property 2, static person and position 0. Dynamic rules are the norm.

## 2. Runtime semantics

| Fact | Consequence |
|---|---|
| **Nobody resolved → no error.** The task becomes active with zero todos and the instance waits forever. Static ids that are not GUIDs, or point at missing records, are skipped silently. | Every task's matrix row has a **fallback**, implemented *before* the task: a guard (resolver or service task) that throws a `UserFriendlyException` naming the missing person/post, or routes to a fallback assignee. `validate.mjs`/`assignments.mjs` flag tasks that can resolve to nobody. |
| **At start, the assignees of top-level, non-multi-instance tasks without `explicitUidExpression` are resolved** for the progress indicator, **assignee expressions included** (engine-evidence E11). The expression runs before any task data exists (the Model is still empty), and an exception there means **no instance can start**. A non-GUID static id has the same effect. | Never deploy placeholders (C3). **Assignee helpers never throw for missing business data:** they return nothing (an empty string or list) when the data is not there yet. The "fail visibly" check goes in a guard service task placed just before the task (§4.4). A helper may throw only for configuration that must exist at start, such as a role missing by name (§4.1). A task with `progress.trigger: "taskStart"` is not resolved at start (engine-evidence §10). That is an option when the task should appear on the progress indicator only once it is reached. |
| **Several assignees = any one.** Each gets a todo; the first to complete closes the task and removes the others' todos. | "All must approve" → multi-instance user task (`parallel`, `completionCondition` as required), never a list of assignees. |
| **Reassignment settings are display-only.** `allowReassignByAssignee` and `reassignPermission` feed the UI's *can reassign*; the reassign API does not enforce them. Reassigning an inactive task is not implemented. | State reassignment as a UI capability, not a control. If reassignment must be restricted, it needs custom code (report as a risk). |
| **Delegation is not implemented** (an interface exists with no implementation). | Never promise delegation. Record it as a framework limitation in the matrix and the report. |
| Role and position ids are **environment-specific**; importing a configuration package can create new ids (stated in GPOtp's `OcpolReportWorkflowExtensions`). | Resolve roles **by name at run time** (pattern 4.1). Do not hard-code GUIDs in BPMN, including ids found in config packages. |

## 3. Choosing the mechanism from the rule

| The rule says | Mechanism |
|---|---|
| "the person who submitted / the applicant" | initiator, or workflow property when the subject differs from the submitter (`model.applicant`) |
| "any member of <team>" | role, **by name** (4.1) |
| "the holder of <post>" (HOD, CFO, Finance Manager) | position: by name, or reached from the item (4.2) |
| "the <relation> of <thing on the item>" (the unit's administrator, the department's head, the claimant's supervisor) | expression over a variable or extension method that walks the relationship (4.2); the relationship must exist in the domain model, so ask if it does not |
| "each of the listed people must act" | multi-instance user task over the list |
| "whoever is next in the approval route" | service task computes `current<Role>` → expression assignee (P5 in legacy-patterns.md) |
| "a specific person" | person (confirm it really is a fixed individual) |

## 4. Patterns

### 4.1 Role by name (default for roles)

A static C# extension method on the workflow instance type is callable from every BPMN expression, because the engine registers such methods into its JS runtime:

```csharp
public static class <Name>WorkflowExtensions
{
    // Expression: return assigneesBuilder.addRole(workflow.Get<Module>RoleId("Finance Officer")).build();
    public static string Get<Module>RoleId(this WorkflowInstance workflow, string roleName, string? moduleName = null)
    {
        using var repo = IocManager.Instance.ResolveAsDisposable<IRepository<ShaRole, Guid>>();
        var role = repo.Object.GetAll()
            .Where(r => r.Name == roleName && r.VersionStatus == ConfigurationItemVersionStatus.Live
                     && (moduleName == null || (r.Module != null && r.Module.Name == moduleName)))  // client roles often live in the client's module
            .OrderByDescending(r => r.VersionNo).FirstOrDefault();
        return role?.Id.ToString() ?? throw new UserFriendlyException($"The role '{roleName}' is not configured in module {ModuleName}.");
    }
}
```

Reuse an existing helper if the module has one (`discover.mjs` lists extension methods). It throws when the role is missing, so a misconfigured environment fails visibly. The role itself must exist: the design lists it as a configuration prerequisite (the developer creates it, or a config package or migration ships it).

### 4.2 Relationship walks (supervisor, head of department, line manager)

Seen in production:
- `ApproverManagerBase.BuildSupervisoryChainAsync(Position)` walks `Position.SupervisorPost` (pd-approvals).
- `LineManagerResolver.FindLineManagerAsync`: person → active `PositionAppointment` → `SupervisorPost` → appointed person (GPOtp).
- Legacy SmartGov used `OrganisationRole.GetClosestChain(r => r.SupervisorRole, stop)`.

For "head of department" style rules, the closest production pattern is pd-approvals `PositionApproverTypeBehavior` / `SupervisorApproverTypeBehavior`: walk `Position.SupervisorPost` from the person's active appointment, skipping vacant posts, until a post matches the rule (a level, a post type), and fail visibly when none matches.

Resolution goes in C#: an extension method for a single lookup, or a service task that stores the result in a process variable when it is reused or must be checked first. It is consumed by an expression assignee. **There is no "head of department" resolver anywhere.** How a unit names its head (a Position? a person field?) must come from the project's domain model, or from the developer.

### 4.3 Per-item tasks

Multi-instance task or subprocess, with `explicitUidExpression` unique per task (`return 'submitReport:' + String(unit.id);`, check C10).

**Assign from domain data, not from process variables.** Writes inside per-item scopes create per-scope copies, and reloaded values are Newtonsoft objects (engine-evidence §10.10 E4). So read the people through an expression helper that queries the item:

`var b = assigneesBuilder; var ids = workflow.GetUnitPersonIds(String(unit.id), "owner"); if (ids) { ids.split(",").forEach(function (id) { b = b.addPerson(id); }); } return b.build();`

The helper returns comma-separated ids and throws when nobody is configured. Avoid message boundaries inside parallel per-item scopes (C9).

This was verified by execution on eReport v2.

### 4.4 Fallback

Choose one per task and state it in the matrix:
- **fail visibly:** a guard throws before the task, naming what is missing. This is the default. The guard is a **service task on the flow into the task**, not the assignee expression, because expressions also run at instance start (§2). It reuses the helper's selection logic, for example a static `GetApproverIds(model, requesterId)` that both the helper and the guard call. The user sees only a generic "Task execution failed" message (engine-evidence E10/E12), so when the wording matters, also check in the submitting form or a pattern-A action.

```csharp
// Assignee expression: never throws; empty means "nobody yet".
public static string GetApproverIds(this WorkflowInstance workflow) { /* load typed instance; FirstOrDefault; return "" when none */ }
// Guard service task on the incoming flow: fails the previous step instead of opening a task nobody holds.
public class CheckApproverServiceTask : AsyncServiceTask<MyWorkflow>, ITransientDependency {
    public override Task RunAsync(ServiceTaskExecutionContext<MyWorkflow> c) {
        if (MyWorkflowExtensions.GetApproverIds(c.WorkflowInstance.Model, c.WorkflowInstance.SubmittedBy?.Id).Count == 0)
            throw new UserFriendlyException("This request has no approver other than you.");
        return Task.CompletedTask; } }
```
The expression filters out empty ids: `String(workflow.GetApproverIds()).split(',').filter(function (id) { return id; }).forEach(...)`.
- **escalate:** the guard routes to a named fallback (the role's manager, an administrator role).
- **park:** route to an administrator task to assign someone manually.

Never "the task waits unassigned".

## 5. Decomposing a natural-language rule

"Assign to the Head of the department associated with the submission":
1. How does the item reach its department? Find the property path (`model.department`). If there are several candidates, ask.
2. How does the department identify its head? (`Department.Head` Person? a Position? an org-unit manager post?) If the domain does not say, ask; never invent a relationship.
3. Person or Position? A Position survives staff changes; a Person is a snapshot.
4. Mechanism: expression + extension method (`workflow.GetDepartmentHead()`), or a service task storing `departmentHead`.
5. Nobody found (vacant post, no head set): which fallback (4.4)?
6. Unavailable (leave): reassignment is UI-only and delegation does not exist, so say so and ask whether an alternate is needed.

Record the answers in the matrix with their traceability tag (`REQ`/`RULE`/`IMPL`/`DEC`/`ASM`).

## 6. Task Assignment Matrix (design pack section)

| UserTask | Mechanism | Assignment rule (business words) + tag | Assignee source (property path / variable / extension method / role name) | Static or dynamic | Fallback if nobody | Multiple assignees (any-one / each via multi-instance) | Reassignment (UI) / delegation | Backend needed |
|---|---|---|---|---|---|---|---|---|
| Approve Claim | expression: role by name | "any Finance Officer approves" `REQ CRS 4.2` | `GetFinRoleId("Finance Officer")` | dynamic | fail visibly: role missing | any-one | reassign by assignee: no; delegation: not supported | extension method (exists) |

Every row is complete; "n/a" only with a reason.

## 7. Checks

- `node scripts/assignments.mjs <file>.bpmn`: drafts the matrix from the BPMN and flags placeholders, start-resolved static ids, expressions that read variables nothing sets, and tasks with no fallback guard.
- `validate.mjs` C3: placeholders and non-GUID static ids.
- Execution (`walk.mjs`, Implement mode): each task in the tested paths reaches the expected synthetic user.
