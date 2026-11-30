# Group C: HR, leave, and travel process patterns (from the legacy WWF XAML)

## Contents (generated)
Grep a heading to jump to it, e.g. `grep -n "^### Leave Approval" <file>`.

  - Leave Approval
  - Leave Cancellation
  - Leave Reschedule
  - Leave Routing Verification
  - PERSAL Interface Report Upload
  - Travel Booking
  - Travel Booking Cancellation
  - Subsistence & Travel (S&T) Claim
  - Travel Application (pre-approval to travel)
  - Job Posting (Recruitment)
  - Declaration of Interest
- Cross-family patterns (Group C)


Source repo: `PD-SmartGov/app` (the legacy repository; ask for its local path or `legacyRepo` in `.claude/workflow-architect.json`). All file paths below are relative to that folder.
Method: every `.xaml` file was flattened into a node/edge activity graph with `research/legacy/tools/groupc_wwf_graph.py`, which strips view-state and resolves `x:Reference` targets and `FlowSwitch` `x:Key` cases. `groupc_compact.py` gives a one-line-per-node view. Client variants were compared at activity-signature level with `groupc_sigdiff.py`, then the graphs were read by hand. Adjacent C# files were opened only to check statuses, roles and helper predicates.

**Conventions used in every card**
- **Item status** is `bgw:UpdateItemStatus Status=[n]`. The values come from `boxfusion.GovFlow/Domain/Enums/RefListSubmissionStatus.cs`: 1 Draft, 2 Submitted, 3 Approved, 4 Declined (5 Retracted, 6 Cancelled and others exist). `UpdateItemStatus.cs` also deletes the item's check-in items whenever the new status is not Draft or Submitted.
- **Sub-status** is `bgw:UpdateItemSubStatus SubStatus=[...]` and uses a reference list owned by the module (for example `TravelRequestStatus` or `StClaimStatus`).
- **Response outcomes** are `RefListHumanResponseType`: Approved, Declined, ApprovedWithModifications, ReferredBack and Restarted. Almost every human step is followed by a `FlowSwitch` on `response.Result`.
- **"Data-driven step"** means a `ssw:DataDrivenHumanActivityV3` (V2 in Recruitment) identified by `ConfigurationUid`. When the XAML gives no `Assignees`, the assignee comes from step configuration stored outside the XAML. Those assignees are **not visible** in this evidence.
- **SLA:** a `DueDate` or `CheckpointDate` set on a step (for example `WfSettings.GetApproveDueDate()`) is a deadline attribute only. No timer boundary events or escalation activities appear in any Group C XAML file.

---

### Leave Approval

- **Files:**
  - Canonical: `boxfusion.GovFlow.eLeaveRequests/Services/WWF/LeaveApprovalProcess.xaml`
  - Variants: `boxfusion.GovFlow.eLeaveRequests/Services/WWF/LeaveApprovalProcessPERSAL.xaml` (a substantially re-engineered "v2" with PERSAL integration) and `boxfusion.GovFlow.eLeaveRequests/Services/WWF/BeyondWaterLeaveApprovalProcess.xaml` (a client-specific minimal flow).
