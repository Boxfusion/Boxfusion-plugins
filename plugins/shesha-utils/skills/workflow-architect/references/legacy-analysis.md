# Legacy analysis (Migration scenario)

Legacy WWF behaviour is split between the `.xaml` (the shape) and C# (most of the rules). An analysis that reads only the XAML misses most of them. In SmartGov eReports, for example, the XAML only branches on values a controller computed before resuming the bookmark.

## Contents
1. Read the XAML
2. Find the rules in C# (search recipe)
3. Map the legacy domain to the new domain
4. Map WWF constructs to Shesha BPMN
5. Migration report (template)

The legacy repository location comes from `legacyRepo` in project settings, or ask. Family index: [legacy-catalogue.md](legacy-catalogue.md), then the family's card in `legacy-cards-*.md`. Business patterns and pitfalls: [legacy-patterns.md](legacy-patterns.md).

## 1. Read the XAML

```bash
node scripts/xaml-inventory.mjs <Process>.xaml --rules [--json <tmp>/legacy.inventory.json]
```

It lists:
- human steps (named from `DisplayName`, `ActionText`, `ActionType` or `BookmarkName`), their assignee expression, and the routes after each;
- service activities;
- parallel loops (`ParallelForEach` → *per item*);
- every decision condition, switch, task setting (`BookmarkName`, `ActionType`, `DueDate`, `CheckpointDate`) and helper call (`Assign x = SomeHelper.Method(...)`);
- issues, including the C# helpers the routing depends on, the response fields read by decisions, and assignees stored in database configuration (`ConfigurationUid`).

`compare.mjs <Process>.xaml <generated>.bpmn --coverage --reconcile reconcile.json` runs the coverage gate against it. In the reconciliation, `"<step>.*"` excludes all outcomes of a step.

## 2. Find the rules in C#

Run these in the legacy module and read the code around every hit. Record each rule in the requirement register as `IMPL <path:line>`.

