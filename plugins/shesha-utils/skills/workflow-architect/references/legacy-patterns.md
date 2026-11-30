# Legacy process patterns → Shesha BPMN recipes

These patterns are distilled from 91 legacy WWF workflows (38 families) in PD-SmartGov `app/`. They capture **business** patterns, not designs to copy.
- To trace a pattern to its source, use [legacy-catalogue.md](legacy-catalogue.md).
- For the details of a family, read its pattern card in `legacy-cards-*.md`.

## Contents
1. Pattern library with BPMN recipes
2. Legacy activity → BPMN mapping
3. Legacy pitfalls to never reproduce

## 1. Pattern library

| # | Pattern | Intent | Shesha BPMN recipe | Seen in (family) |
|---|---|---|---|---|
| P1 | Approve / decline / refer back | Every review step has three outcomes | userTask (decisions approve, sendBack, decline) → exclusiveGateway: one conditioned flow per decision. The default goes to the safest branch, never to approve. | Every group |
| P2 | Refer back to a typed target | Return to the previous step, the initiator, the owner, or a consultation | **Manual loop:** the decision goes to a gateway, then optionally a service task updating the log or status, then a flow to the target step. If the target is chosen at run time, use a "resolve target" service task setting `aliasValue`, plus a JS-condition gateway, as in Submissions `send back to draft` / `send back to signatory`. | Submissions, Report, Task Tracking, PMDS |
| P3 | N-level approval ladder | A fixed chain of levels, each enabled by config, with the next level reached by escalation | One user task per level, then a gateway on the decision and a gateway on `workflow.model.<flag>` to skip disabled levels. With more than 3 similar levels, use P4. | Report (supervisor → management ladder), S&T, PMDS |
| P4 | Dynamic approver list | An ordered per-item list of signatories or approvers | serviceTask "Get Next Approver" sets `currentApprover`, then gateway JS `Boolean(currentApprover)`, then one userTask with an expression assignee and `explicitUidExpression`, then decision gateway, then loop back to "Get Next Approver". Reuse `GetNextApproverServiceTaskBase`. | Submissions, Payment, S&T |
| P5 | Supervisor-chain routing | Approver = the initiator's supervisor, possibly walking up n levels | One level: service task resolves the supervisor into a variable, then an expression assignee. **n levels:** service task "Get Next Supervisor" sets `currentSupervisor` (null when the target level is reached) → gateway JS `return Boolean(currentSupervisor);` → user task (expression assignee, `explicitUidExpression: return currentSupervisor.id;`) → decision gateway (approve loops to "Get Next Supervisor", send back exits) ; default → next stage. Route on the variable with **JS**, never on invented decision ids. | Leave, Travel, S&T, eReport draft (`report-workflow`, dev database only) |
| P6 | Amount-threshold routing | Branch or approver by value bands | Exclusive gateway with jsonLogic `{">":[{"var":"workflow.model.amount"},5000000]}`. Condition every band explicitly; the **default is the band that needs more approval** (never one that completes or approves: shesha-engine-rules.md §2 rule 3). | Payments, Quotation, PMDS contracting |
| P7 | Conditional skip step | Skip a step by config or rule (e.g. recommender == approver) | Gateway before the step: the condition on `workflow.model.<flag>` runs the step, the default bypasses it. JS for rules over variables. | All groups |
| P8 | Rework skips completed work | On resubmission only the rejected part repeats | Service task sets skip flags (or checks `context.IsResubmit`); gateways before each step consult them. Or multi-instance `inputCollection` filtered to pending items. | Submissions, Leave, Report |
| P9 | Parallel consult and join | Departments or stakeholders work at the same time | Parallel gateway split → branches → parallel join. Per-person work: multi-instance userTask or subProcess (`parallel`) over a collection. Conditional branch inside: exclusive split plus merge inside the branch. Never end inside a branch. | Resolution, Report, Payment |
| P10 | Quorum / first answer wins | Several parallel approvers; a quorum or first answer completes | Multi-instance with `completionCondition`, e.g. `return activityStatistics.numberOfCompletedInstances >= 2`, or a flag set by a script task. The C# stats class has `NumberOfInstances`, `NumberOfActiveInstances`, `NumberOfCompletedInstances` and `NumberOfTerminatedInstances`. Production JS reaches C# members in camelCase, but this object is unproven, so **verify on a dev backend**. | Travel, Task Tracking |
| P11 | Status bracket and stage sub-status | Status in-flight at the start, final status at every end, sub-status per stage | Service task "Set Status X" after submit and before **each** end event. Sub-status via `status.newStatus` on stage-entry flows. | All groups |
| P12 | External system wait and exception task | Wait for PERSAL/LOGIS, with a human fixing rejections | Message boundary or intermediate timer polling, then a service task checking the result, then a gateway: OK continues, else a "Manage Exception" user task loops back to resend. | Leave (PERSAL), PMDS, Payments |
| P13 | Decline confirmation | A decline is final only after a second reviewer confirms | Decline routes to a "Confirm Decline" user task (confirm / revert); confirm ends Declined, revert loops back to the reviewer. | Finance |
| P14 | Cancel / reschedule as a new process | Cancellation supersedes the original | A separate workflow definition (or app-service action) that cancels the original instance via `CancelWorkflowAsync`. Not a branch of the original. | Leave, Travel |
| P15 | Referral / consultation while holding the task | The holder asks someone for comment without releasing the task | Non-interrupting message boundary on the holder's task: `referralAdded`, then a "Referral Comment" user task with an implicit end and no end event. Code emits the message; open referrals are cancelled by a service task when the holder acts (`IProcessDomainService.TerminateUserTaskAsync` on tasks found by explicit id). **Per item (parallel multi-instance): do not use a message boundary.** The engine cannot trigger one while two or more items wait on the task (engine-evidence §10.10 E6, check C9). Model each referral as a **separate workflow** started from code instead (production: pd-approvals `memo-referrals-workflow` / `new-referrals`), with the holder's task unaffected. Message boundaries remain fine outside per-item scopes. | Submissions, Memos |
| P16 | Reminder without reassignment | Nudge an assignee after N days | Non-interrupting timer boundary (`P5D`, or a business-days calculator), then a sendTask, then an implicit end. Or use the user task's `sla` settings, which cover reminders and breach notifications without extra elements. SLA reminders are sent *N days before the SLA due date* (`daysBeforeSlaReminderNotification`): use SLA when the rule is relative to a deadline, and a timer boundary when it is "after N days" from activation. | New (legacy had no timers) |
| P17 | Extension request while holding the task | The holder asks for more time without releasing the task | Non-interrupting message boundary (`extensionRequested`) on the holder's task → "Action Extension Request" user task (decisions approveExtension / declineExtension) → exclusive gateway → service task applying the new due date on approve; both branches end implicitly. Code: an app-service action creates the request and emits the message. Cancel open requests (with P15 referrals) by service task when the holder completes. Inside a parallel per-item scope the same engine limit as P15 applies: use a separate workflow or an app-service action that updates the due date directly. | eReport draft (`report-workflow`, dev database only) |
| P18 | Take ownership | The person who must assign work may do it themselves | A decision on the assign step ("Take Ownership") routes past the assign/acknowledge steps straight to the work step; a service task sets the owner to the current user. | eReport draft (`report-workflow`, dev database only) |