- **Domain entity / item type:** `LeaveRequest` (argument `requestId`). The sub-status reference list is `RefListLeaveRequestStatus` (`ess.eLeaveResuest`). It holds values such as AwaitingPersalResponse, ReviewPersalRejection, HourlyParked and AwaitingPERSALoutput, but the canonical XAML only sets the main Status.
- **Initiation:** C# `LeaveWorkflowHelper.StartWorkflow(...)` starts the process. It passes `requestId`, `recommenderRoleId` and `approverRoleId`, and in the PERSAL variant optionally `actionTypeToActivate`. The workflow's first human step is the applicant's own "Capture leave details" (Draft).
- **Actors / roles:**
  - Applicant: `GovflowAssignee.SingleEmployee(currentUserId)`.
  - HR Verifier: `SingleWorkflowRole("Leave Approval","Verifier")` plus `PreferredAssigneeResolvers = LocationSpecificAssigneeResolver`.
  - Recommender: `SinglePost(recommenderRoleId)`.
  - Approver: `SinglePost(approverRoleId)`.
  - PERSAL Capturer: an employee chosen by `AutoSelectCapturerActivity`. If none is chosen, the step goes to an empty assignee list, which is a pool.
  - QA: an employee chosen by `AutoSelectQAActivity`, with the location-specific resolver.
  - PERSAL Authoriser: `SingleWorkflowRole("Leave Approval","PERSAL Authoriser")`, location-specific.
  - **Supervisor-hierarchy resolution** (C# `Services/Extensions/EmployeeExtensions.cs`):
    - The recommender is the closest `SupervisorRole` above the applicant's most senior post. That post must have an active appointment and must not be held by the applicant, so vacant posts are skipped.
    - The approver is the recommender itself if the recommender (or the applicant) holds the "OneStepApprover" or "ApplicantOneStepApprover" workflow role. Otherwise the approver is the last post found walking up the chain from the recommender's supervisor to the nearest post holding the OneStep or TwoStep approver role.
- **Ordered main path (canonical):**
  1. `ssw:AddItemsToProgressIndicator` → "Leave Approval Process". This builds the progress bar up front, with a step included only when its condition holds: Verify only if `NeedVerify`, Recommend only if `recommenderRoleId <> approverRoleId`, Authorize only if `RequiresPERSALAuthorization`.
  2. "Skip?" decision. If the Draft step is already completed, replay its stored response. Otherwise set `skipCompleted=False` and run step 3.
  3. DataDrivenHumanActivityV3 → "Capture leave details" (Draft) → Applicant → `draftResponse`.
  4. UpdateItemStatus → 2 (Submitted).
  5. `draftResponse.NeedVerify`? → DataDriven "Verify" (HR Verifier). Approved continues. ReferredBack goes to Draft.
  6. `recommenderRoleId = approverRoleId`? If true, skip to step 8.
  7. DataDriven "Recommend" (Recommender). Approved continues. Declined sets status 4. ReferredBack goes to Draft.
  8. DataDriven "Approve" (Approver). Approved continues. Declined sets status 4. ReferredBack goes to Draft.
  9. "Approved with full pay?" If not, `AddItemsToProgressIndicator` (placeholder `add-authorize-step`) adds the Authorize step dynamically.
  10. Code activity `ApplyLeaveActivity`, which charges the leave balance.
  11. `AutoSelectCapturerActivity` → DataDriven "Capture to PERSAL" (Capturer). Default goes to QA. ReferredBack goes to Draft.
  12. If no QA has been selected yet, `AutoSelectQAActivity` → DataDriven "Quality Assure". Approved continues. Declined goes back to **Capture to PERSAL**. ReferredBack goes to Draft.
  13. `RequiresPERSALAuthorization`? → DataDriven "Authorize" (PERSAL Authoriser). Approved sets status 3. Declined goes back to **Capture to PERSAL**. ReferredBack goes to Draft.
  14. UpdateItemStatus → 3 (Approved).
- **Decision points:**
  - Skip-completed guard before every human step: `skipCompleted And LeaveWorkflowHelper.IsStepCompleted(requestId, <StepType>)`. `IsStepCompleted` returns true for Draft, Recommend and Approve when `request.GetAutoApprove()`.
  - Verification needed: `draftResponse.NeedVerify`.
  - Recommend step collapses when recommender and approver are the same post: `recommenderRoleId = approverRoleId`.
  - Full pay: `approverResponse.ApprovedWithFullPay`.
  - Authorisation needed: `LeaveWorkflowHelper.RequiresPERSALAuthorization(requestId)`. True when the leave type requires it, or when it requires it if approved without pay and the leave is WithoutPay.
  - QA not yet chosen: `selectQAResponse Is Nothing Or ... PersonId = 0`.
- **Approval / rejection / refer-back loops:**
  - Every ReferredBack goes to a shared node that resets `skipCompleted=False` and then returns to Draft.
  - QA Declined and Authorize Declined loop to **Capture to PERSAL**, not to the applicant. This is a maker-checker rework loop.
  - After a resubmission the skip guards fast-forward through steps that were already completed.
- **Escalation, timeouts, delegation, cancellation, exception handling:** Only `DueDate` SLAs are set (Verify, Recommend, Approve, Capture, QA, Authorise). There is no explicit escalation or exception path. Cancellation is a separate process, "Leave Cancellation".
- **Parallel / multi-instance work:** None.
- **Status / sub-status updates:** 2 after Draft, 3 on final approval, 4 on decline. No sub-status updates in the canonical file.
- **Completion conditions:** Approved (status 3) after QA, or after Authorize when authorisation is required. Declined (status 4) by the Recommender or the Approver.
- **Client-variant differences:**
  - **LeaveApprovalProcessPERSAL**
    - Entry is a `FlowSwitch` on argument `actionTypeToActivate`. `ReviewPersalRejection` jumps straight to the "Review and manage rejection" step. The default runs the full flow.
    - The progress items come from a helper (`PersalLeaveProgressIndicatorItems`).
    - "Route Incorrect?" (`NeedVerifyLeaveRouting` = `RouteIsIncorrect`) adds a data-driven "Verify Leave Routing" step. Afterwards the flow **re-resolves** the recommender and approver (`GetRecommenderId` and `GetApproverId`).
    - The skip-completed guards are replaced by `AutoApprove(requestId)` decisions, which replay stored responses when the request is auto-approved.
    - New optional steps:
      - "Acknowledge leave request", for DG or DDG applicants when the leave type requires it.
      - "Verify Attachments", before approval and/or after approval, depending on leave-type settings.
      - "Acknowledge Leave Without Pay". Its ReferredBack goes through a second `FlowSwitch` on `ackResponse.SendBackTarget`, sending the item back to either the **Approver** or the **Applicant**.
    - `RequireRecommendStep` replaces the recommender-equals-approver test.
    - Response override on the Recommend step: `If(ProceedWhenRecommenderDeclines And Declined, Approved, result)`, so a decline can be configured to be treated as a recommendation.
    - "Is leave for hours?" sends hourly leave through `AwaitHourlyLeavesActivity` and then status 3. **This path skips Approve.**
    - Decline runs `ReleaseCurrentLeaveCreditsActivity` before setting status 4.
    - There are no Capture, QA or Authorize human steps. They are replaced by the PERSAL integration block:
      - "Process Manually?" → status 3.
      - "Is Bulk Generated" → "Can Submit To PERSAL?" (setting `AllowBulkGeneratedLeavesToPERSAL`).
      - "Has Awaiting PERSAL Output Activity" chooses file mode (`GeneratePERSALInputActivity` → `AwaitingPERSALOutputActivity`) or direct mode (`PersalSyncActivity`).
      - On Approved: `PersalAwaitingProcessingReportActivity` → "Success?" (`Not IsRejected`) → status 3. Otherwise go to Review.
      - "Review and manage rejection" (data-driven) has three outcomes. Approved means "accept the rejection": release credits and set status 4. ApprovedWithModifications waits for the processing report. The default **resubmits to PERSAL**.
  - **BeyondWaterLeaveApprovalProcess:** Draft → status 2 → data-driven "Approve", with no explicit assignee (comes from configuration).
    - Approved → `ApplyLeaveActivity` → "Capture and verify on Pastel", a different payroll system. Default sets status 3. ReferredBack goes to Draft.
    - Declined sets status 4. ReferredBack goes to Draft.
    - There is no verify, recommend, QA, authorise or skip logic.
- **Reusable patterns observed:** [draft-step-then-submit] [approve-reject-referback-switch] [refer-back-to-initiator] [supervisor-hierarchy-routing] [collapse-same-actor-steps] [conditional-skip-step] [skip-completed-replay] [dynamic-progress-indicator] [auto-assign-worker] [maker-checker-rework-loop] [external-system-integration] [async-wait-for-external-response] [review-external-rejection] [re-entry-point-switch] [send-back-target-choice] [response-override-by-config] [status-update-step] [system-side-effect-activity] (ApplyLeave and ReleaseCredits)
- **Evidence quality:** The graph wiring, conditions, assignees and statuses are **Confirmed** from the XAML. Recommender and approver resolution is **Confirmed** from C#. Who the data-driven steps without assignees go to is **Inferred** (from configuration not in the repo).

---

### Leave Cancellation

- **Files:**
  - Canonical: `boxfusion.GovFlow.eLeaveRequests/Services/WWF/CancellationLeaveProcess.xaml`
  - Variant: `boxfusion.GovFlow.eLeaveRequests/Services/WWF/CancellationLeaveProcessPERSAL.xaml`
- **Domain entity / item type:** A new version of `LeaveRequest` (`requestId`) that cancels the previous version.
- **Initiation:** The initiator (argument `initiatorId`) does a data-driven Draft step, "Initiate cancellation". The start arguments carry flags describing what the original leave had been through: `wasRecommended`, `wasApproved` and `wasCaptured`.
- **Actors / roles:** Initiator `SingleEmployee(initiatorId)`, plus the same Recommender, Approver, Capturer (auto-selected), QA (auto-selected) and PERSAL Authoriser as in Leave Approval.
- **Ordered main path (canonical):**
  1. "Skip?" on Draft → "Initiate cancellation" (Initiator).
  2. `AddItemsToProgressIndicator`. Items are included only for steps the original leave actually went through. For example "Recommend Cancellation" appears only if `wasRecommended` and the recommender differs from the approver.
  3. Code `CancelPreviousVersionOfLeaveActivity`.
  4. Status 2.
  5. `wasRecommended`? If false: `ReleaseLeaveCreditsActivity` → status 3 (end).
  6. Recommender equals approver? If false: HumanActivity "Recommend Cancellation" (`ActionControlName Lr/RecommendCancellation`, Recommender). Approved goes to step 7. Declined goes to step 9.
  7. `wasApproved`? If false: release credits → status 3. If true: HumanActivity "Approve Cancellation" (Approver).
  8. Approve Cancellation Approved → `ReleaseLeaveCreditsActivity` → `wasCaptured`? If false: status 3. If true: Auto-select capturer → "Capture to PERSAL" → QA (auto-select) → Authorize if required → status 3.
  9. Declined (recommend or approve) → `ResumePreviousVersionOfLeaveActivity` → status 4.
- **Decision points:** `wasRecommended`, `wasApproved`, `wasCaptured`, `recommenderRoleId = approverRoleId`, `RequiresPERSALAuthorization(requestId)`, plus the skip-completed guards (`IsStepCompleted`).
- **Approval / rejection / refer-back loops:**
  - There is **no ReferredBack case** in any switch.
  - QA Declined and Authorize Declined loop to Capture to PERSAL (maker-checker).
- **Escalation, timeouts, delegation, cancellation, exception handling:** DueDate SLAs only. The defining feature is version supersession: cancel the old version at the start, and **resume it if the cancellation is declined**.
- **Parallel / multi-instance work:** None.
- **Status / sub-status updates:** 2 at start, 3 when the cancellation completes, 4 when it is declined.
- **Completion conditions:**
  - Cancellation approved (status 3), reached by any of:
    - the original leave was never recommended;
    - it was recommended but never approved;
    - it was approved but never captured;
    - the full capture, QA and authorise path completed.
  - Cancellation declined (status 4), with the previous version resumed.
- **Client-variant differences (PERSAL):**
  - Re-entry switch on `actionTypeToActivate` (ReviewPersalRejection).
  - Data-driven steps instead of plain HumanActivity, and progress items from a helper.
  - No skip guards.
  - After approval and credit release, "PrevVersionsWereSynchronized?" decides whether PERSAL sync is needed. If not, status 3. If so, it uses the same file-or-direct PERSAL block as Leave Approval PERSAL.
  - Review-rejection outcomes: Approved means accept the rejection, resume the previous version and set status 4. ApprovedWithModifications sets status 3. The default resubmits.
  - There is no capture, QA or authorise human chain.
- **Reusable patterns observed:** [cancellation-subprocess] [version-supersession] (cancel previous version, resume it on decline) [retrace-prior-approvals] (re-run only the steps the original went through) [compensation-on-approve] (release credits) [conditional-skip-step] [skip-completed-replay] [maker-checker-rework-loop] [external-system-integration] [review-external-rejection] [re-entry-point-switch]
- **Evidence quality:** **Confirmed** from the XAML. The meaning of the `was*` flags is inferred from their names and the progress-item construction.

---

### Leave Reschedule

- **Files:**
  - Canonical: `boxfusion.GovFlow.eLeaveRequests/Services/WWF/RescheduleLeaveProcess.xaml`
  - Variant: `boxfusion.GovFlow.eLeaveRequests/Services/WWF/RescheduleLeaveProcessPERSAL.xaml`
- **Domain entity / item type:** A new version of `LeaveRequest` that replaces the earlier dates.
- **Initiation:** As for Leave Approval (same 5 arguments). The first activity is `CancelPreviousVersionOfLeaveActivity`.
- **Actors / roles:** The same as Leave Approval.
- **Ordered main path (canonical):** Structurally a **copy of the canonical Leave Approval** graph with two additions:
  - `CancelPreviousVersionOfLeaveActivity` runs before the progress indicator.
  - `ReleaseLeaveCreditsActivity` runs right after the Approve step's Approved outcome and before "Approved with full pay?". It releases the credits the old version had consumed.
  - Everything else is identical: Draft → status 2 → Verify? → Recommend or Approve → ApplyLeave → Capture to PERSAL → QA → Authorize? → status 3.
- **Decision points:** The same as Leave Approval.
- **Approval / rejection / refer-back loops:**
  - ReferredBack goes to Draft, resetting `skipCompleted`.
  - QA and Authorize declines go back to Capture.
- **Escalation, timeouts, delegation, cancellation, exception handling:** DueDate SLAs. Note that a Declined reschedule sets status 4 **without** `ResumePreviousVersionOfLeaveActivity`. That is unlike Leave Cancellation, and is confirmed in both files. If the old version gets restored, it must happen in C#.
- **Parallel / multi-instance work:** None.
- **Status / sub-status updates:** 2, 3 and 4 as in Leave Approval.
- **Completion conditions:** Approved (status 3) or Declined (status 4).
- **Client-variant differences (PERSAL):**
  - Re-entry switch, the same as the other PERSAL variants.
  - Draft is a plain `HumanActivity`.
  - Verify → optional Acknowledge → Recommend or Approve. Recommend Declined → `ReleaseCurrentLeaveCreditsActivity` → status 4.
  - Approve Approved → `ReleaseLeaveCreditsActivity` → `ApplyLeaveActivity` → optional Verify Attachments → "Approved without pay?" → Acknowledge LWOP, with a send-back target of Approver or Applicant → "Process Manually?" → PERSAL block.
  - It has the same rejection-review semantics as Leave Approval PERSAL, but no bulk-generated check.
- **Reusable patterns observed:** [version-supersession] [compensation-on-approve] [refer-back-to-initiator] [supervisor-hierarchy-routing] [skip-completed-replay] [maker-checker-rework-loop] [external-system-integration] [send-back-target-choice] [re-entry-point-switch]
- **Evidence quality:** **Confirmed** from the XAML. The canonical file's `x:Members` block did not parse with the tool but was confirmed by grep: the same 5 arguments.

---

### Leave Routing Verification

- **Files:** `boxfusion.GovFlow.eLeaveRequests/Services/WWF/LeaveRoutingVerificationProcess.xaml` (single file).
- **Domain entity / item type:** A leave-routing review item, whose type is not named in the XAML. It has no arguments. The action types come from the `LeaveRoutingVerificationActionType` enum.
- **Initiation:** Data-driven step "Initiate Leave Routing Review" (`IsDraftStep='True'`).
- **Actors / roles:** Data-driven only. No assignees appear in the XAML.
- **Ordered main path:**
  1. DataDriven "Initiate Leave Routing Review" (Draft).
  2. `ssw:UpdateItemStatus` → 2.
  3. DataDriven "Verify Leave Routing" (result captured but never evaluated).
  4. `ssw:UpdateItemStatus` → 3.
- **Decision points:** None.
- **Approval / rejection / refer-back loops:** None. The response is ignored.
- **Escalation, timeouts, delegation, cancellation, exception handling:** None.
- **Parallel / multi-instance work:** None.
- **Status / sub-status updates:** 2 after the draft, 3 at the end.
- **Completion conditions:** Always ends Approved (3).
- **Client-variant differences:** None.
- **Reusable patterns observed:** [draft-step-then-submit] [single-review-task] [status-update-step]. This file uses C# expressions (`CSharpValue`) and `ssw:UpdateItemStatus` instead of `bgw:`, which suggests a newer authoring generation.
- **Evidence quality:** **Confirmed**.

---

### PERSAL Interface Report Upload

- **Files:** `boxfusion.GovFlow.eLeaveRequests/Services/WWF/PersalInterfaceReportUpload.xaml` (single file).
- **Domain entity / item type:** A PERSAL processing-report upload item (argument `entityId`). Action type `PersalProcessActionType.UploadReport`.
- **Initiation:** System or user creation; the XAML gives no Draft step.
- **Actors / roles:** Data-driven (from configuration).
- **Ordered main path:**
  1. UpdateItemStatus → 2.
  2. DataDriven "Upload PERSAL report".
  3. UpdateItemStatus → 3.
- **Decision points:** None.
- **Approval / rejection / refer-back loops:** None.
- **Escalation, timeouts, delegation, cancellation, exception handling:** None.
- **Parallel / multi-instance work:** None.
- **Status / sub-status updates:** 2, then 3.
- **Completion conditions:** Completes after the upload.
- **Client-variant differences:** None.
- **Reusable patterns observed:** [single-human-task-process] [external-system-integration] (manual upload that feeds `PersalAwaitingProcessingReportActivity` in the leave flows; inferred from the shared PERSAL processing-report concept)
- **Evidence quality:** The graph is **Confirmed**. The link to the leave flows is **Inferred**.

---

### Travel Booking

- **Files:**
  - Canonical: `boxfusion.GovFlow.eTravelBooking/Services/Workflow/TravelProcess.xaml`
  - Variants: `boxfusion.GovFlow.eTravelBooking/Services/Workflow/TravelProcessDOJ.xaml`, `boxfusion.GovFlow.eTravelBooking/Services/Workflow/TravelProcessECDC.xaml`, `boxfusion.GovFlow.eTravelBooking/Services/Workflow/TravelProcessECDEDEA.xaml`
- **Domain entity / item type:** `TravelRequest` (`travelId`). The sub-status reference list is `TravelRequestStatus`: Draft, InProgress, Completed, Declined, ReferredBack, PendingCancellation, CancelledBefore/AfterOrder, PendingAmendment and Amended.
- **Initiation:** Initiator "Request Quote" (`IsDraftStep`, `SingleEmployee(currentUserId)`). The argument `resubmitTo` (string) lets a resubmission jump straight back to a given stage.
- **Actors / roles:**
  - Initiator: `SingleEmployee(currentUserId)`.
  - Initiator and traveller: `WfSettings.InitiatorAndTravellerAssignees(travelId)`.
  - Verifier: `SingleWorkflowRole("Travel Booking","Verifier")`.
  - Recommenders and approvers: lists computed in C# (`WfSettings.GetRecommenders` and `GetApprovers` → `ITravelProcess.Get*ToRespond`), with types Primary approver, Alternate approver and Budget approver. Each item supplies its own assignee, bookmark and action type.
  - Agent Receiver: `"Travel Booking","Travel Agent Receiver"`.
  - Travel Agent: `GetTravelAgentAssignees`, or auto-assigned with `TravellerPostLevelAssigneeResolver`.
  - QA1: data-driven.
  - QA2: `"Travel Office Level 2 Check"`.
  - Order Approver: `"Order Approver"` plus `BookingCategorySpecificAssigneeResolver`.
- **Ordered main path (canonical):**
  1. Resubmit router: a chain of FlowDecisions on `resubmitTo`. "accept_quote" goes to Accept Quote, "approval" to the approver fan-out, "quote" to agent assignment, "verify" to Verify Booking, and "voucher" to Issue Voucher. Otherwise continue.
  2. Status 1, sub-status Draft, progress indicator (`WfSettings.ProgressIndicatorItems`).
  3. DataDriven "Request Quote" (Initiator).
  4. Assign `isAfterHours = IsAfterHoursBooking(travelId)`.
  5. "Return to Order Approve?" (`NeedDirectReturnToOrderApprover`: the previous Order Approver referred the request back and no budget or itinerary has changed since). If true, go straight to Verify Booking (step 11).
  6. Status 2, sub-status InProgress.
  7. "Attach Invitation needed?" If true, run a `Parallel` with two branches:
     - "Attach Motivation" (Initiator and traveller).
     - An inner Flowchart, "Recommend, Capture Quote and Accept Quote" (see step 8).
     After the Parallel, "Refer back to initiator?" goes to InProgress and then Request Quote, or on to approvers.
  8. Otherwise: DataDriven "Verify Booking" (`VerifyBeforeApproval`, Verifier). ReferredBack goes to Request Quote.
     - "Recommendation disabled?" If not: Assign `approvers = GetRecommenders` → `ParallelForEach<TravelApprover>` "Recommender: Respond" → `CancelActiveApproverSteps` → switch. ReferredBack goes to Request Quote. Restarted repeats the fan-out.
     - "Assign Automatically?" If not, DataDriven "Assign Agent" (Agent Receiver).
     - DataDriven "Capture Quote" (Agent). ReferredBack goes to Request Quote.
     - DataDriven "Accept Quote" (Initiator and traveller). ReferredBack ("Send for Requote?") goes back to Capture Quote.
  9. Approvers: Assign `approvers = GetApprovers` → `ParallelForEach` "Approver: Respond". Inside each branch: if not Declined and `AllPrimaryOrAlternateResponded`, call `CancelActivePrimaryAndAlternateApproverSteps`. Completion condition: `ReferredBack Or Restarted Or WfSettings.ApproverAndBudgetOwnersResponded(travelId)`. Then `CancelActiveApproverSteps` → switch: ReferredBack goes to Request Quote, Restarted repeats the fan-out.
  10. "Need QA" (`NeedQa` = there are policy deviations, and not escalated) → DataDriven "Quality Assure Level 1".
      - Declined is a Declined end. Restarted goes back to approvers.
      - "Need QA2?" (QA1 answered ApprovedWithModifications) → "Quality Assure Level 2" (ResubmittableHumanActivity). Declined is a Declined end. Restarted goes back to approvers. The default goes to Verify Booking.
  11. If no QA: "Need Approve Order?" (`Not WasEscalatedToApprover And Not isAfterHours`) goes to Verify Booking. Otherwise set sub-status Completed (unless after hours) and go to Issue Voucher.
  12. Verify Booking (data-driven).
      - ReferredBack goes to Request Quote.
      - ApprovedWithModifications goes to "Approve Order" (Order Approver). There, Restarted goes to approvers, ReferredBack goes to Request Quote, and the default continues as below.
      - Default: sub-status Completed → `MarkParentAsAmended` (InvokeMethod).
  13. DataDriven "Issue Voucher" (Travel Agent). "Requires Requote?" (ApprovedWithModifications) → "Update Quote" (Agent; ReferredBack goes to InProgress and then Request Quote) → "Review Requote" (Initiator and traveller) → back to Issue Voucher.
  14. "Approve Order after Voucher?" (`isAfterHours And Not WasEscalatedToApprover`) → Verify Booking → optional Approve Order. Otherwise: sub-status Completed → `UpdateItemStatusV3` Approved (`SetCompletedDate`).
- **Decision points:** `resubmitTo = "..."` (5 targets), `NeedDirectReturnToOrderApprover`, `NeedsAttachInvitation`, `Not EnableRecommendationProcess`, `AssignTravelAgentAutomatically`, `NeedQa And Not WasEscalatedToApprover`, `NeedQa2`, `Not WasEscalatedToApprover And Not isAfterHours`, `isAfterHours And Not WasEscalatedToApprover`, plus response checks (`= ReferredBack`, `= ApprovedWithModifications`, `= Declined`).
- **Approval / rejection / refer-back loops:**
  - ReferredBack from Verify, recommenders, Capture Quote, approvers, Approve Order or Update Quote returns to **Request Quote**, through the sub-status InProgress node.
  - The Requote loop is Accept Quote → Capture Quote. After the voucher it is Update Quote → Review Requote → Issue Voucher.
  - **Restarted** means an escalation back to approvers. Order Approver, QA1 or QA2 can send the request back to the approver fan-out. `WasEscalatedToApprover` then suppresses the Order Approver and QA on the second pass.
- **Escalation, timeouts, delegation, cancellation, exception handling:**
  - SLA `DueDate` and `CheckpointDate` on most steps (`ProvideQuoteDueDate`, `ProvideVoucherDueDate`, `Qa2DueDate` and so on).
  - Escalation is the user-chosen "Restarted" response described above; there is no timer.
  - After-hours bookings **reorder** the stages: the voucher is issued first and the order is approved afterwards.
  - Cancellation is a separate process, "Travel Booking Cancellation".
- **Parallel / multi-instance work:**
  - The `Parallel` motivation-plus-quote block.
  - `ParallelForEach` recommenders and approvers. The approver completion condition is quorum-based: all budget owners must approve, AND either any alternate approver approves or all primary approvers approve. Early exit happens on any ReferredBack or Restarted.
  - After the fan-out, `CancelActiveApproverSteps` withdraws the outstanding tasks.
- **Status / sub-status updates:**
  - Status: 1 (Draft) at start, 2 after the request, Approved at the end through `UpdateItemStatusV3` with `SetCompletedDate`.
  - Sub-status: Draft, InProgress (on submit and on every refer-back), Completed, Declined.
  - **Quirk:** the Declined end node is named "Set status to Declined" but sets `Status=[RefListSubmissionStatus.Approved]`, then sets sub-status Declined.
- **Completion conditions:** Approved/Completed after Issue Voucher (and after Approve Order for after-hours bookings). Declined after QA1 or QA2 decline. An approver's "Declined" response has no explicit end node. The `Decline?` decision only has a False branch, so the effect of a decline depends on C# helpers such as `ApproverAndBudgetOwnersResponded`, which keep the fan-out from completing (**Inferred**).
- **Client-variant differences:**
  - **DOJ:**
    - Removed: resubmit router, Verify-before-approval, Attach-motivation Parallel, QA1/QA2, Verify Booking, Approve Order and after-hours logic.
    - Added gates: "Requires Travel Agent?" (`RequiresTravelAgent`), "Requires Recommendation?" (`RequireRecommendationProcess`) and "Requires Approval?" (`RequireApprovalProcess`).
    - The recommender `ParallelForEach` completes on `RequiredRecommendersResponded`.
    - Order: Request Quote → status 2 → `ProgressIndicatorItemsDoj` → recommenders → agent and quote → accept → approvers → voucher (if an agent is needed) → `MarkParentAsAmended` → Completed/Approved.
    - There is no Declined end.
  - **ECDC:**
    - A single "Recommend Booking" step (Supervisor), skipped when `NeedToSkipRecommenderStep` ("Is Traveler/Initiator post level higher than Recommender's post Level?").
    - The **approvers run before the quote**.
    - Capture Quote → "Review and Accept Quotation", followed by manual external-system steps:
      - "Capture purchase order in the PROMUN System"
      - "Authorise the purchase order in PROMUN"
      - "Capture the order details and upload the purchase order document on SmartGov"
    - Code `EmailOrderToTravelAgentActivity` → Issue Voucher → "Confirm Booking As Complete".
    - The requote check uses the response from Confirm Booking.
  - **ECDEDEA:**
    - ECDC plus "QA and Email Itineraries to Travel Agent" (SCM) right after submission.
    - "SCM: Approve Request" and "SCM: Approve Booking" after the approvers (each ReferredBack goes to Request Quote).
    - `CreateEafApprovalsActivity` after Capture Quote.
    - "Verify Budget" after Accept Quote.
    - "Needs EAF Approval?" leads to a **sequential `ForEach`** over `TravelProcessECDC.GetAllApproversModel` ("Approve Expenditure"). Declined goes to `UpdateItemStatusV3 Declined`.
    - Then "Sign Requisition Form (RQAT)" → PROMUN PO capture → "Pre-Authorise" → "ICU: Verifier" → "Generate and Upload LOGIS Order" → Authorise PO in PROMUN → Upload PO → Email agent → Voucher → Confirm Complete.
    - ReferredBack from Pre-Authorise or LOGIS goes back to **PROMUN capture**, not to the initiator.
- **Reusable patterns observed:** [resubmit-to-stage-router] [draft-step-then-submit] [refer-back-to-initiator] [requote-loop] [parallel-quorum-approval] [cancel-outstanding-parallel-tasks] [escalate-back-to-approvers (Restarted)] [skip-step-if-already-escalated] [conditional-skip-step] [manual-vs-auto-assignment] [parallel-independent-branches] [external-system-manual-steps] (PROMUN, LOGIS) [sequential-dynamic-approver-chain] (EAF) [post-level-based-skip] [status-plus-substatus] [system-side-effect-activity] (MarkParentAsAmended, EmailOrderToTravelAgent) [time-window-reordering] (after-hours)
- **Evidence quality:** Wiring is **Confirmed** from the XAML. Helper semantics (`ApproverAndBudgetOwnersResponded`, `NeedQa`, `WasEscalatedToApprover`, `IsAfterHoursBooking`, `NeedDirectReturnToOrderApprover`) are **Confirmed** from `Services/Workflow/WfSettings.cs` and `TravelProcess.cs`. How an approver decline takes effect is **Inferred**.

---

### Travel Booking Cancellation

- **Files:**
  - Canonical: `boxfusion.GovFlow.eTravelBooking/Services/Workflow/CancelTravelProcess.xaml`
  - Variants: `boxfusion.GovFlow.eTravelBooking/Services/Workflow/CancelTravelProcessDOJ.xaml`, `boxfusion.GovFlow.eTravelBooking/Services/Workflow/CancelTravelProcessECDC.xaml`
- **Domain entity / item type:** A `TravelRequest` of sub-type RequestToCancel, which is a child of the original booking (`ParentRequest`).
- **Initiation:** Status 1 → InvokeMethod `WfSettings.StartCancellation(travelId)` → "Cancellation Request Created" (ResubmittableHumanActivity, initiator). The action type reuses `TrvlActionType.RequestQuote`.
- **Actors / roles:** Initiator; the parent booking's budget owners (`GetParentBudgetOwners`, multi-instance); the travel agent (`GetTravelAgentAssignees` with `TravellerPostLevelAssigneeResolver`); and a data-driven "Verify Process Cancellation" step.
- **Ordered main path (canonical):**
  1. Status 1.
  2. StartCancellation.
  3. "Cancellation Request Created".
  4. Status 2, sub-status InProgress.
  5. "Is Travel already approved?" (`SomeoneAlreadyApprovedParent`). If false, go to step 8.
  6. InvokeMethod `NotifyApproverAboutCancellation` → "Voucher had been issued?" (`VoucherWasIssued`).
     - If no: `NotifyBudgetOwnersAboutCancellation` → step 8.
  7. If yes: `ParallelForEach` over parent budget owners, "Budget Owner Process Cancellation Request" (no completion condition, so all must complete) → DataDriven "Verify Process Cancellation" → HumanActivityV3 "Process Cancellation Request" (Travel Agent).
  8. InvokeMethod `CancellationApproved` → status 3 → sub-status Completed.
- **Decision points:** `SomeoneAlreadyApprovedParent(travelId)` and `VoucherWasIssued(travelId)`. ECDC also has `SomeoneAlreadyRecommendedParent(travelId)`.
- **Approval / rejection / refer-back loops:** None. Step responses are not bound or evaluated, so every path ends Approved. `WfSettings.CancellationDeclined` exists in C# but is not called from any of the three XAML files.
- **Escalation, timeouts, delegation, cancellation, exception handling:** None in the XAML. SLA helpers `ApproveCancellationDueDate` and `ProcessCancellationDueDate` exist in C# but are not referenced here.
- **Parallel / multi-instance work:** The canonical file has a budget-owner `ParallelForEach` where all must respond.
- **Status / sub-status updates:** 1, then 2 with InProgress, then 3 with Completed.
- **Completion conditions:** A single end state, "cancellation approved".
- **Client-variant differences:**
  - **DOJ:** No budget-owner parallel step or verify step. If a voucher was issued: a data-driven "Process Cancellation Request" (Travel Agent) → CancellationApproved.
  - **ECDC:**
    - Draft step is data-driven.
    - "Is Travel already recommended?" → "Recommend Cancellation".
    - "Is Travel already approved?" → `AddItemsToProgressIndicator` (`CancellationProgressIndicatorItems`) → "Approve Cancellation".
    - Then, if a voucher was issued, a 5-step manual PROMUN chain: "Issue the cancellation fee" → "Capture the cancellation order in PROMUN" → "Check cancellation order for compliance in PROMUN" → "Authorise cancellation order in PROMUN" → "Capture the cancellation order details and upload the order document on SmartGov".
    - There are no notify InvokeMethods.
- **Reusable patterns observed:** [cancellation-subprocess] [retrace-prior-approvals] (only involve recommenders or approvers if the parent was already recommended or approved) [notify-instead-of-approve] [conditional-skip-step] (voucher issued) [parallel-all-must-complete] [external-system-manual-steps] [system-side-effect-activity] (StartCancellation, CancellationApproved)
- **Evidence quality:** **Confirmed**.

---

### Subsistence & Travel (S&T) Claim

- **Files:**
  - Canonical: `boxfusion.GovFlow.eSubsistenceTravelClaims/Workflow/SubsistenceTravelClaimProcess.xaml`
  - Variants: `boxfusion.GovFlow.eSubsistenceTravelClaims/Workflow/SubsistenceTravelClaimProcessDBE.xaml`, `SubsistenceTravelClaimProcessDHET.xaml`, `SubsistenceTravelClaimProcessDOJ.xaml`, `SubsistenceTravelClaimProcessDOL.xaml` and `SubsistenceTravelClaimProcessECSRAC.xaml` (same folder).
- **Domain entity / item type:** `SubsistenceTravelClaim` (`entityId`). The sub-status reference list is `StClaimStatus`: AwaitingPersalResponse, ReviewPersalRejection, Completed.
- **Initiation:** DataDriven "Prepare Claim" (`SingleEmployee(currentUserId)`). The capturer may be someone other than the claimant.
- **Actors / roles:**
  - Capturer: `SingleEmployee(currentUserId)`.
  - Initiator and claimant: `InitiatorAndClaimantAssignees`.
  - Supervisor: `SupervisorApproveAssignee`.
  - Transport Verifier: `SingleWorkflowRole("Subsistence & Travel Claims","S&T: Transport Verifier")`.
  - Verifier and Budget verifier: data-driven.
  - EAF budget approvers: a computed list (`GetAllApproversModel` → budget approver kinds such as ProgrammeManager or SubProgrammeManager, resolved to budget-segment or person assignees).
  - First, Second and Third approvers (PM, CFO and Accounting Officer/DG/HoD): posts via `GetFirst/Second/ThirdApproverPost`, with action text from a helper.
  - **Pre-signatories** per approver post (`AddPresignatoriesActivity` → `PresignatoryService.GetPresignatories(post, actionType, claim)`): employees who QA the claim before the signatory.
  - PERSAL Capture, ICU Verify, PERSAL Approve and PERSAL Authorise: data-driven.
- **Ordered main path (canonical):**
  1. "Prepare Claim".
  2. `UpdateItemStatusV3` Submitted.
  3. Progress indicator (placeholder `S&T_Claim_Process`).
  4. "Capturer is claimant?" (condition `Not UserIsClaimaint`). If the capturer is not the claimant: "Certify Claim" (claimant).
     - ApprovedWithModifications goes to "Edit Claim" (claimant) and then continues.
     - ReferredBack goes to Prepare.
  5. "Is for PM?" (`IsForPm Or IsForHod Or IsForCfo`). If not, "Supervisor Approve Claim": ReferredBack goes to Prepare, Approved continues.
  6. "Needs transport verification?" → "Transport Verify".
  7. "Needs manual verification?" → "Verify Claim".
  8. "Verify Budget".
  9. "Needs EAF Approval?" → Assign approvers → **sequential `ForEach`** "Approve Expenditure" → switch on the last response. Declined sets Declined. ReferredBack goes to Prepare.
  10. "Needs PM Approve?" → postId := first approver post → `AddPresignatoriesActivity` → **index loop** (`presignatoryIndex < presignatories.Count`) of "S&T Quality Assure" pre-signatory steps (each ReferredBack goes to Prepare) → "PM: Approve Claim" (`SinglePost(postId)`). Declined sets Declined. ReferredBack goes to Prepare.
  11. "Needs CFO approve?" → the same pre-signatory loop → "CFO: Approve Claim".
  12. "Needs DG/HoD approve?" → the same pre-signatory loop → "Accounting Officer: Approve Claim".
  13. "Persal Capture" → "ICU Verify" → "PERSAL Approve" → "PERSAL Authorise". Declined sets Declined. The default sets Approved.
- **Decision points:** `Not UserIsClaimaint(currentUserId, entityId)`, `IsForPm Or IsForHod Or IsForCfo`, `NeedsTransportApproveStep`, `NeedsManualVerifyStep`, `NeedsEafApprovalsAndQASteps`, `NeedsFirstApproveStep`, `NeedsSecondApproveStep`, `NeedsThirdApproveStep`, and the loop guard `presignatoryIndex < presignatories.Count`.
- **Approval / rejection / refer-back loops:**
  - **Every** ReferredBack, at any depth, goes to "Prepare Claim". The C# helper `SmartResubmit(claim, fixBudget, fixEafSteps, completeDraftStep, returnToReferrer)` suggests that resubmission can return to the referrer, but that logic is not in the XAML.
  - ApprovedWithModifications on Certify triggers an Edit step by the claimant.
- **Escalation, timeouts, delegation, cancellation, exception handling:** None in the XAML. No DueDates are set.
- **Parallel / multi-instance work:**
  - A sequential `ForEach` over a computed approver list. Only the last iteration's `response` is evaluated after the loop.
  - The pre-signatory chain is an explicit index loop, with tasks pre-created in C# so they show on the progress bar.
- **Status / sub-status updates:** Submitted after Prepare, then Approved or Declined (`UpdateItemStatusV3`). There are no sub-status updates in the canonical file.
- **Completion conditions:** Approved after PERSAL Authorise. Declined at EAF, PM approve or PERSAL Authorise. Supervisor, CFO and Accounting Officer steps have no Declined case, so a decline response there leaves the switch with no matching branch (**Inferred** dead end).
- **Client-variant differences:**
  - **DBE:**
    - "QA Claim" after Certify.
    - Supervisor Approve always runs (no IsForPm bypass).
    - First approve uses `FirstApproveAssignee` with **no pre-signatories**.
    - "Needs additional approve?" leads to a Second approve.
    - No Verify Budget, no third approver, no ICU Verify.
    - "Check for compliance" before PERSAL Capture.
  - **DHET:** DBE plus an optional "Supervisor Recommend Claim" (`SupervisorRecommendRequired`; its response is not evaluated) and a "Confirm Claim Pay" step after compliance.
  - **DOJ:**
    - Re-entry switch on argument `persalActionToActivate` (PersalSync or PersalSyncReviewRejection).
    - Certify → "Check for compliance" → "Check Availability of Funds" (Finance) → optional Supervisor Recommend → Supervisor Approve (Declined sets Declined).
    - Then a `FlowSwitch` on `GetPersalIntegrationMode`:
      - **Manual:** PERSAL Capture, Approve and Authorise steps.
      - **Auto:** sub-status AwaitingPersalResponse → `PersalSyncActivity`. Approved sets sub-status Completed and status Approved. Otherwise sub-status ReviewPersalRejection → "Review and manage PERSAL rejection": Declined sets Declined, ReferredBack resyncs, Approved completes.
    - No transport, verify, EAF or PM/CFO/DG chain.
  - **DOL:** Identical to DOJ except that Supervisor Approve has no Declined case.
  - **ECSRAC:**
    - "Has Expenses?" (`Not IsKmClaimOnly`) gates "Check for compliance".
    - Then "Recommend claim" → "Check Availability of Funds" → Supervisor Approve → PERSAL mode switch.
    - The Manual branch inserts "Check for compliance" between PERSAL Approve and PERSAL Authorise.
- **Reusable patterns observed:** [draft-step-then-submit] [on-behalf-of-certification] [edit-on-approve-with-modifications] [refer-back-to-initiator] [conditional-skip-step] [n-level-chain] (PM → CFO → DG, each optional by amount or claimant rank, inferred) [pre-signatory-qa-loop] [sequential-dynamic-approver-chain] [external-system-integration] [manual-vs-auto-integration-mode] [review-external-rejection] [re-entry-point-switch] [status-plus-substatus]
- **Evidence quality:** Wiring is **Confirmed**. The meaning of the PM/CFO/DG predicates (amount thresholds, claimant rank) is **Inferred**; helper names only, bodies not fully read. Pre-signatory and EAF semantics are **Confirmed** from `Workflow/STClaimWorkflowHelper.cs`.

---

### Travel Application (pre-approval to travel)

- **Files:** `boxfusion.GovFlow.eTravelApplication/Workflow/TravelApplicationProcess.xaml` (single file).
- **Domain entity / item type:** Travel application (`applicationId`). Action types come from `TrvlAppActionType`.
- **Initiation:** Status 1, then progress indicator, then HumanActivityV3 "Capture Travel Application" (`SingleEmployee(currentUserId)`). The start arguments carry `recommenderRoleId` and `approverRoleId`.
- **Actors / roles:** Applicant; Recommender `SinglePost(recommenderRoleId)`; Approver `SinglePost(approverRoleId)`. These are post IDs resolved by the caller, probably the same supervisor-hierarchy logic as leave (**Inferred**).
- **Ordered main path:**
  1. Status 1.
  2. Progress indicator. The Recommend item appears only if recommender ≠ approver. The Approve item appears only if `Not WfSettings.SingleApprovalStep(applicationId)`.
  3. "Capture Travel Application".
  4. Status 2.
  5. `recommenderRoleId = approverRoleId`? If true, go to Approve.
  6. "Supervisor Recommend Travel Application". "Refer back to initiator?" goes to Capture. Otherwise, `SingleApprovalStep`? If true, Approved. If false, Approve.
  7. "Approve Travel Application". "Refer back to initiator?" goes to Capture. Otherwise `UpdateItemStatusV3` Approved (`SetCompletedDate`).
- **Decision points:** `recommenderRoleId = approverRoleId`, `response.Result = ReferredBack`, `WfSettings.SingleApprovalStep(applicationId)`.
- **Approval / rejection / refer-back loops:** Refer-back to Capture from either reviewer. **There is no Declined branch.** Any non-referral response leads to Approved.
- **Escalation, timeouts, delegation, cancellation, exception handling:** `DueDate` and `CheckpointDate` on Recommend and Approve.
- **Parallel / multi-instance work:** None.
- **Status / sub-status updates:** 1, then 2, then Approved.
- **Completion conditions:** Approved only.
- **Client-variant differences:** None.
- **Reusable patterns observed:** [draft-step-then-submit] [recommend-then-approve] [collapse-same-actor-steps] [config-driven-single-approval] [refer-back-to-initiator]
- **Evidence quality:** **Confirmed** from the XAML. How the roles are resolved is **Inferred**.

---

### Job Posting (Recruitment)

- **Files:** `boxfusion.GovFlow.eRecruitment/Workflow/JobPostingProcess.xaml` (single file).
- **Domain entity / item type:** Job posting (`itemId`). The domain `JobPostingStatus` enum (Draft, Open, Published, Onhold, Withdrawn, Expired) is **not** set by the workflow; it only sets the generic status.
- **Initiation:** DataDrivenHumanActivityV2 "Create Job Posting" (`IsDraftStep`, action `JobPostingActions.Create`).
- **Actors / roles:** All data-driven (V2, `ConfigurationUid`). No assignees appear in the XAML.
- **Ordered main path:**
  1. "Create Job Posting".
  2. Status 2.
  3. "Authorization" (action `JobPostingActions.QA`). ReferredBack goes to Create. Default continues.
  4. "Advertise". ReferredBack goes to **Authorization**, one step back rather than to the start. Default continues.
  5. Status 3.
- **Decision points:** Only C# `response.Result.GetValueOrDefault()` switches.
- **Approval / rejection / refer-back loops:** Each step refers back to the step immediately before it. There is no Declined branch.
- **Escalation, timeouts, delegation, cancellation, exception handling:** None.
- **Parallel / multi-instance work:** None. Steps are nested by `ParentBookmarkName`, each step's parent being the previous one, to build a hierarchical progress display.
- **Status / sub-status updates:** 2, then 3.
- **Completion conditions:** Advertised, which sets status 3.
- **Client-variant differences:** None.
- **Reusable patterns observed:** [linear-stage-pipeline] [refer-back-to-previous-step] [draft-step-then-submit]
- **Evidence quality:** **Confirmed**.

---

### Declaration of Interest

- **Files:** `boxfusion.GovFlow.eDeclarationOfInterest/Workflow/DeclarationOfInterestProcess.xaml` (single file).
- **Domain entity / item type:** Declaration (`declarationId`). Action types come from `DeclarationActionTypes`.
- **Initiation:** Progress indicator (`DeclarationOfInterestWorkflowHelper.ProgressIndicatorItems`), then data-driven "Fill Declaration".
- **Actors / roles:**
  - Supervisor: `SinglePost(DeclarationOfInterestWorkflowHelper.GetSupervisorRoleId(currentUserId))`, a supervisor-post lookup.
  - Chief Risk Officer: `SingleWorkflowRole("Declarations Of Interest","Chief Risk Officer")`.
  - City Manager: `SingleWorkflowRole("Declarations Of Interest","City Manager")`.
- **Ordered main path:**
  1. "Fill Declaration".
  2. Status 2.
  3. "Supervisor Approve". Approved continues. ReferredBack goes to Fill.
  4. "Chief Risk Officer Approve". Approved continues. ReferredBack goes to Fill.
  5. "Initiator is HOD?" (`IsHOD(currentUserId)`). If true, "City Manager Approve" (Approved continues, ReferredBack goes to Fill).
  6. Status 3.
- **Decision points:** `DeclarationOfInterestWorkflowHelper.IsHOD(currentUserId)`.
- **Approval / rejection / refer-back loops:** All refer-backs go to Fill Declaration. There are **no Declined cases**.
- **Escalation, timeouts, delegation, cancellation, exception handling:** None.
- **Parallel / multi-instance work:** None.
- **Status / sub-status updates:** 2, then 3.
- **Completion conditions:** Approved (3).
- **Client-variant differences:** None.
- **Reusable patterns observed:** [n-level-chain] [supervisor-hierarchy-routing] [rank-based-extra-approval] (HOD → City Manager) [refer-back-to-initiator] [workflow-role-assignee]
- **Evidence quality:** **Confirmed**.

---

## Cross-family patterns (Group C)

| # | Pattern | Intent | Structure | Where seen | Naming conventions observed |
|---|---|---|---|---|---|
| 1 | **Draft step then submit** | The initiator owns a capture task inside the workflow, so a refer-back can reopen it. | First human task assigned to `SingleEmployee(currentUserId)` with `IsDraftStep=True` or bookmark `Draft`, followed by a status step `UpdateItemStatus 2` (or `UpdateItemStatusV3 Submitted`). | All families. Exceptions: PERSAL report upload and travel cancellation, which sets status 1 first. | Bookmark `Draft`, `Request_Quote`, `draft`. Action text "Capture ...", "Prepare Claim", "Fill Declaration", "Create Job Posting", "Initiate ...". |
| 2 | **Three-way response switch** (approve / reject / refer back) | One pattern for every review step. | Human task with `Result=[xResponse]`, then a `FlowSwitch` on `xResponse.Result.GetValueOrDefault`. Cases: Approved (or Default) moves forward, Declined goes to the decline end or a compensation step, ReferredBack goes to the rework target. A `FlowDecision` "Refer back to initiator?" is used when only two outcomes matter. | Leave (all files), Travel, S&T, DOI, Job Posting | Variables `<role>Response` (`verifierResponse`, `approverResponse`) or a single shared `response`. Decision display name "Refer back to initiator?" or "Send for Requote?". |
| 3 | **Refer back to the initiator** (and variants: to the previous step, to a chosen target) | Rework without restarting the instance. | ReferredBack edge points to the Draft node. Leave first resets `skipCompleted=False`; Travel first resets sub-status InProgress. Variants: Job Posting goes back one step. Acknowledge LWOP has `SendBackTarget` ∈ {Applicant, Approver}. ECDEDEA Pre-Authorise and LOGIS steps go back to "PROMUN capture". | Universal | Leave sub-statuses ReferredBackToInitiator and ReferredBackToCapturer. Enum `SendBackTargetType`. |
| 4 | **Supervisor-hierarchy routing** | Route to the line manager without per-request configuration. | The caller computes post IDs before starting the workflow (`recommenderRoleId` and `approverRoleId`). The recommender is the nearest supervisor post above the applicant that is occupied and not the applicant's own. The approver is the recommender, or the first post up the chain holding a OneStep/TwoStep approver workflow role. Assignee is `GovflowAssignee.SinglePost(id)`. | Leave (all files), Travel Application, DOI (`GetSupervisorRoleId`), S&T (`SupervisorApproveAssignee`, `GetRecommender`/`GetApprover` extensions) | `recommenderRoleId`, `approverRoleId`. Workflow roles "OneStepApprover" and "TwoStepApprover". |
| 5 | **Collapse steps done by the same actor** | Skip the Recommend step when the recommender is also the approver. | `FlowDecision [recommenderRoleId = approverRoleId]`, mirrored by `If(recommenderRoleId <> approverRoleId, item, Nothing)` in the progress indicator. | Leave, Travel Application, Leave Cancellation | — |
| 6 | **Conditional skip steps from a business predicate** | Optional review steps driven by data or configuration. | `FlowDecision [Helper.NeedsX(id)]` before the step. The same predicate filters the progress indicator items. | Everywhere: NeedVerify, RequiresPERSALAuthorization, NeedQa/NeedQa2, RequiresTravelAgent, NeedsTransportApproveStep, NeedsEafApprovalsAndQASteps, IsHOD, IsKmClaimOnly and others. | `Needs<Step>Step`, `Require<Step>`, `Is<Condition>`. DisplayName phrased as a question ending in "?". |
| 7 | **Precomputed progress indicator** | Show the full expected path to users at the start. | `ssw:AddItemsToProgressIndicator` with a LINQ list of `ProgressIndicatorItem {BookmarkName, ActionType, ActionText, Assignees, SortOrder}` filtered by `Where Not p Is Nothing`, or produced by a helper. It can be extended mid-flow (placeholder `add-authorize-step`). Steps carry `SortIndexOnProgressBar`. | All except Job Posting, which uses `ParentBookmarkName` nesting instead | Placeholder `entire-process`. `PlaceholderHint` "<Process name>". Sort orders spaced by 10. |
| 8 | **Skip completed steps on replay** (idempotent resubmission) | After a refer-back, a resubmission fast-forwards through steps already done. | Workflow variable `skipCompleted=True`. Before each step, "Skip?" (`skipCompleted And IsStepCompleted(id, type)`) either assigns the stored response (`Get<Step>StepResponse`) or sets `skipCompleted=False` and runs the step live. The PERSAL generation replaced this with `AutoApprove(id)` replays. | Leave Approval, Leave Reschedule, Leave Cancellation (canonical files) | Display name "Skip?". |
| 9 | **Re-entry point and resubmit-to-stage router** | Restart the instance at a specific stage, such as after an external rejection or for an amendment. | A start argument (`resubmitTo` string, `actionTypeToActivate` enum, `persalActionToActivate`) feeds a `FlowSwitch` or chain of `FlowDecision`s at the start node that jumps to the stage. | Travel Booking ("accept_quote", "approval", "quote", "verify", "voucher"), Leave PERSAL variants, S&T DOJ/DOL/ECSRAC | `actionTypeToActivate`, `persalActionToActivate`, `resubmitTo`. |
| 10 | **Parallel quorum approval with clean-up** | Many approvers (primary, alternate, budget owner) respond at once; the step finishes when the business rule is met. | `ParallelForEach<TravelApprover>` over a computed list. Each branch is a data-driven step with assignee, bookmark and action type taken from the item. `CompletionCondition` is any ReferredBack, any Restarted, or a quorum helper. An inner decision cancels sibling primary/alternate tasks early. After the loop, `CancelActiveApproverSteps` withdraws leftover tasks. | Travel Booking (all variants), Travel Cancellation (all-must-complete, no quorum) | Display names "Approver: Respond", "Recommender: Respond". Quorum helpers named `...Responded`. |
| 11 | **Sequential dynamic approver chain** | Approvers are derived from data (budget lines or post) and must sign in order. | Either a sequential `ForEach` over `GetAllApproversModel(id)`, followed by a switch on the last response, or an explicit index loop (`idx < count`, assign `idx+1`) over pre-signatories created by `AddPresignatoriesActivity`, which also pre-creates the tasks. | S&T (EAF and pre-signatories), Travel ECDEDEA (EAF) | "Approve Expenditure". Bookmark prefixes `firstApproverPresignatory_n`. |
| 12 | **N-level chain with optional levels** | Escalating authority by amount or rank. | Repeated blocks of decision `Needs<N>ApproveStep`, then an optional pre-signatory loop, then an approve step on a post, then a three-way switch. | S&T (PM → CFO → Accounting Officer), DOI (Supervisor → CRO → City Manager if HOD), Leave PERSAL (Verify → Acknowledge → Recommend → Approve) | Bookmarks `First_Approver_Approve`, `Second_...`, `Third_...`. |
| 13 | **Maker-checker rework loop** | A checker's decline sends the work back to the maker, not the initiator. | Capture step, then QA, then Authorize. Declined at QA or Authorize loops to Capture. Workers are often chosen automatically (`AutoSelectCapturerActivity` and `AutoSelectQAActivity`, then `SingleEmployee(selected)` or an empty pool). | Leave Approval, Reschedule, Cancellation (canonical); ECDEDEA PROMUN/LOGIS steps | "Capture to PERSAL", "Quality Assure", "Authorize". |
| 14 | **External-system integration with asynchronous wait and rejection review** | Post the outcome to PERSAL payroll and handle a rejection by a person. | Decision Manual vs Auto mode (`GetPersalIntegrationMode`, "Process Manually?", `HasAwaitingPERSALOutputActivity`). Auto: `PersalSyncActivity` (direct), or `GeneratePERSALInputActivity` then `AwaitingPERSALOutputActivity` (file round-trip), then `PersalAwaitingProcessingReportActivity`. Rejected goes to sub-status ReviewPersalRejection, then a human task "Review and manage (PERSAL) rejection" with outcomes: accept the rejection (decline and compensate), fixed (complete), or resubmit (loop to the sync). | Leave PERSAL variants (3), S&T DOJ/DOL/ECSRAC, PERSAL report upload | Sub-statuses AwaitingPersalResponse, ReviewPersalRejection, AwaitingPERSALoutput. Action type `ReviewPersalRejection`. |
| 15 | **Manual steps in an external system** | The user works in another system and confirms in SmartGov. | Linear chain of data-driven tasks whose action text names the external system, sometimes followed by an email code activity. | Travel ECDC/ECDEDEA (PROMUN, LOGIS), Travel Cancellation ECDC (PROMUN), Beyond Water leave (Pastel), S&T (PERSAL Capture/Approve/Authorise in manual mode) | "Capture ... in PROMUN", "Authorise ... in PROMUN", "Capture ... and upload ... on SmartGov". |
| 16 | **Version supersession and compensation** | Changes and cancellations create a new version that replaces the old one. | Start: `CancelPreviousVersionOfLeaveActivity` or `StartCancellation`. On approval: `ReleaseLeaveCreditsActivity`, `CancellationApproved`, `MarkParentAsAmended`. On decline: `ResumePreviousVersionOfLeaveActivity` (leave cancellation only). Credits are also released when a fresh request is declined (`ReleaseCurrentLeaveCreditsActivity`). | Leave Cancellation, Leave Reschedule, Travel Cancellation, Travel Booking (amendments) | `...PreviousVersion...`, `Release...Credits`, `MarkParentAsAmended`. |
| 17 | **Retrace prior approvals in a cancellation** | Only people who already acted on the original need to approve or be told about its cancellation. | Start arguments or predicates (`wasRecommended`, `wasApproved`, `wasCaptured`, `SomeoneAlreadyApprovedParent`, `SomeoneAlreadyRecommendedParent`, `VoucherWasIssued`) gate each cancellation step. Steps that were never reached are skipped and their side effects run directly. Some clients notify instead of asking for approval (`Notify...AboutCancellation`). | Leave Cancellation, Travel Cancellation | — |
| 18 | **Escalate back to approvers ("Restarted")** | A downstream checker sends the item back to the approval board, not to the initiator. | A Restarted case on the switch loops to the `ParallelForEach`. A predicate (`WasEscalatedToApprover`) then suppresses the downstream checker on the second pass. | Travel Booking | `RefListHumanResponseType.Restarted`. Display name "Deactivate prim and alt steps?". |
| 19 | **Status plus sub-status** | Coarse lifecycle status plus module-specific detail. | `UpdateItemStatus(V3)` writes the generic status (1, 2, 3, 4; V3 adds `SetCompletedDate`). `UpdateItemSubStatus` writes a module reference list. Setting status 3 or 4 removes check-in items (C#). | Travel (sub-status heavy), S&T integration variants, Leave (status only in XAML) | Reference list keys `ess.<Module>` "SubStatus". |
| 20 | **Assignee resolution vocabulary** | Who gets the task. | `SingleEmployee(personId)`, `SinglePost(postId)`, `SingleWorkflowRole("<Module>","<Role>")`, helper-returned lists (`InitiatorAndTravellerAssignees`, `GetTravelAgentAssignees`), plus `PreferredAssigneeResolvers` (`LocationSpecificAssigneeResolver`, `BookingCategorySpecificAssigneeResolver`, `TravellerPostLevelAssigneeResolver`) that narrow a role pool. Data-driven steps without assignees take them from configuration. Auto-assign is offered as an alternative to a manual dispatch step ("Assign Automatically?" or "Assign Agent"). | All | Workflow roles named "<Module>","<Role title>", e.g. "Leave Approval","PERSAL Authoriser". |
| 21 | **Response override by configuration** | Let configuration reinterpret an outcome. | The switch expression rewrites the result: `If(ProceedWhenRecommenderDeclines And Declined, Approved, result)`. `ApprovedWithModifications` is reused as a "needs extra step" signal: QA1 → QA2, Issue Voucher → requote, Certify → Edit Claim, Verify Booking → Approve Order. | Leave PERSAL, Travel, S&T | — |
| 22 | **SLA as deadline attributes only** | Show due and overdue state on tasks. | `DueDate` and `CheckpointDate` on human steps, computed by settings helpers. No timer events, automatic escalation or delegation appear in the XAML. | Leave, Travel, Travel Application | `Get<Step>DueDate()`, `<Step>CheckpointDate`. |

**Observed quirks to keep in mind when re-modelling (not patterns to copy):**
- Travel Booking's Declined end sets `Status = Approved` (with sub-status Declined).
- Several approve steps have no Declined branch, so a decline would leave the flowchart with no matching edge: Travel Application Approve, S&T Supervisor/CFO/Accounting Officer (canonical), DOL Supervisor, and all DOI steps.
- A sequential `ForEach` evaluates only the last approver's response.
- Travel cancellation processes have no decline path.
- Leave Reschedule's decline does not resume the previous version.
- In TravelProcess, the post-voucher "Verify Booking" switch sends `Approved` back to Request Quote.
