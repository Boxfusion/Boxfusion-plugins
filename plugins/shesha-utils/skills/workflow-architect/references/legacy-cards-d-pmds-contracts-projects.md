# Group D: legacy WWF patterns for PMDS, contracts, projects and ICT

## Contents (generated)
Grep a heading to jump to it, e.g. `grep -n "^### Leave Approval" <file>`.

- Reading conventions (apply to every card)
  - PMDS Performance Assessment (quarterly/annual assessment with dispute resolution and PERSAL sync)
  - PMDS Legacy Review (QuarterlyReview / AnnualReview, mediator capture with dual agreement)
  - PMDS Contracting / Performance Agreement
  - PMDS Personal Development Plan (PDP)
  - Contract Management: Baseline Contract Process (legal vetting and signing chain, V1)
  - Contract Management: Contract Lifecycle Router (variation / renewal / new baseline, V2)
  - Contract Management: Milestone Report / Supplier Performance Review (report → review → sign-off chain)
  - Single-task wrapper processes (notification action, PERSAL report upload, project initiation)
  - ICT Service Request (equipment / access / SmartGov account provisioning)
- Cross-family patterns (Group D)


Source repo: `PD-SmartGov/app` (the legacy repository; ask for its local path or `legacyRepo` in `.claude/workflow-architect.json`) (read only).
Tooling, both read only:
- `research/legacy/tools/groupd_xaml_dump.py` prints an activity tree with the view-state removed.
- `research/legacy/tools/groupd_graph.py` prints a flat node list with explicit wiring: `-> next`, `T:`/`F:`, `case K:` and `default:`. Every card below comes from this output.

## Reading conventions (apply to every card)

- **DDHA3** means `ssw:DataDrivenHumanActivityV3`. Every human step in this group uses it. No file in the group uses `HumanActivity`, `DynamicDataDrivenHumanActivity`, `ForEach`, `ParallelForEach`, `Delay`, `Pick`, `TryCatch` or `While`. The only control construct apart from Flowchart nodes is a single `Parallel` activity, which appears in QuarterlyReview and AnnualReview.
- **Assignee resolution (Confirmed in `Shesha.Services/Workflow/DataDrivenHumanActivityV3.cs`).** Each step carries a `ConfigurationUid`. At run time the engine loads the `HumanActivityConfiguration` for that UID from the item type's process configuration.
  - If the configuration allows it (`CanConfigureAssignees`), the admin-configured assignment model wins and the XAML `Assignees` expression is only the fallback.
  - Assignment models (`RefListHumanActivityAssignmentModel`): WorkflowRoleByGroup, WorkflowRoleRoundRobin, Post, SameAsPreviousStep, CustomLogic, Initiator, PrimaryOwner, WorkflowRoleWithDelegation, InitiatorSupervisor, Person, WorkflowProperty.
  - Per-process `*DefaultsProvider` classes seed these models. For example, `ContractProcessV2DefaultsProvider` sets ScmCompileContract to Initiator, PM steps to CustomLogic (`ContractProjectManagerAssignee`), Legal Head to WorkflowRoleWithDelegation (LegalReceiver), Legal Advisor to WorkflowProperty `Contract.LegalOwner`, and CFO/CEO to WorkflowRoleWithDelegation.
  - When a card says "config-driven", the XAML step has no `Assignees` expression.
- **Due dates, checkpoints and SLAs** are also configuration-driven (`CanConfigureDueDate` and `CanConfigureCheckpointDate`), with an optional XAML `DueDate` fallback.
  - No XAML file in Group D has a timer, Delay, reminder or escalation activity. Overdue behaviour lives in the task/SLA engine, not in the flowchart.
- **Skip and disable (Confirmed).** A DDHA3 step whose configuration is `Disabled` returns `SkippedDisabled` without creating a task. On resubmit, `context.SkipActivity(... SkipCompleted)` auto-skips steps that were already completed.
  - Every human step is therefore implicitly a conditional-skip step that admins can toggle.
- **Responses.** Each step writes a response object (`Result<-var`):
  - `.Result` is a `RefListHumanResponseType`: Approved=1, Declined=2, ApprovedWithModifications=3, Cancelled=4, DeclinedButProceed=5, ReferredBack=6, DeclinedButProceedWithModifications=7, OwnerRetracted=8, Postponed=10, ReferredBackWithDirectReturn=11, Reassign=12, PartiallyApproved=13, Restarted=14, Skipped=15, SkippedDisabled=16, PulledBack=17.
  - `.Subresult` is a process-specific int enum, for example `AssessmentResponseSubresult {Default, SendToMediator, ScoreDiffers, SendBack, Resolve}` and `ContractingResponseSubresult {Default, SendToMediator, Resolve, SendBack}`.
  - Response classes can also carry extra typed flags, for example `IsDifferentSupervisorSelected`, `IsExemptionFromModeratorRequested`, `ReferralTarget`, `ReferralPersonId`, `ReferralDueDate` and `LegalOwnerId`.
- **Item status** (`bgw:UpdateItemStatus Status='[n]'`) uses `RefListSubmissionStatus`: 1=Draft, 2=Submitted (in progress), 3=Approved (completed), 4=Declined, 5=Retracted.
  - Any status other than 1 or 2 also deletes check-in items (Confirmed in `boxfusion.GovFlow/WWF/UpdateItemStatus.cs`).
  - Sub-statuses (`UpdateItemSubStatus` / `UpdateItemSubStatusV2`) are per-domain reference lists.
  - `UpdateItemSubStatusV2` supports a `Condition` input and is used as a guarded "set if true" step.
- **Progress indicator.** `ssw:AddItemsToProgressIndicator` pre-populates the user-visible step timeline. It is re-issued after branches with the hint "More steps may appear when these steps are completed".
- **Entity binding** uses the `[WorkflowDefinition("...")]` attribute on the domain class. The client variant is chosen by the item-type configuration, i.e. which workflow definition is linked. This is Inferred from `review.Configuration.WorkflowDefinition.Name == "AnnualAssessmentProcessECDSRAC"` in `QuarterlyPerformanceReviewController.cs`.

---

### PMDS Performance Assessment (quarterly/annual assessment with dispute resolution and PERSAL sync)
- Files:
  - Canonical: `boxfusion.GovFlow.Pmds/Workflow/AssessmentProcess.xaml`.
  - Variants: `boxfusion.GovFlow.Pmds/Workflow/DhetAssessmentProcess.xaml` and `boxfusion.GovFlow.Pmds/Workflow/AnnualAssessmentProcessECDSRAC.xaml`. ECDSRAC's x:Class is also `AssessmentProcess`, a copy-paste class-name collision.
- Domain entity / item type: `QuarterlyPerformanceReview` (`[WorkflowDefinition("AssessmentProcess")]`). Sub-status list: `RefListQuarterlyPerformanceReviewStatus` (Draft, Review, HrQaAndCapturing, AwaitingPersalSync, ReviewPersalRejection, Complete).
- Initiation: a user starts it. Arguments: `currentUserId, currentRoleId, employeeId, supervisorId, mediatorId, gvflwItemId, branchHeadId`. The first human step, "Initiate Performance Review", is assigned to `GovflowAssignee.SingleEmployee(currentUserId)`.
- Actors / roles:
  - Initiator: `currentUserId`.
  - Employee: `PmdsWorkflowHelper.GetEmployeeAssignees(gvflwItemId)`.
  - Supervisor: `SingleEmployee(supervisorId)` for the review, `GetSupervisorAssignees` in the dispute.
  - Moderator/Mediator: `SingleEmployee(mediatorId)` or `GetMediatorAssignees`.
  - Branch Head: `GetBranchHeadAssignees`.
  - PMDS Coordinator: workflow role `("Pmds","PMDS Coordinator")`.
  - Interface Exception Manager: workflow role `("Pmds","Interface Exception Manager")`.
  - Config-driven (no XAML assignee): Assessment Committee, Moderating Committee Chairperson, Delegated Authority, HRM Verifier, PMDS Practitioner and the outcome-letter steps.