| Look for | Grep / location | What it holds |
|---|---|---|
| Entity ↔ XAML binding | `\[WorkflowDefinition\("<Process>"\)` | which item the process runs on |
| Module activities | `grep -oE "<[a-z0-9]+:[A-Za-z0-9_]+" X.xaml \| sort \| uniq -c`; prefixes other than the framework's (`ssw`, `bgw`) → `Services/WWF/Activities/*.cs`, `: (CodeActivity\|NativeActivity\|AsyncCodeActivity)` | business operations inside the flow (apply leave, release credits, sync payroll) |
| Helpers called from expressions | names from `xaml-inventory.mjs` issues; `*ProcessHelper*`, `*AssigneesHelper*`, `*WorkflowHelper*` | stakeholder lists, `Allow*` flags, due dates, state per item, submitter changes |
| **Response contract** | `: GovflowHumanResponse` (the module's `*Response` class) | every field a decision reads: escalate flags, next-role ids, refer-back types |
| **Action handlers before resume** | `ResumeWorkflow\(\|InitiateGovflowProcess\|RestartGovflowProcess\|_workflowHost\.(Complete\|Reassign)` in `Controllers/`, `Services/`; read what runs before each (`GetResponse`, `ModelState.AddModelError`, `SetParam`, `.Status =`) | the **hidden routing engine**: next reviewer, escalation, refer-back targets, validation, actions that never resume the bookmark (hold, extension, reassign, resolve) |
| Action availability | `*ActModel.cs` (`SetAvailableActions`, `Can*`) | which buttons a user gets in which state |
| Assignee resolvers | `AssigneeResolver`, `GovflowAssignee\.`, `WorkflowRoleCollection`, `GetClosestChain\|SupervisorRole\|GetRecommender\|GetApprover\|GetMostSeniorRole\|ActiveAppointment` | who acts: posts, workflow roles, supervisor chains, vacancy skipping |
| SLA | `BusinessCalendar\|AddBusinessDays\|SlaPeriod\|Days.*Respond`, `*Settings.cs` | due and checkpoint dates, working days, per-type periods |
| Event handlers | `ModuleWorkflowEventHandlerBase\|IWorkflowEventHandler` | notifications by action type; **side effects** (e.g. changing `SubmittedBy`) |
| Resubmit and replay | `: IResubmitter\|ISkipWorkflowTaskProvider` | what is skipped or replayed on resubmit |
| Notifications | `NotificationEvents\|SendItemNotification` | who is told what, when |
| Jobs | `Jobs/`, `DoExecute` | scheduled reminders, SMS, escalations |
| Statuses | `RefList*`, `*ActionType*`, `SubStatus`, `UpdateItemStatus*` values in the XAML | lifecycle and reporting statuses |
| Older engine (G1) | `\[GvflwWorkflow\]\|WorkflowBase<\|ManualStepBase<\|WorkflowFactory.GetWorkflow<`, module `Workflow/` folder | earlier rule versions; check whether still called before trusting |
| DB-stored configuration | `ConfigurationUid` on activities | assignees and settings kept in the legacy database; ask for them (the XAML cannot show them) |

## 3. Map the legacy domain to the new domain

| Legacy entity / property / ref list | New equivalent | Status (same / renamed / changed / missing) | Consequence |
|---|---|---|---|

Cover:
- the item entity and its process configuration (type, template);
- per-item children (stakeholders, units, signatories);
- people and organisation links;
- statuses and sub-statuses (value by value);
- comments and responses;
- parameters stored in property bags (`SetParam`);
- committees, recommendations and tracking.

A missing equivalent becomes a domain prerequisite (delegate to `domain-model`) or a scope question. Never invent the new model.

## 4. Map WWF constructs to Shesha BPMN

| WWF | Shesha BPMN |
|---|---|
| Human activity with a bookmark | user task (form, assignee, decisions) |
| Response fields computed in the controller before resume (`EscalateToNext`, `ReviewRoleId`) | routing computed in a **service task after the decision**, written to a process variable, read by a JS gateway (pattern B); or validation in an action endpoint before completion (pattern A). See [backend-engineering.md](backend-engineering.md). |
| `FlowDecision` on a response field | exclusive gateway on `lastUserDecision` (when it is the user's choice) or on a process variable (when computed) |
| `ParallelForEach` with a nested flowchart | multi-instance subprocess, `explicitUidExpression` per item, per-item message names (C9) |
| `Assign x = Helper.Method()` | service task writing a process variable, or an expression helper (extension method on the workflow instance) |
| Code activities (`ApplyLeaveActivity`) | service tasks calling the same domain logic (reuse or port the manager method) |
| `UpdateItemStatus*` / `UpdateItemSubStatus` | status service task; sub-status via `status.newStatus` on a flow |
| Assignee helpers / resolvers | expression assignee + extension method or a service task variable ([task-assignment.md](task-assignment.md)) |
| `DueDate` / `CheckpointDate` helpers | user-task SLA settings or a timer calculator (`TimerEventCalculator`) |
| Refer-back types (back to commenter, SED, final review) | manual loops via service task + gateway (engine send-back is not persisted on resubmit) |
| Actions without resume (hold, extension, reassign) | app-service actions; message boundary events (extension, referral); framework reassign (UI-only) |
| Event-handler notifications | `sendTask`, user-task notification settings, or a `UserTaskCompletedEventData` / `UserTaskAssignedEventData` handler |
| Event-handler side effects | an explicit service task in the flow, made visible in the design |
| Resubmitter / skip providers | `IsResubmit` handling in service tasks; resubmit-with-latest for version moves |
| DB-stored activity configuration | design decisions: ask, then express in BPMN (assignee, SLA) |

## 5. Migration report (template)

Produce it before the design and attach it to design §0.

```markdown
# <Process> migration report (<date>)
## 1. Scope and sources
Legacy files read (XAML, C# with paths); new domain module; approved changes received.

## 2. Legacy behaviour
- Steps and routing (xaml-inventory summary)
- Rules found in C#: | Rule | Where (path:line) | Kind (routing / assignment / SLA / validation / side effect / notification) |

## 3. Domain mapping
<table from §3>

## 4. Rule-by-rule disposition
| Legacy rule / step | Disposition (reuse / adapt / redesign / remove) | Why (tag: DEC / RULE / technical) | New implementation |

## 5. Framework incompatibilities and required changes
| Legacy construct | Problem | Shesha approach |

## 6. Discrepancies with supplied requirements
| Legacy does | Requirement says | Recommended ruling | Question |

## 7. Domain prerequisites
## 8. Open questions (blocking first)
```

Default disposition is **reuse or adapt**, preserving behaviour. **Remove** needs a `DEC` or a technical reason. Known legacy defects (wrong final statuses, unused flags) are listed as defects, not preserved.