## 2. Legacy activity → BPMN mapping

| Legacy WWF | Shesha BPMN |
|---|---|
| `HumanActivity`, `DataDrivenHumanActivityV3`, `DynamicDataDrivenHumanActivity` | userTask: form, assignees, decisions. DB-configured assignees become role, position or expression assignees. |
| `FlowSwitch` on response | exclusiveGateway on `lastUserDecision`: one flow per decision, plus a default |
| `FlowDecision` on entity flag | exclusiveGateway, jsonLogic on `workflow.model.*` |
| `UpdateItemStatus(V3)` / `UpdateItemSubStatus` | status service task / `updateStatus` on a flow |
| `AddItemsToProgressIndicator` | user task progress-indicator settings, or a progress service task (P4) |
| `ForEach<T>` | sequential multi-instance (userTask or subProcess) |
| `ParallelForEach<T>` / `Parallel` | parallel multi-instance, or a parallelGateway split and join |
| Bookmark "Draft" + `SkipCompleted` | start event with a draft form, or the first initiator task, plus P8 for skips |
| Restart at stage X | P2 with a "resolve target" service task |
| C# event handlers outside the XAML | service tasks or app-service actions. Make hidden logic explicit in the process design. |

## 3. Legacy pitfalls to never reproduce

Each has been seen in the legacy source; the validator check that guards it is shown in brackets.

1. "Declined" falls through to the approve path (`case ReferredBack, otherwise proceed`) [L5: every decision routed; default never approves].
2. A decision switch with no default branch, so an unexpected response ends the flow silently [C5].
3. An end state that sets the wrong status: Travel decline → Approved, Submission admin "Declined" → Withdrawn [review the status per end state in the design table].
4. A sequential approver loop that checks only the last approver's answer [P4 with per-pass decision gateway].
5. An approve step with no Declined branch [L5].
6. Unreachable nodes, a final status never set, routing on a never-assigned variable [L1, L2; P11; the design's variables table].
7. Business logic hidden in event handlers [list every C# action in the generation report].

Also seen in hand-built **current** drafts (check existing definitions with `validate.mjs` and `inventory.mjs`):

8. Gateway conditions on decision ids that no task has (e.g. `esc_continue`), so the flow can never be taken [C6; `inventory.mjs` issues].
9. Placeholder assignee expressions that add nobody (`// TODO … return assigneesBuilder.build();`): the task is created with no assignee [`inventory.mjs` issues].
10. Service tasks with no C# class, a start event with no decision, gateways with no default [C7, C2, C5].