- Ordered main path:
  1. UpdateItemStatus → 1 (Draft).
  2. AddItemsToProgressIndicator → `PmdsWorkflowHelper.AssessmentProgressIndicator(...)`.
  3. DDHA3 → "Initiate Performance Review" → initiator.
  4. UpdateItemStatus → 2 (Submitted). UpdateItemSubStatus → Draft.
  5. DDHA3 → "Complete self assessment" → Employee.
  6. UpdateItemSubStatus → Review.
  7. DDHA3 → "Review assessment" → Supervisor. Subresult: ScoreDiffers / SendToMediator / default.
  8. Default path: decision `IsExemptedFromMediatorReview(gvflwItemId)`. If false, DDHA3 → "Review assessment" (Moderator, `mediatorId`).
  9. UpdateItemSubStatus → HrQaAndCapturing.
  10. DDHA3 chain, all config-driven:
      - "Assessment Committee: Validate Assessment"
      - "Moderating Committee Chairperson: Sign Assessment"
      - "Delegated Authority: Approve Assessment"
      - "Verify Performance Assessment" (HRM)
      - "PMDS Practitioner: Confirm LRB Findings", which returns a `LrbFindingsOutcome` subresult.
  11. AddItemsToProgressIndicator ("confirm scores").
  12. If LRB outcome is `SrocesNeedToBeUpdated` (sic): DDHA3 "Employee: Confirm updated scores", then "Supervisor: Confirm updated scores", then, only if `GetMediatorAllowed`, "Moderator: Confirm updated scores".
  13. Decision "Activate Outcome Letter steps?" (`EnableOutcomeLetterSubprocess`). If true: progress items, then DDHA3 "Draft Outcome Letter", then DDHA3 "Approve Outcome Letter", then system `SendOutcomeLetterActivity`.
  14. Decision "Send to PERSAL?" (`ExecutePersalSteps`). If true: system `PersalSyncActivity`, a system task with no assignees that is resumed by the PERSAL interface.
      - Approved: system `PersalAwaitingProcessingReportActivity`. Approved again goes to Complete.
  15. UpdateItemSubStatus → Complete, then UpdateItemStatus → 3. End.
- Decision points:
  - "Supervisor decision": FlowSwitch on `(AssessmentResponseSubresult)reviewAssessmentResult.Subresult`.
    - ScoreDiffers → "Employee: Confirm agreed scores".
    - SendToMediator → dispute branch.
    - default → mediator-exemption check.
  - "Employee decision": FlowSwitch on `confirmScoresResult.Subresult`.
    - SendBack → back to Supervisor "Review assessment".
    - SendToMediator → dispute branch.
    - default → mediator-exemption check.
  - `IsExemptedFromMediatorReview` → skip the moderator review step.
  - `GetMediatorAllowed` → whether the moderator takes part in the dispute and in confirming updated scores.
  - `(LrbFindingsOutcome)response.Subresult` → loop to re-confirm scores.
  - `EnableOutcomeLetterSubprocess` and `ExecutePersalSteps` → feature-flag style optional sub-flows.
  - `persalResponse.Result` and `persalAwaitingProcessingReportResponse.Result` → Declined / Approved.
- Approval / Rejection / Refer-back loops:
  - Employee SendBack loops back to the Supervisor review.
  - PERSAL Declined → SubStatus ReviewPersalRejection → DDHA3 "Manage Exception" (Interface Exception Manager). ReferredBack re-runs PersalSync; Approved forces Complete.
  - There is no human "Declined" end. The process always ends at Complete (status 3).
- Escalation, timeouts, reminders, delegation, exception handling:
  - Dispute escalation ladder, one level up each time the dispute is not resolved:
    1. Moderator, only if allowed ("review disagreement & attempt to resolve"). Subresult Resolve → step 4.
    2. Branch Head ("review disagreement & attempts to resolve"). Resolve → step 4.
    3. PMDS Coordinator ("Appoint independent person & upload report").
    4. Employee: "Update Performance Agreement with outcomes".
    5. Supervisor: "Review updated performance agreement", which then goes to HrQaAndCapturing.
  - The PERSAL exception-manager loop is the integration-failure handler.
  - There are no timers. Due dates come from configuration.
  - Unmatched FlowSwitch values on the PERSAL switches have no default, so the flowchart silently ends (Confirmed `default: END`).
- Parallel / multi-instance work: none.
- Status / sub-status updates: Status 1 → 2 → 3. SubStatus Draft → Review → HrQaAndCapturing → (ReviewPersalRejection) → Complete. PersalSyncActivity itself sets AwaitingPersalSync in C#.
- Completion conditions: only SubStatus Complete + Status 3. The implicit silent end on unmatched PERSAL results is a defect-like gap.
- Client-variant differences:
  - **DhetAssessmentProcess**
    - No "Moderating Committee Chairperson: Sign" and no "Delegated Authority: Approve" steps.
    - "Verify Performance Assessment" is explicitly assigned to `SingleWorkflowRole("Pmds","PMDS Verifier")`.
    - No outcome-letter sub-flow: LRB default goes straight to "Send to PERSAL?", and the updated-scores path rejoins there.
    - Different dispute wiring: Moderator, Branch Head and Coordinator all go to Supervisor "Review updated performance agreement", which switches on Subresult. Resolve → HrQaAndCapturing; otherwise Employee "Update Performance Agreement with outcomes", which loops back to the Supervisor. This makes it a supervisor-gated revise loop.
  - **AnnualAssessmentProcessECDSRAC**: a strictly linear confirmation chain with no decisions or loops.
    - Status 1, then progress (`AnnualECDSRACProgressIndicator`), then "Initiate", then Status 2 and SubStatus Draft.
    - Then "Employee: Confirm final score", SubStatus Review, "Supervisor: Confirm final score" (`supervisorId`), "Senior Manager: Confirm final score", "Assessment Committee Chairperson: Recommend", "Moderation Committee Chairperson: Recommend", and SubStatus Complete.
    - It never sets Status 3. Results are captured but never branched on.
- Reusable patterns observed: [status-update-step] [progress-indicator-seed] [n-level-chain] [conditional-skip-step] [refer-back-to-previous] [escalation-ladder-dispute] [feature-flag-subprocess] [external-system-wait-task] [integration-exception-handler] [score-reconfirmation-loop] [committee-sign-off-chain]
- Evidence quality: wiring, assignee expressions and status values are Confirmed from the XAML graph. Assignees for config-driven steps are Inferred from step names. Enum meanings are Confirmed from C#.

### PMDS Legacy Review (QuarterlyReview / AnnualReview, mediator capture with dual agreement)
- Files:
  - Canonical: `boxfusion.GovFlow.Pmds/Workflow/QuarterlyReviewProcess.xaml`.
  - Variant: `boxfusion.GovFlow.Pmds/Workflow/AnnualReviewProcess.xaml`. Its x:Class is `ContractingProcess`, another class-name collision.
- Domain entity / item type: Quarterly uses QuarterlyPerformanceReview (`RefListPMDSType` lists "QuaterlyReviewProcess" (sic); the domain class now points to AssessmentProcess, so this is legacy). Annual uses `AnnualPerformanceReview` (`[WorkflowDefinition("AnnualReviewProcess")]`).
- Initiation: a user starts it. Arguments are the same as AssessmentProcess.
- Actors / roles: Initiator (`currentUserId`), Employee (`employeeId`), Supervisor (`supervisorId`), Mediator (`mediatorId`) and Branch Head (`branchHeadId`), all `SingleEmployee`. Roles: "PMDS Appeal Panel", "PMDS Capturer", "PMDS Capturing QA", "PMDS Investigation", and "Moderator" (Annual only).
- Ordered main path (Quarterly):
  1. Status 1, then a static progress list.
  2. DDHA3 "Initiate Performance Review" (initiator).
  3. DDHA3 "Employee: Complete self assessment". Subresult==1 means "send to mediator".
  4. Status 2, then a dynamic progress list whose ternary on the Subresult decides which future steps appear.
  5. Decision "Send to mediator?" (`completeSelfAssessmentResult.Subresult == 1`).
  6. Mediator path:
     - DDHA3 "Mediator: Captures and sends the agreed upon decision".
     - **Parallel**: "Employee: Agree/Disagree with final outcome" and "Supervisor: Agree/Disagree with final outcome".
     - Decision "Agree with final outcome?" (`employee.Result != Approved || supervisor.Result != Approved`). If either disagrees: DDHA3 "Dept. of Assessment Appeal Panel: Submits recommended score", then Status 3.
  7. Normal path: DDHA3 "Supervisor: review assessment", then switch "Supervisor approves?" on `RefListHumanResponseType`:
     - ApprovedWithModifications → mediator path.
     - ReferredBack → Employee self-assessment.
     - PartiallyApproved → "Employee: Confirms agreed scores", then switch: ApprovedWithModifications → mediator; ReferredBack → Supervisor review; default → step 8.
     - default → step 8.
  8. Decision "Skip branch head" (`GetHideBranchHeadReview`). If false: DDHA3 "Branch Head: Confirms assessment"; ReferredBack → Supervisor review.
  9. Switch "Branch Head decision" on `confirmAssessmentResult == null ? Approved : Result`. The null default covers a skipped step.
     - Approved → "HR: Captures onto PERSAL", then "HR: Quality assures capturing", then Status 3.
     - Declined → "External: investigate", then Status 3.
     - ReferredBack → Supervisor review.
- Decision points: as listed above. The notable expressions are the null-coalescing `confirmAssessmentResult == null ? Approved : ...` after an optional step, and the `||` dual-party agreement test.
- Approval / Rejection / Refer-back loops: Supervisor ReferredBack → Employee. Employee ReferredBack (from PartiallyApproved) → Supervisor. Branch Head ReferredBack → Supervisor.
- Escalation, timeouts, reminders, delegation, exception handling: disagreement goes to the Appeal Panel. Branch-head Declined goes to the investigation role. No timers.
- Parallel / multi-instance work: a `Parallel` activity with two DDHA3 branches (employee and supervisor), followed by an AND-join and an OR-reject test.
- Status / sub-status updates: Status only (1 → 2 → 3). There are no sub-status updates in these legacy files.
- Completion conditions: Status 3 after Appeal Panel, after PERSAL QA, or after Investigation. Investigation (the Declined branch) still sets status 3 (Approved), with no Declined status.
- Client-variant differences (AnnualReviewProcess):
  - First review step is "Supervisor: Accept/Edit Performance Agreement ratings", where Subresult==1 means mediator.
  - The non-mediator path goes to "Employee: review rating", which switches: ApprovedWithModifications → mediator; Approved → Branch Head; ReferredBack → Supervisor Accept/Edit.
  - "Branch Head: Confirms results": Approved → "Moderation: Moderate and approve the final results" (role "Moderator") → PERSAL capture → QA → Status 3. ReferredBack → Employee review rating. Declined → Investigate → Status 3.
  - There is no "skip branch head" flag.
- Reusable patterns observed: [parallel-consult-join] [two-party-agreement] [refer-back-to-previous] [conditional-skip-step] [null-default-after-skipped-step] [appeal-panel-escalation] [dynamic-progress-indicator]
- Evidence quality: Confirmed (graph). The role semantics of Appeal Panel and Investigation are Inferred from display text.

### PMDS Contracting / Performance Agreement
- Files:
  - Canonical: `boxfusion.GovFlow.Pmds/Workflow/ContractingProcessV2.xaml`.
  - Variants: `boxfusion.GovFlow.Pmds/Workflow/ContractingProcess.xaml` (V1, legacy), `boxfusion.GovFlow.Pmds/Workflow/ContractingProcessV2_Doj.xaml` (x:Class also `ContractingProcessV2`) and `boxfusion.GovFlow.Pmds/Workflow/DhetContractingProcess.xaml`.
- Domain entity / item type: `Contracting` (the employee performance agreement). Sub-status list `RefListContractingStatus`: Draft, Review, HrQaAndCapturing, AwaitingPersalSync, ReviewPersalRejection, Complete.
- Initiation:
  - Normal start by a user.
  - **Re-entry start:** the argument `persalActionToActivate` (a `PmdsActionType`) drives a FlowSwitch at the StartNode. PersalManageException jumps straight to "Manage Exception"; PersalSync jumps to the AwaitingPersalSync step; default runs the normal flow.
  - This is used by `ContractingHelper` through `workflowHost.RestartGovflowProcess(..., resubmitter: new ContractingResubmitter())` (Confirmed).
- Actors / roles:
  - Initiator (`currentUserId`).
  - Employee: `GetEmployeeAssignees`.
  - Supervisor: `GetSupervisorAssignees`.
  - Exemption approver: `GeAssigneesApproveExemption`.
  - Supervisor/mediator-change approver: `GeAssigneesApproveSupervisor`.
  - Moderator: `GetMediatorAssignees`.
  - Branch Head: `GetBranchHeadAssignees`.
  - Roles: "PMDS Coordinator", "Interface Exception Manager", and (variants) "PMDS Verifier".
  - Config-driven: Assessment Committee, Verify, Validate.
- Ordered main path (V2):
  1. Start switch (re-entry), default branch.
  2. Status 1, then progress (`ContractingProgressIndicator`).
  3. DDHA3 "Initiate Contract" (initiator).
  4. Status 2, SubStatus Draft.
  5. DDHA3 "Draft Performance Agreement" (Employee). The response carries flags.
  6. SubStatus Review.
  7. Switch "Employee Decision" on the Subresult: SendToMediator → dispute.
  8. Default branch:
     - If `IsExemptionFromModeratorRequested`: DDHA3 "Approve exemption".
     - If `IsDifferentSupervisorSelected`: DDHA3 "Approve change of supervisor".
     - If `IsDifferentMediatorSelected`: DDHA3 "Approve change of Mediator".
  9. DDHA3 "Supervisor: Review Performance Agreement". Switch "Supervisor Decision": SendToMediator → dispute; SendBack → Employee draft; default → step 10.
  10. If `isContractApproved.IsExemptedFromModerator` is false: DDHA3 "Moderator: Review Performance Agreement".
  11. SubStatus HrQaAndCapturing.
  12. DDHA3 "Assessment committee: Verify Performance Agreement", then "Verify Performance Agreement", then "Validate Performance Agreement".
  13. "Send to PERSAL?" (`ExecutePersalSteps`). If true: SubStatus AwaitingPersalSync, then PersalSyncActivity, then switch:
      - Declined → ReviewPersalRejection → "Manage Exception". ReferredBack → resync; Approved → Complete.
      - Approved → PersalAwaitingProcessingReportActivity. Declined → exception; Approved → Complete.
  14. SubStatus Complete, then Status 3.
- Decision points:
  - Response-flag decisions: `.IsExemptionFromModeratorRequested`, `.IsDifferentSupervisorSelected`, `.IsDifferentMediatorSelected` and `.IsExemptedFromModerator`.
  - `isDifferentSupervisorSelected == null ? ContractingResponseSubresult.Default : (ContractingResponseSubresult)...Subresult`. The null-guard covers re-entry or skip.
  - `GetMediatorAllowed` and `ExecutePersalSteps`.
- Approval / Rejection / Refer-back loops:
  - Supervisor SendBack → Employee "Draft Performance Agreement".
  - **The outcomes of exemption, supervisor-change and mediator-change approvals are captured but not branched on.** The flow continues regardless (Confirmed from wiring). Presumably the C# response handler applies the decision to the entity (Inferred).
  - PERSAL exception loop, as in Assessment.
- Escalation, timeouts, reminders, delegation, exception handling:
  - Dispute ladder: Moderator (if allowed), then Branch Head, then Coordinator "Appoint independent person & upload report". Resolve at any level jumps to Employee "Update Performance Agreement with outcomes", then Supervisor "Review updated performance agreement", then HrQaAndCapturing.
  - PERSAL exception manager. No timers.
- Parallel / multi-instance work: none.
- Status / sub-status updates: Status 1 → 2 → 3. Sub-status: Draft → Review → HrQaAndCapturing → AwaitingPersalSync → (ReviewPersalRejection) → Complete.
- Completion conditions: Complete / Status 3 only. Silent end on unmatched PERSAL results.
- Client-variant differences:
  - **ContractingProcess (V1)**: a simpler, older shape.
    - Status 1 → static progress list → "Initiate Contract" → "Submit Contract" (`employeeId`) → Status 2.
    - "Is Different Supervisor Selected": if true, "Approve different supervisor" (`SingleEmployee(prevSupervisorId)`). Not approved → back to Submit Contract.
    - "Approve and Verify Contract" (`GetSupervisorAssignees`). `IsApproved` false → back to Submit Contract.
    - "Capture to Persal" (PMDS Capturer), then "Quality Assure Capture" (PMDS Capturing QA). `Result != ReferredBack` is true → Status 3; otherwise loops back to Capture.
    - No sub-statuses, no dispute and no PERSAL interface: capture is manual.
  - **ContractingProcessV2_Doj**: removes the mediator-change check and step. "Verify Performance Agreement" is assigned to role "PMDS Verifier".
  - **DhetContractingProcess**
    - Supervisor- and mediator-change approvals have no XAML assignee (config-driven).
    - "Verify Performance Agreement" is assigned to "PMDS Verifier".
    - The dispute resolve paths go to Supervisor "Review updated performance agreement". Switch on `supervisorDisputeResponse.Subresult`: Resolve → HrQaAndCapturing; otherwise Employee "Update PA with outcomes", which loops back to the Supervisor. This is the same change as in DhetAssessment.
- Reusable patterns observed: [re-entry-start-switch] [restart-with-resubmitter] [flag-driven-optional-approval] [refer-back-to-initiator] [escalation-ladder-dispute] [external-system-wait-task] [integration-exception-handler] [status-update-step] [capture-then-QA-loop] (V1)
- Evidence quality: wiring Confirmed. Re-entry usage Confirmed in `Services/ContractingHelper.cs`. Effects of the flag approvals Inferred.

### PMDS Personal Development Plan (PDP)
- Files: `boxfusion.GovFlow.Pmds/Workflow/PdpProcess.xaml`
- Domain entity / item type: `PerformanceDevelopmentPlan`. Sub-status list `RefListPdpStatus`: NotStarted, Draft, Review, Complete.
- Initiation: a user starts it. The arguments include `prevSupervisorId` but the XAML never uses it.
- Actors / roles: Initiator (`currentUserId`). Employee: `GetEmployeeAssignees`. Supervisor and "different supervisor" are both resolved by `PmdsWorkflowHelper.GetPerformanceDevelopmentPlanSupervisorAssignees(gvflwItemId)`.
- Ordered main path:
  1. SubStatus NotStarted, then Status 1.
  2. DDHA3 "Initiate Performance Development Plan" (initiator).
  3. Status 2, SubStatus Draft.
  4. DDHA3 "Employee: User Draft Performance Development Plan" (Employee).
  5. SubStatus Review.
  6. Decision "Is Different Supervisor Selected" (`.IsDifferentSupervisorSelected`).
     - If true: DDHA3 "Different Supervisor Approves PDP". Decision `.IsDifferentSupervisorApproved`.
     - If false: DDHA3 "Supervisor Approves PDP". Decision `.IsApproved`.
  7. On approval: SubStatus Complete, then Status 3.
- Decision points: as listed above. They use typed boolean response properties, not `RefListHumanResponseType`.
- Approval / Rejection / Refer-back loops: any non-approval loops back to Employee Draft. **The sub-status is not reset to Draft on loop-back**, because the loop target sits after the Draft sub-status node, so the item stays in "Review" while the employee is editing.
- Escalation, timeouts, reminders, delegation, exception handling: none.
- Parallel / multi-instance work: none.
- Status / sub-status updates: NotStarted → Draft → Review → Complete. Status 1 → 2 → 3.
- Completion conditions: only the approval path. There is no decline end.
- Client-variant differences: none.
- Reusable patterns observed: [approve-or-revise-loop] [alternate-approver-by-flag] [status-update-step]
- Evidence quality: Confirmed.

### Contract Management: Baseline Contract Process (legal vetting and signing chain, V1)
- Files:
  - Canonical: `boxfusion.GovFlow.eContractManagement/Services/Workflow/ContractProcess.xaml`.
  - Variant: `boxfusion.GovFlow.eContractManagement/Services/Workflow/ContractProcessKznCogta.xaml`.
- Domain entity / item type: `Contract` (`[WorkflowDefinition("ContractProcess")]`, and per `RefListTypeOfContract`). Sub-status list `RefListContractStatus`: Draft, Vetting, VettedAwaitingSignature, Active, Declined.
- Initiation: a user starts it. Arguments: `currentUserId, currentRoleId, contractId`.
- Actors / roles:
  - Initiator (`currentUserId`).
  - Legal Administrator: role `("Contract Management","Legal Receiver")`.
  - Vetter: an auto-assigned vetter post from `ContractWorkflowHelper.GetAutoAssignedVetterPost(contractId)`, otherwise the post chosen in the Assign step (`assignContractResponse.LegalOwnerId`). This is a **dynamic assignee from a prior step's response**.
  - Vetter Subordinate: `SingleEmployee(recommendAndVetResponse.ReferralPersonId)`.
  - Legal Approver: role "Legal Approver".
  - Signing Coordinator: role "Signing Coordinator".
  - Config-driven: Project Manager, SCM Director, CFO and Accounting Officer.
- Ordered main path:
  1. Progress (`ProgressIndicatorItemsMain`), then SubStatus Draft.
  2. DDHA3 "Initiator: Compile Contract".
  3. Progress refresh, Status 2, SubStatus Vetting.
  4. If `GetAutoAssignedVetterPost == null`: DDHA3 "Legal Administrator: Assign Contract", with `DueDate = WfSettings.GetAssignContractDueDate`.
  5. DDHA3 "Vetter: Recommend and Vet" (`DueDate`, `ReferralMode=Simple`, `ReferralActionType=Subordinate`, referral text "Review and Comment").
  6. SubStatus VettedAwaitingSignature.
  7. DDHA3 "Project Manager Review and Confirm".
  8. DDHA3 "Signing Coordinator: Download And Circulate Contract".
  9. DDHA3 "SCM Director: Review and Sign".
  10. DDHA3 "Legal Approver: Review and Approve" (DueDate).
  11. DDHA3 "CFO: Review and Sign".
  12. If `EnableAccountingOfficerStep`: DDHA3 "Accounting Officer: Review and Sign".
  13. SubStatus VettedAwaitingSignature, then DDHA3 "Signing Coordinator: Upload Signed Contract", then DDHA3 "Signing Coordinator: Print and Sign" (DueDate).
  14. SubStatus Active, then system `EmailSignedContractActivity`, then Status 3.
- Decision points:
  - Auto-assigned vetter exists → skip the Assign step.
  - `recommendAndVetResponse.ReferralTarget`: SendBackToReceiver / ReferForInput / ReferBackToInitiator.
  - `EnableAccountingOfficerStep(contractId)`.
  - Every signing step is followed by a switch on `.Result` with a `ReferredBack` case.
- Approval / Rejection / Refer-back loops (each signer refers back one step):
  - Assign ReferredBack → "Initiator: Review and Comment for Legal Administrator" (IsDraftStep=True) → back to Assign.
  - Recommend & Vet ReferredBack, targeted by `ReferralTarget`:
    - SendBackToReceiver → Assign Contract.
    - ReferBackToInitiator → "Initiator: Review and Comment for Director: Legal Services" → Recommend & Vet.
    - ReferForInput → "Vetter Subordinate: Review and Comment" (assignee and due date taken from the response) → back to Vetter. If the subordinate refers back, "Initiator: Review and Comment for Vetter Subordinate" → back to the Subordinate.
  - PM ReferredBack → SubStatus Vetting → Recommend & Vet.
  - Download&Circulate → PM. SCM Director → Download&Circulate. Legal Approver → SubStatus Vetting → Vetter. CFO → Legal Approver. AO → CFO.
  - **Only the Accounting Officer can Decline**: SubStatus Declined, then Status 4.
- Escalation, timeouts, reminders, delegation, exception handling: due dates are set from `WfSettings.*DueDate(contractId)` on Assign, Recommend & Vet, Review & Approve and Print & Sign. Referral-for-input carries its own due date. No timers or escalation in XAML.
- Parallel / multi-instance work: none. The variables `currentSignatory`, `currentSignatoryResponse` and `skipCompleted` are declared but unused, which suggests a removed per-signatory loop (Inferred).
- Status / sub-status updates: Draft → Vetting → VettedAwaitingSignature → Active or Declined. Status 2 → 3 or 4.
- Completion conditions: Active / Status 3, or Declined / Status 4 (AO only).
- Client-variant differences (ContractProcessKznCogta): fully linear and much shorter.
  - Progress (`ProgressIndicatorItemsKznCogta`) → "Acquisitions: Upload Contract Documents" (initiator) → Status 2 → "SCM Practioners: Draft Contract. Assign BU/PM" → "Business Unit: Upload Project Plan" → "Deputy Director: Review and Approve".
  - Switch on `response == null ? Approved : Result`. Declined → Status 4.
  - Otherwise "Director Procurement: QA" → "Legal Service: Certify and Approve" → "SCM Practioner: Print contract and get contract signed" → "Parctioner: Upload signed Contract and approved Order" → Status 3.
  - No sub-statuses, no refer-backs and no assignee expressions apart from the initiator.
- Reusable patterns observed: [n-level-chain] [refer-back-to-previous] [targeted-refer-back] [refer-for-input-subtask] [dynamic-assignee-from-previous-response] [conditional-skip-step] [due-date-from-settings] [system-email-on-completion] [status-update-step]
- Evidence quality: Confirmed (graph). `ReferralTarget` enum values Confirmed (`RecommendAndVetReferBackType` in `CmController.cs`). Unused-variable interpretation Inferred.

### Contract Management: Contract Lifecycle Router (variation / renewal / new baseline, V2)
- Files:
  - Canonical: `boxfusion.GovFlow.eContractManagement/Services/Workflow/ContractProcessV2.xaml`.
  - Variants: `.../ContractProcessKznOtp.xaml` and `.../ContractProcessNhfc.xaml`.
  - All three declare x:Class `ContractProcessKznCogta`, a copy-paste collision. The definition name used at run time is the file/resource name, `ContractProcessV2`, per `ContractProcessV2DefaultsProvider`.
- Domain entity / item type: `Contract`. Sub-status list `RefListContractStatus`: Draft, Review (Nhfc), Vetting, VettedAwaitingSignature, Active, Declined.
- Initiation: a user starts it with `contractId`. The **first node is a router**: decision "Is Variation?" (`ContractWorkflowHelper.IsContractVariation`), then "Is Renewal?" (`IsContractRenewal`), otherwise baseline.
- Actors / roles: mostly config-driven. Per `ContractProcessV2DefaultsProvider`:
  - SCM Compile, SCM Review&Comment, SCM Contact SP and SCM Upload: Initiator.
  - PM View&Approve and PM Confirm: CustomLogic `ContractProjectManagerAssignee`.
  - Legal Head: WorkflowRoleWithDelegation LegalReceiver.
  - Legal Advisor: WorkflowProperty `Contract.LegalOwner`.
  - CFO and CEO: WorkflowRoleWithDelegation.
  - Explicit in XAML: Legal Approver (role "Legal Approver", DueDate) and Signing Coordinator (Print and Sign, DueDate).
- Ordered main path:
  - **Variation sub-path**:
    1. Progress (`VariationProgressIndicatorItemsV2`).
    2. "PM: Initiate Contract Variation", then Status 2.
    3. "SCM: Present variation to BAC".
    4. Decision "Amount < 500 000?" (`VariationRequireCeoApproval`).
       - True: "CFO: Recommend the variation", then "CEO: Approve the variation".
       - False: "CFO: Approve the variation".
    5. Status 3.
  - **Renewal sub-path**: progress (`RenewalProgressIndicatorItemsV2`), then "PM: Initiate Contract Extension" (IsDraftStep), then Status 2, then it joins the baseline at "CM Unit: Review and verify".
  - **Baseline**:
    1. SubStatus Draft, then progress.
    2. "SCM: Compile Contract" (IsDraftStep), then Status 2, then SubStatus Vetting.
    3. "Project Manager: View and Approve". Declined → SubStatus Declined → back to Compile.
    4. "CM Unit: Review and verify captured contract details".
    5. "SCM Deputy Director: Review And Verify Contract Details".
    6. "SCM Director: Review And Verify Contract Details".
    7. "Legal Head: Assign Contract for Vetting".
    8. "Legal Advisor: Vet and Recommend Contract" (referral to ScmReviewAndComment). Switch: Declined → SubStatus Declined → "SCM: Review and Comment" → back to Legal Advisor. Approved → step 9.
    9. SubStatus VettedAwaitingSignature.
    10. "Legal Approver: Review and Approve".
    11. "CMU Assign Official To Download".
    12. "Signing Coordinator: Download And Circulate".
    13. "CMU Review Printed Contract".
    14. "SCM Director: Review and Sign".
    15. "SCM: Send Contract to Service Provider".
    16. "7a. Capture Responses".
    17. "6. Vet and Certify contract".
    18. "SCM: Upload signed contract".
    19. "Project Manager: Confirm".
    20. "CFO: Sign".
    21. "CEO: Final Sign-off".
    22. "CFO: Review and Sign".
    23. If AO enabled: "Accounting Officer: Review and Sign".
    24. SubStatus VettedAwaitingSignature, "Signing Coordinator: Upload Signed Contract", "Print and Sign".
    25. SubStatus Active.
    26. If `CanEmailCopyOfSignedContract()`: EmailSignedContractActivity.
    27. Status 3.
- Decision points: the variation/renewal router; the variation amount threshold (CEO approval); the AO enable flag; the email-copy setting; and Result switches after each reviewer.
- Approval / Rejection / Refer-back loops:
  - PM View&Approve Declined → back to SCM Compile, a decline-as-revise loop that sets SubStatus Declined.
  - Legal Advisor Declined → SCM Review&Comment → Legal Advisor.
  - Legal Approver ReferredBack → Legal Advisor. Download&Circulate ReferredBack → Legal Approver. SCM Director R&S ReferredBack → Download&Circulate. PM Confirm ReferredBack → SCM Send to SP. AO ReferredBack → CFO R&S.
  - AO Declined → SubStatus Declined, then Status 4 (terminal).
  - The Legal Advisor switch has no default (`default: END`). Any result other than Approved or Declined ends the flow silently.
- Escalation, timeouts, reminders, delegation, exception handling: delegation-aware role assignment (WorkflowRoleWithDelegation) is configured in C#. Due dates come from WfSettings on Legal Approver and Print&Sign. No timers.
- Parallel / multi-instance work: none.
- Status / sub-status updates: through `UpdateItemSubStatusV2` with display names Draft / Vetting / Declined / Vetted - Awaiting signature / Active. The variation and renewal paths set no sub-statuses.
- Completion conditions: Status 3 (variation approved, or contract Active), or Status 4 (AO Declined). The variation path has no reject end.
- Client-variant differences:
  - **KznOtp** (uses `*Nhfc` progress helpers)
    - Renewal path: "PM: Initiate Contract Extension" → Status 2 → "SCM: Review and verify captured contract details" → CM Unit review → Legal Head …
    - Baseline after PM View&Approve: CM Unit review → Legal Head → Legal Advisor. There are no SCM Deputy Director or Director verify steps.
    - After Legal Advisor Approved it goes **directly** to "SCM: Send Contract to Service Provider" → Capture Responses → Vet&Certify → SCM Upload → PM Confirm (ReferredBack → Send to SP) → CFO Sign → CEO Final Sign-off → SubStatus Active → Status 3.
    - No Legal Approver, CMU, Signing Coordinator, SCM Director signing, CFO Review&Sign, AO, Print&Sign or email.
  - **Nhfc**
    - No renewal branch (Variation or baseline only).
    - Baseline adds SubStatus Review and "SCM Manager: Review and Confirm" after Compile. Approved → SubStatus Vetting → PM View&Approve; otherwise SubStatus Declined → back to Compile.
    - PM View&Approve: Approved → Legal Head (CM Unit step skipped); otherwise Declined → Compile.
    - Legal Advisor: Approved → VettedAwaitingSignature → Send to SP; any other result → Declined → SCM Review&Comment → Legal Advisor.
    - No Capture Responses or Vet&Certify steps. PM Confirm: Approved → CFO Sign; otherwise → back to Send to SP.
    - Nhfc switches use **positive match** (`case Approved` / `default` = reject or loop) rather than `case ReferredBack` / `default` = proceed. This is safer: there is no silent end.
- Reusable patterns observed: [entry-router-by-request-kind] [threshold-based-approval-tier] [n-level-chain] [refer-back-to-previous] [decline-as-revise-loop] [initiator-review-and-comment] [conditional-skip-step] [settings-driven-optional-step] [system-email-on-completion] [status-update-step]
- Evidence quality: wiring Confirmed. Assignment models Confirmed for V2 (defaults provider). For KznOtp and Nhfc, assignment models are Inferred to be similar.

### Contract Management: Milestone Report / Supplier Performance Review (report → review → sign-off chain)
- Files:
  - Canonical: `boxfusion.GovFlow.eContractManagement/Services/Workflow/SupplierPerformanceReviewProcess.xaml`.
  - Sibling: `.../ContractReportProcess.xaml`. Its x:Class is `NotificationProcess`, a collision.
- Domain entity / item type: `SupplierPerformanceReviewPeriod` (SupplierPerformanceReviewProcess) and `CmMilestone` (ContractReportProcess). Both take the `milestoneId` argument.
- Initiation: periodic per milestone or review period. The trigger is Inferred to be milestone scheduling in C#; the XAML only takes `milestoneId`.
- Actors / roles: all config-driven. `ContractReportProcessDefaultsProvider` exists for the report process.
- Ordered main path (Supplier Performance Review):
  1. Progress (`SPReviewProgressIndicatorItems`), then Status 2.
  2. DDHA3 "Report Performance".
  3. "Review And Recommend Report".
  4. "Review And Approve Report".
  5. "Review And Sign Off Report".
  6. Status 3.
- Decision points: after each reviewer, a switch on `.Result`. ReferredBack goes to the previous step; default proceeds.
- Approval / Rejection / Refer-back loops: strict step-back-one chain (Recommend → Report, Approve → Recommend, Sign-off → Approve). There is no Declined end.
- Escalation, timeouts, reminders, delegation, exception handling: ContractReportProcess's "Report Progress" has `DueDate = ContractReportWorkflowHelper.GetReportProgressDueDate(milestoneId)` and `ReferralMode=Simple` (referral action `ReportProgressReferral`). No timers.
- Parallel / multi-instance work: none in the XAML. ContractReport's progress indicator is built from `GetProgressIndicatorItemsForSignatories(milestoneId)` and declares unused `currentSignatory` / `skipCompleted` variables, which suggests a planned or removed per-signatory loop (Inferred).
- Status / sub-status updates: Status 2 → 3 only.
- Completion conditions: Status 3 only.
- Client-variant differences (ContractReportProcess):
  - Progress → Status 2 → "Report Progress" (due date, referral) → progress refresh → "Signatory Approve Report".
  - ReferredBack → Report Progress; otherwise system `EmailSignedReportActivity` → Status 3.
- Reusable patterns observed: [periodic-review-cycle] [n-level-chain] [refer-back-to-previous] [due-date-from-helper] [simple-referral-enabled-step] [system-email-on-completion]
- Evidence quality: wiring Confirmed. Periodic trigger and signatory semantics Inferred.

### Single-task wrapper processes (notification action, PERSAL report upload, project initiation)
- Files: `boxfusion.GovFlow.eContractManagement/Services/Workflow/ContractNotificationProcess.xaml`, `boxfusion.GovFlow.Pmds/Workflow/PmdsPersalInterfaceReportUpload.xaml` and `boxfusion.Govflow.ProjectManagement/Workflow/ProjectProcess.xaml`.
- Domain entity / item type:
  - `CmNotification`: `ContractNotificationProcess`, argument `notificationId`.
  - `PersalSyncProcess` (x:Class `PersalSyncProcess`): `PmdsPersalInterfaceReportUpload`, bound via `RefListPersalSyncProcessType`.
  - `ProjectProcess` entity: `ProjectProcess`, argument `entityId`.
- Initiation: created by the system or a user per item.
- Actors / roles: all config-driven, with no Assignees in XAML. ContractNotification declares an `actorRoleId` argument but the XAML never uses it.
- Ordered main path:
  - ContractNotification: Status 2 → DDHA3 "Action Contract Notification" (`ReferralMode=Simple`, referral text "Action / Provide Input", ReferralActionType `NotificationReferral`) → Status 3.
  - PersalReportUpload: Status 2 → DDHA3 "Upload PERSAL report" → Status 3.
  - ProjectProcess: DDHA3 "Initiate Project" (IsDraftStep=True) → END. It is a stub with no status updates.
- Decision points: none.
- Approval / Rejection / Refer-back loops: none. Consultation is possible through simple referral (ContractNotification).
- Escalation, timeouts, reminders, delegation, exception handling: none in XAML.
- Parallel / multi-instance work: none.
- Status / sub-status updates: 2 → 3 (except ProjectProcess).
- Completion conditions: Status 3 after the single task. ProjectProcess just ends.
- Client-variant differences: n/a.
- Reusable patterns observed: [single-task-process] [simple-referral-enabled-step] [status-update-step]
- Evidence quality: Confirmed.

### ICT Service Request (equipment / access / SmartGov account provisioning)
- Files: `boxfusion.GovFlow.Ict/Services/Workflow/IctProcess.xaml`
- Domain entity / item type: `IctRequest` (`[WorkflowDefinition("IctProcess")]`). Sub-status list `RefListIctSubStatus`: Draft, InProgress, CertifiedByEndUser, NotCertifiedByEndUser, SupportedBySupervisor, PartiallySupportedBySupervisor, NotSupportedBySupervisor, ApprovedByIct, NotApprovedByIct, AwaitingStock, RecommendationReportDeclined, Completed.
- Initiation: user (initiator) draft. Arguments: `currentUserId, currentRoleId, ictId`.
- Actors / roles (all config-driven, no XAML assignees): Initiator, End User, Supervisor, ICT Assets Controller, Technician, Telecom, SmartGov user administrator, and ICT Asset Prep. Each DisplayName is a step code ("Step 1" … "Step 8").
- Ordered main path:
  1. Status 1, SubStatus Draft.
  2. DDHA3 "Initiator: Request Service" (IsDraftStep).
  3. Progress, Status 2, SubStatus InProgress.
  4. If `NeedsCertify`: "End User: Cerify Request" (sic). Then guarded sub-status updates: CertifiedByEndUser if `IsCertified`; NotCertifiedByEndUser if `IsNotCertified`.
  5. "Supervisor: Support / Approve Request". Then three guarded sub-status updates: Supported, PartiallySupported, NotSupported.
     - ReferredBack → Step 1.
     - `SupervisorNotRecommended` → Status 4 → END.
  6. If `HasEquipment`: "ICT Assets Controller: Approve Request" (guarded ApprovedByIct).
     - Not approved → NotApprovedByIct → Status 4 → EmailDeclinedIctActivity → END.
     - ReferredBack → Step 2.
  7. If `NeedsTechnician`: "Technician: Prepare Recommendation Report". Not ICT-approved or ReferredBack → Step 2.
     - Otherwise branch on request type (`IsForEquipmentOnly`, `HasEquipment`, `IsForSmartGovAccount`, `IsForAccessOnly`, `IsForNewOfficial`).
  8. "Telecom: Create user, ext, pin" (Step 4b).
  9. Optionally "Create SmartGov user" (Step 4c).
  10. "ICT Assets Controller: Approve recommendation report and availability of stock" (Step 5).
      - Report not approved → RecommendationReportDeclined → Status 4 → email → END.
      - Guarded sub-statuses ApprovedByIct (stock available) / AwaitingStock.
      - Decision "Eq. and access provided?" (`IsStockAvailable || (!IsStockAvailable && WasTemporaryStockProvided)`). False → back to Step 5, a wait-for-stock loop.
  11. "ICT Asset Prep: Prepare stuff" (Step 6).
  12. "End User: Receive stuff" (Step 7).
  13. Temporary-stock reconciliation:
      - Temporary stock given while permanent stock is pending → back to Step 5.
      - Temporary stock not returned → back to Step 5.
      - Otherwise EmailDeclarationIctActivity → "ICT Assets Controller: Confirm Receipt of Temporary stock" (Step 8).
  14. SubStatus Completed, then `UpdateItemStatusV3` (`RefListSubmissionStatus.Approved`).
- Decision points: about 20 FlowDecisions, almost all `IctWorkflowHelper.*(ictId)` predicates on entity data, plus `response.Result == ReferredBack` ("Sent Back?"). One decision (`WasTemporaryStockProvided`) sends both branches to the same node, so it is a no-op.
- Approval / Rejection / Refer-back loops:
  - `ReferredBack` from Steps 3–8 generally returns to **Step 2 (Supervisor)**. From Step 2 it returns to Step 1 (initiator).
  - `ReferredBackWithDirectReturn` is step-specific:
    - Step 6 → Step 5 if it has equipment, else Step 4c (new official) or Step 4b.
    - Step 7 → Step 6.
    - Step 8 → Step 7.
  - Three decline ends: Supervisor not supporting, ICT not approving, and recommendation report declined. Each sets Status 4, and two of them send a decline email.
- Escalation, timeouts, reminders, delegation, exception handling: no timers. The wait-for-stock loop re-activates Step 5 rather than waiting on a timer.
- Parallel / multi-instance work: none. Steps are sequential even where they could be parallel (Telecom, SmartGov user, equipment).
- Status / sub-status updates: rich audit-style sub-statuses written by a **chain of guarded `UpdateItemSubStatusV2` nodes** right after a human step, i.e. "set X if predicate". Final status uses `UpdateItemStatusV3`.
- Completion conditions: Completed / Approved, or one of three Declined ends (Status 4).
- Client-variant differences: none.
- Data quality notes: one guarded sub-status node is labelled 'NotSupportedBySupervisor' but writes `NotApprovedByIct` with condition `IctNotApproved`. Typos appear in display text ("Cerify", "Delcaration").
- Reusable patterns observed: [request-type-routing] [guarded-substatus-chain] [refer-back-to-hub-approver] [refer-back-with-direct-return] [wait-until-condition-loop] [temporary-provision-reconciliation] [system-email-on-decline] [conditional-skip-step] [step-code-display-names]
- Evidence quality: wiring Confirmed. Business meaning of the stock and temporary-stock predicates Inferred from helper names.

---

## Cross-family patterns (Group D)

1. **Status bracketing** [status-update-step]
   - Intent: keep the item's coarse status in sync with the process.
   - Structure: `UpdateItemStatus=1` before the initiator step; `=2` right after the initiator submits; `=3` (Approved/Completed) or `=4` (Declined) as the last node. A domain sub-status update runs before each phase.
   - Where seen: every family except ProjectProcess. ECDSRAC never sets 3.
   - Naming: `UpdateItemSubStatusV2 DisplayName='<SubStatusName>'`; sub-status lists are named `RefList<Domain>Status`.
   - BPMN mapping: script/service task, or execution listeners on phase boundaries.
2. **Progress-indicator seeding** [progress-indicator-seed] / [dynamic-progress-indicator]
   - Intent: show the user the expected remaining steps in advance.
   - Structure: `AddItemsToProgressIndicator` at the start (helper `*ProgressIndicator(...)` or an inline list). It is re-issued after a branching decision with the hint "More steps may appear when these steps are completed". Sometimes it uses ternaries over the previous response.
   - Where seen: all families except the single-task wrappers.
   - BPMN mapping: there is no direct equivalent. A Shesha designer would derive it from the model or a timeline view.
3. **N-level sequential approval chain with step-back-one refer-back** [n-level-chain] [refer-back-to-previous]
   - Structure: Step_k, then a switch on `.Result`. `case ReferredBack` → Step_{k-1}; `default` → Step_{k+1}.
   - Where seen: ContractProcess, ContractProcessV2/KznOtp/Nhfc, SupplierPerformanceReview, ContractReport, and the Assessment committee chain (without refer-back).
   - Naming: "<Role>: <Verb> And <Verb>", e.g. "SCM Director: Review And Sign" and "CFO: Review and Sign".
   - Risk: with `case ReferredBack / default → proceed`, Declined, Cancelled and similar results proceed as approval. Nhfc's positive-match `case Approved / default → loop` is the safer form.
4. **Refer-back to initiator / to a hub approver** [refer-back-to-initiator] [refer-back-to-hub-approver]
   - Structure: ReferredBack returns to the drafting step, and a few loops go to a dedicated "Initiator: Review and Comment …" step that then returns to the referrer.
   - Where seen: PMDS Contracting SendBack, PDP, Quarterly, ContractProcess (three distinct initiator review-and-comment steps), and ICT (Step 2 Supervisor as the hub).
   - A Shesha design should parameterize "refer-back target" rather than hard-wire it.
5. **Targeted refer-back and refer-for-input sub-task** [targeted-refer-back] [refer-for-input-subtask] [simple-referral-enabled-step]
   - Structure: the response carries `ReferralTarget` (SendBackToReceiver / ReferForInput / ReferBackToInitiator) plus `ReferralPersonId` and `ReferralDueDate`. A consult task goes to that person and returns to the referrer.
   - Separately, DDHA3 has built-in `ReferralMode=Simple|Recursive`, with `ReferralActionType` and `ReferralActionText`, for ad-hoc consults without flowchart nodes.
   - Where seen: ContractProcess Recommend & Vet, ContractNotification, ContractReport, and Legal Advisor (V2 family).
   - BPMN mapping: a user-task boundary/referral feature, or an event subprocess.
6. **Dispute escalation ladder** [escalation-ladder-dispute]
   - Intent: resolve disagreement at the lowest level possible.
   - Structure: Moderator (if `GetMediatorAllowed`), then Branch Head, then Coordinator appoints an independent person. `Subresult == Resolve` at any level exits to "Employee: Update … with outcomes", then "Supervisor: Review updated …", then the main path. The DHET variants add a supervisor-gated revise loop.
   - Where seen: Assessment, Dhet Assessment, Contracting V2/Doj/Dhet.
   - Naming: bookmarks `A1ModeratorReviewDispute`, `A2BranchHeadReviewDispute`, `A3CoordinatorReviewDispute`, `A4UpdateContractingDispute`, `A5SupervisorReviewDispute`.
7. **Two-party agreement with a parallel join** [parallel-consult-join] [two-party-agreement]
   - Structure: `Parallel{ Employee agree?, Supervisor agree? }`. If both approve, continue; if either disagrees, escalate to the Appeal Panel.
   - Where seen: QuarterlyReview and AnnualReview (legacy).
   - BPMN mapping: a parallel gateway split and join, then an exclusive gateway on `a != Approved || b != Approved`.
8. **Conditional skip / optional step** [conditional-skip-step] [feature-flag-subprocess] [settings-driven-optional-step] [flag-driven-optional-approval]
   - Three mechanisms:
     - (a) A FlowDecision on a helper predicate around a step, e.g. `EnableAccountingOfficerStep`, `GetHideBranchHeadReview`, `IsExemptedFromMediatorReview`, `EnableOutcomeLetterSubprocess`, `ExecutePersalSteps` and `CanEmailCopyOfSignedContract`.
     - (b) A FlowDecision on a flag in the previous response, e.g. `.IsDifferentSupervisorSelected` and `.IsExemptionFromModeratorRequested`.
     - (c) The engine-level `Disabled` configuration returns `SkippedDisabled`.
   - Downstream code guards against a skipped step's null response with `x == null ? Approved : x.Result` [null-default-after-skipped-step].
9. **Entry router / re-entry switch** [entry-router-by-request-kind] [re-entry-start-switch] [restart-with-resubmitter]
   - Structure: the StartNode is a decision or switch on the request kind (variation / renewal / new) or on an `In` argument (`persalActionToActivate`) to restart at a specific step. Restart happens through `RestartGovflowProcess` with a resubmitter, and already-completed steps auto-skip (`SkipCompleted`).
   - Where seen: ContractProcessV2/KznOtp/Nhfc and Contracting V2/Doj/Dhet.
10. **External-system wait task with an exception handler** [external-system-wait-task] [integration-exception-handler]
    - Structure: a system activity (`PersalSyncActivity`, `PersalAwaitingProcessingReportActivity`) creates an unassigned system task and a bookmark, and is resumed by the interface with Approved or Declined. Declined → sub-status ReviewPersalRejection → human "Manage Exception" (role "Interface Exception Manager"). ReferredBack retries the sync; Approved forces completion.
    - Where seen: Assessment, Dhet Assessment, Contracting V2/Doj/Dhet.
    - BPMN mapping: a receive task or message catch event, plus an error/exception boundary path to a user task.
11. **Threshold-based approval tier** [threshold-based-approval-tier]
    - Structure: a decision on an amount rule (`VariationRequireCeoApproval`, displayed as "Amount < 500 000?"). Above the threshold: CFO recommends, then CEO approves. Below it: CFO approves.
    - Where seen: the Variation sub-path of the V2 contract family.
12. **Capture → QA loop** [capture-then-QA-loop]
    - Structure: Capturer captures, QA checks; QA ReferredBack → capture again.
    - Where seen: ContractingProcess V1, and Quarterly/Annual (without the loop).
13. **System notification step** [system-email-on-completion] [system-email-on-decline]
    - Structure: a dedicated code activity (`EmailSignedContractActivity`, `EmailSignedReportActivity`, `SendOutcomeLetterActivity`, `EmailDeclinedIctActivity`, `EmailDeclarationIctActivity`) placed just before the end state, sometimes guarded by a setting.
    - BPMN mapping: service/send task.
14. **Guarded sub-status chain** [guarded-substatus-chain]
    - Structure: right after a multi-outcome human step, two or three `UpdateItemSubStatusV2` nodes each carry a `Condition`, so exactly one fires. This is an outcome-to-status mapping without a gateway.
    - Where seen: ICT.
15. **Wait-until-condition loop** [wait-until-condition-loop]
    - Structure: a human step is re-activated until an entity predicate holds (stock available). No timer is involved.
    - Where seen: ICT Step 5.
16. **Due dates and SLAs are data, not flow** [due-date-from-settings]
    - Structure: `DueDate = WfSettings.Get<Step>DueDate(entityId)`, a helper, or the referral response. The engine adds configurable overdue and checkpoint dates.
    - No timer, reminder or escalation constructs exist in any Group D flowchart. A Shesha design should place SLA timers as boundary timer events if they are needed.

**Naming conventions observed**
- Human step DisplayText / ActionText use the form "<Role>: <Verb phrase>", e.g. "Supervisor: Review Performance Agreement" and "Signing Coordinator: Print and Sign".
- BookmarkName is PascalCase or camelCase and unique per process. Step codes appear as prefixes: `A1…`, `E01…` and `X3ManageException` in PMDS; `Step4b…` in ICT.
- ActionType values come from a per-domain enum: `QuarterlyReviewActionType`, `ContractingActionType`, `ContractActionType`, `IctActionType`, `PdpActionType` and `AnnualReviewActionType`.
- Response variables are named `<step>Result` or `<step>Response`, or a single shared `response` variable reused across all steps (the V2 contract family and ICT).
- The `SortIndexOnProgressBar` values step in 10s, with 1000-range values for sub-paths (variation 1010–1050).
- Copy-paste x:Class name collisions are common. Seven files declare a class other than their own: ECDSRAC → AssessmentProcess; AnnualReview → ContractingProcess; V2_Doj → ContractingProcessV2; ContractProcessV2/KznOtp/Nhfc → ContractProcessKznCogta; ContractReport → NotificationProcess. Workflow identity is the definition/resource name, not the class.
