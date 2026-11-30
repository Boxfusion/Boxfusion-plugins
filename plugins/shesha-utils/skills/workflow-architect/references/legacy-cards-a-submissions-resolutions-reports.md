# Group A: legacy WWF process patterns (submissions / resolutions / reports / committees / core)

## Contents (generated)
Grep a heading to jump to it, e.g. `grep -n "^### Leave Approval" <file>`.

- Shared vocabulary (applies to every card)
  - Submission Approval (eSubmissions signatory routing)
  - Submission Archiving
  - Resolution Tracking (classic: capture → assign departments → per-department owner/action → approve)
  - Task Tracking super-process (eResolutions "TaskSuperProcess" and client variants)
  - Report Process (eReports: draft → stakeholder consultation → management ladder → committee clusters → MayCo)
  - Meeting Version (SmartCommittees)
  - User Profile Update / User Profile Verification (core GovFlow)
  - Alert (Shesha core)
  - Letter Process (core GovFlow): no process
- Cross-family patterns (Group A)


Source repo: `PD-SmartGov/app` (the legacy repository; ask for its local path or `legacyRepo` in `.claude/workflow-architect.json`) (paths below are relative to it unless prefixed `Shesha/`).
Method: every `.xaml` was parsed with `tools/xaml_graph.py` (view-state-stripped activity tree) and `tools/xaml_flow.py` (flattened FlowStep/FlowDecision/FlowSwitch edge list, with `x:Reference` back-edges resolved). Loops and refer-back targets below come from those resolved edges, not from the designer layout. Supporting C# (helpers, enums, custom activities) was read only where needed to name statuses, roles and responses.

## Shared vocabulary (applies to every card)

**Item status (`bgw:UpdateItemStatus`)**: all processes write the generic `GvflwItem.Status`, using the `RefListSubmissionStatus` integer constants (`boxfusion.GovFlow/Domain/Enums/RefListSubmissionStatus.cs`): 1 Draft, 2 Submitted ("In progress"), 3 Approved/Completed, 4 Declined, 5 Retracted, 6 Cancelled, 7 TakenOver, 8 PartiallyApproved, 9 Withdrawn, 10 Parked, 11 Printed. Side effect (Confirmed, `boxfusion.GovFlow/WWF/UpdateItemStatus.cs`): any status other than Draft or Submitted deletes the workflow's check-in items, so a "terminal" status also cleans up reminders.

**Human response values (`RefListHumanResponseType`, `Shesha/app/Shesha.Core/WWF/Enums`)**: Approved 1, Declined 2, ApprovedWithModifications 3, Cancelled 4, DeclinedButProceed 5, ReferredBack 6, DeclinedButProceedWithModifications 7, OwnerRetracted 8, ClosedDueToNewVersionCreated 9, Postponed 10, ReferredBackWithDirectReturn 11, Reassign 12, PartiallyApproved 13, Restarted 14, Skipped 15, SkippedDisabled 16, PulledBack 17. "ReferredBack" is the legacy name for send-back. Steps branch on `response.Result`.

**Human task flavours** (the same concept at different generations):
- `ssw:HumanActivity`: assignees, action text and type are hard-coded in the XAML.
- `ssw:DataDrivenHumanActivity` / `V2` / `V3`: the step carries a `ConfigurationUid`. The form, the available responses and often the assignees come from a DB configuration record (a `HumanActivityConfiguration`, defaulted by `*WorkflowDefaultsProvider` classes). When the XAML has `Assignees={x:Null}`, assignment comes from configuration, so it cannot be read from the XAML.
- `ssw:DynamicDataDrivenHumanActivity`: action type, text, assignees and bookmark are computed at runtime from a data row (a signatory record). This is the "routing table drives the steps" pattern.

**Common step attributes and what they mean**:
- `SkipCompleted`: skip the task if a completed log item already exists. Used to replay a process after a send-back or resubmission without redoing finished steps. `*Resubmitter` classes reconstruct the previous typed response.
- `DueDate` / `CheckpointDate`: SLA deadline, plus a second "checkpoint" reminder date. In eSubmissions the checkpoint is SLA/2, computed with a business calendar.
- `ReferralMode`: Disabled, Simple, or Recursive. Simple lets the assignee raise an ad-hoc referral (consult) sub-task. Recursive also lets the referee raise its own referrals. `ReferralActionText` is usually "Comment".
- `PreferredAssigneeResolvers`: a resolver class that picks a default person within a role (for example, the log administrator or the department).
- `ParentBookmarkName`: nests a task under another task in the progress indicator.
- `IsDraftStep`: marks the initiator's draft step.

**Progress indicator**: `ssw:AddItemsToProgressIndicator` pre-creates placeholder "future step" entries (placeholder bookmark plus hint) so the UI can show the planned route before the steps activate. Every family except the trivial ones uses it immediately after submission and again after fan-out decisions.

**Escalation**: none of these processes uses a WWF `Delay`, `Pick` or timer activity, and none has a `TryCatch`. Time-based behaviour exists only as DueDate/CheckpointDate on tasks, handled outside the flowchart. "Escalate" in these processes always means a **human choice to send the item up to the next level** (`EscalateToNext`, `EscalateToNextQA`). It is not a timeout. Exception handling lives only inside C# code activities (catch, log, continue).

---

### Submission Approval (eSubmissions signatory routing)
- **Files:** `boxfusion.GovFlow.eSubmissions/Services/WWF/SubmissionApprovalProcess.xaml` (canonical; no XAML variants). Helpers: `Services/WWF/SubmissionProcessHelper.cs`, `boxfusion.GovFlow.eSubmissions/WWF/WfSettings.cs`, activities in `Services/WWF/Activities/`.
- **Domain entity / item type:** `Submission` (a GvflwItem) with an ordered `SubmissionSignatory` routing list. Each signatory row has an ActionType (`EsActionType`: Approval 2, Recommend 12, Support 13, Action 603, etc.), a SortOrder, a RoleId or PersonId, AccessRights, an optional CommitteeId, and optional child **pre-signatories** (`IsPreSignatory`, `ParentSignatory`). Workflow inputs: `submissionId`, `newVersionFromAdmin`, `currentUserId`, `currentRoleId`.
- **Initiation:** started on the submission. The status is set to 1 (Draft). If the submission already has signatory responses (`HasAnyResponses`, marked obsolete in code), the draft step is skipped on resubmit.
- **Actors / roles:**
  - The initiator does "Compile Draft". The assignee is `GovflowAssignee.Post(currentRoleId)`, the starting post.
  - Signatories are resolved per row by `SubmissionProcessHelper.GetAssignees(submissionId, signatoryId)`, which uses the post or person on the routing row. Committee signatories use bookmark `committee_signatory_*`.
  - Pre-signatories are resolved per row: `Post(RoleId)` if RoleId ≠ 0, otherwise `Employee(PersonId)`.
  - RLS Coordinator and Head of RLS (legal services) are assigned by configuration.
  - The signatory's **admin person** (PA) comes from per-user settings `AdminPersonId`, `AdminReviewsApproved`, `AdminReviewsDeclined` and `AdminReviewsSentBack`, read in `WfSettings`.
  - Related-document signing is assigned to `Post(postId)` for each letter or circular signatory post.
  - File Reference, Pre File Reference, Filing, Letter Post and Circular Distribution are assigned by configuration (`ConfigurationUid`).
- **Ordered main path:**
  1. `UpdateItemStatus` → 1 Draft.
  2. Decision "Has any responses?" False → `DataDrivenHumanActivityV3` "Compile Draft" (initiator, `IsDraftStep`, `SkipCompleted`) → `AddItemsToProgressIndicator` "RLS steps". Both outcomes then continue to step 3.
  3. `UpdateItemStatus` → 2 Submitted.
  4. `DataDrivenHumanActivityV3` "Preliminary File Reference" (`SkipCompleted=True`).
  5. `Parallel` "File Reference and Approval process" runs two branches:
     - Branch A: `DataDrivenHumanActivityV3` "File Reference" (`SkipCompleted`).
     - Branch B: sub-flowchart "Approval Process", a signatory loop:
       1. `currentSignatory = NextSignatory(submissionId)`. This is the next unresponded signatory by SortOrder. After a send-back it re-walks from the step the item was sent back to. It returns a dummy signatory with Id 0 ("Initiator Review") when the initiator's draft is active.
       2. If the signatory's ActionType is Approval, the legal pre-review runs first: "RLS Coordinator" → switch (ReferredBack loops back to the signatory loop; any other response goes on) → "Head Of RLS" → switch (ReferredBack goes back to RLS Coordinator; any other response goes on).
       3. Compute dueDate and checkpointDate from the signatory SLA, and `sentBackAdminPersonId`.
       4. Decision "Don't need review by Admin?". False → `InvokeMethod DeleteActiveLogItem` → "Review Sent Back" by the admin person. Responses: Declined → status 9; Reassign → repeat the review; ReferredBack → back to the signatory loop; DeclinedButProceed → status 4; Default → the signatory task.
       5. `AddPresignatoriesActivityV2` (re)creates the pre-signatory rows. Then the pre-signatory loop: `NextPresignatory` → `DynamicDataDrivenHumanActivity` (bookmark `presignatory_<sig>_<pre>_<person>`). Responses: Declined → terminate as Declined; ReferredBack → back to the signatory loop; Default (approved) → next pre-signatory.
       6. When no pre-signatories remain, the signatory task runs: `DynamicDataDrivenHumanActivity` (bookmark `signatory_<id>_<person>_<role>`). Responses:
          - Approved, ApprovedWithModifications or PartiallyApproved → "Need admin action?". If yes, "Review Approved" by the admin. Either way, go to the next signatory.
          - Declined → "Need admin's review?". If yes, "Review Declined" by the admin. If no, `UpdateItemStatusV2` sets Declined only if the status is still Submitted, then go to completion.
          - ReferredBack → back to the signatory loop with skipCompleted = False.
          - Default → next signatory.
       7. When no signatories remain: `UpdateItemStatus` = `WfSettings.GetStatus()`, which gives 3 Approved or 8 PartiallyApproved (4 if the approver declined). Then `ForEach` post in `GetListOfPostsForSigning` → `HumanActivity` "Sign Related Documents" (sequential, one per post). Then completion.
       8. Completion: `CompleteSubmissionActivity` sets the final status if still Submitted, sets sub-status Varied for DeclinedButProceed, and sends the completed/declined notifications (to the initiator, workflow owners, keep-informed signatories, and process-configured lists). Then optionally "Letter Post" (`NeedLettersPost`) and optionally "Circular Distribution" (`NeedCircularDistribution`). Both only run when the item is Approved or PartiallyApproved.
  6. After both parallel branches finish: Decision "Should skip filing step?" (the security classification matches the configured exclusion). False → "Filing" → `SyncSubmissionToSharePointActivity`. True → end.
- **Decision points:**
  - `SubmissionProcessHelper.HasAnyResponses(submissionId)`
  - `Not currentSignatory Is Nothing`
  - `currentSignatory.ActionType = EsActionType.Approval` (adds the RLS legal pre-review)
  - `sentBackAdminPersonId Is Nothing Or WfSettings.IsSentBackToPresignatoryOfSignatory(...)` (admin review of a sent-back item)
  - `Not currentPresignatory Is Nothing`
  - Signatory FlowSwitch on `signatoryResponse.Result`
  - `WfSettings.NeedsAdminAction(personId, comment)`: approved **with a comment**, the signatory's user setting `AdminReviewsApproved` is on, and an admin person exists
  - `WfSettings.NeedsAdminReviewOnDecline(submissionId, personId)`: status ≠ Withdrawn, `AdminReviewsDeclined` is on, and an admin exists
  - `WfSettings.NeedLettersPost` and `NeedCircularDistribution` (Approved or PartiallyApproved, plus linked letters or circulars)
  - `ShouldSkipFilingStep`
- **Approval / rejection / refer-back / resubmission loops:**
  - Approval continues to the next signatory by SortOrder.
  - Rejection by a signatory or pre-signatory ends the routing: Declined status, then completion. Letter post and circulars are skipped because the item is not Approved.
  - Refer-back from any signatory, pre-signatory, RLS step or admin review goes to the top of the signatory loop (`NextSignatory`). The send-back target is computed from the task history, not hard-wired. It can be any earlier signatory, a pre-signatory's parent, or the initiator (dummy signatory with Id 0). `ReferredBackWithDirectReturn` makes routing jump straight back to the referrer after the target responds, unless new signatories were inserted in between.
  - Head of RLS refer-back goes to RLS Coordinator.
  - Resubmission and new versions use `SubmissionResubmitter` to replay earlier responses for `SkipCompleted` steps.
- **Escalation, timeouts, delegation, exception handling:**
  - SLA dueDate and checkpoint (SLA/2) are set per signatory, with no timer in the flow.
  - Delegation to an admin/PA is a review gate driven by user settings (review of approved, declined and sent-back items).
  - Reassign is a response on "Review Sent Back".
  - `GetStatus` catches exceptions and defaults to Approved (a comment in the code says this was added for an intermittent defect).
- **Parallel / multi-instance:**
  - `Parallel` puts File Reference alongside the whole approval routing.
  - `ForEach` (sequential) runs over the signatory posts of linked letters and circulars that differ from the approver: "Sign Related Documents".
  - The signatory and pre-signatory loops are flowchart loops over a data list, not ForEach.
- **Status updates:**
  - 1 at start.
  - 2 after the draft.
  - 4 when a pre-signatory declines or the admin chooses "DeclinedButProceed".
  - 9 when the admin chooses "Declined" in "Review Declined".
  - Declined via V2 (guarded by `OnlyIfStatusIs=Submitted`) when a signatory declines with no admin review.
  - Computed 3 or 8 after the last signatory.
  - `CompleteSubmissionActivity` also sets the final status and sub-status.
- **Completion conditions:**
  - Approved or PartiallyApproved: all signatories done, document signing done, then optional letter post, circular distribution and filing.
  - Declined: early exit.
  - Withdrawn (9): via the admin's decline review.
  - Filing is skipped for the excluded security classification.
  - An orphaned `DataDrivenHumanActivityV3` (bookmark 843a1e03…) sits in the Approval Process sub-flowchart with no incoming edge. It is dead code.
- **Client-variant differences:** none in XAML. Variation is data-driven: the signatory list per submission, `SubmissionType` settings, and per-user admin settings.
- **Reusable patterns observed:** [data-driven-serial-chain] [n-level-chain] [pre-reviewer-before-approver] [refer-back-to-any-previous (history-computed target)] [send-back-direct-return] [admin/PA-review-gate (conditional)] [legal-pre-review-for-approvers] [conditional-skip-step] [parallel-side-task (file reference ‖ approval)] [per-recipient-multi-instance (sign related docs)] [status-update-step] [computed-final-status] [completion-notification] [post-approval-dispatch-steps (letter post / circular)] [filing-then-archive-sync] [skip-completed-on-replay]
- **Evidence quality:** Confirmed by direct reading: wiring, decisions, statuses, step names, the `WfSettings` and `SubmissionProcessHelper` logic, and the `CompleteSubmissionActivity` behaviour. Inferred: the exact business meaning of "RLS" (Legal Services, from naming), and the reason admin "Declined" maps to Withdrawn (9) while "DeclinedButProceed" maps to Declined (4). That mapping is surprising but confirmed in XAML lines ~240 and ~311. The responses available on configured steps (`ConfigurationUid`) are not visible in code.

### Submission Archiving
- **Files:** `boxfusion.GovFlow.eSubmissions/Services/WWF/SubmissionArchivingProcess.xaml`
- **Domain entity / item type:** a submission-archiving request item (input `archiveSubmissionId`).
- **Initiation:** started on the archive request.
- **Actors / roles:** a single configured step (`Assignees={x:Null}`, ConfigurationUid a0bebfbc…). The assignee is defined in configuration.
- **Ordered main path:**
  1. `UpdateItemStatus` → 2.
  2. `DataDrivenHumanActivityV3` "Confirm Submission Archiving" (`EsActionType.ConfirmSubmissionArchiving` 705). The response goes into `stepResponse` but is never inspected.
  3. `UpdateItemStatus` → 3.
- **Decision points:** none.
- **Approval / rejection / loops:** none in the flow. Any response completes the process.
- **Escalation etc.:** none.
- **Parallel:** none.
- **Status updates:** 2 → 3.
- **Completion:** a single end state (3).
- **Client-variant differences:** n/a.
- **Reusable patterns observed:** [single-confirmation-task] [status-bracket (2 … 3)]
- **Evidence quality:** Confirmed.

### Resolution Tracking (classic: capture → assign departments → per-department owner/action → approve)
- **Files:** `boxfusion.GovFlow.eResolutions/Services/WWF/ResolutionProcess.xaml` (canonical, no variants).
- **Domain entity / item type:** Resolution. The text is `"resolution".ToCurrentResolutionName()`, so the term is configurable. Departments are `ReportingOrganisationUnit`.
- **Initiation:** started on capture.
- **Actors / roles:**
  - Workflow role "Resolution Tracking / Resolutions Capturer" captures.
  - "Resolutions Administrator" assigns departments and approves. Preferred resolver: `LogAdministratorAssigneeResolver`.
  - Each department is assigned by `StepAssignee{ItemId=unitId, TypeShortAlias=ReportingOrganisationUnit}` with `DepartmentAssigneeResolver`. This is an **org unit as assignee**.
  - The action owner is the person chosen in Assign Owner (`SingleEmployee(assignOwnerResponse.OwnerId)`).
- **Ordered main path:**
  1. Status 1.
  2. `HumanActivity` "Capture resolution" (Capturer).
  3. Status 2.
  4. Progress indicator.
  5. Reset flags `parallelLoopback = False` and `approveReferBack = False`.
  6. `HumanActivity` "Assign departments" (Administrator). The response is `UnitsId[]`.
  7. Loop over the units, adding progress items "Assign owner" per department.
  8. `ParallelForEach` over `UnitsId`. Per department:
     1. `HumanActivity` "Assign owner" (department; `SkipCompleted = Not approveReferBack`).
     2. If ReferredBack, set `parallelLoopback = True`, which completes the ParallelForEach early.
     3. Otherwise `HumanActivity` "Action" (the owner; Simple referral "Comment"; skipped if there is no owner).
     4. If the Action is ReferredBack and there is no global loopback, go back to "Assign owner" for that department.
  9. Reset `approveReferBack = False`.
  10. Decision `parallelLoopback?`. True → back to step 5 (re-assign departments).
  11. `HumanActivity` "Approve" (Administrator, Due and Checkpoint).
  12. If not ReferredBack → status 3. If ReferredBack → `approveReferBack = True` → back to the ParallelForEach, re-running departments with `SkipCompleted` disabled for Assign Owner.
- **Decision points:**
  - `index < assignDepartmentsResponse.UnitsId.Count` (progress-item builder loop)
  - `assignOwnerResponse.Result = ReferredBack`
  - `(Not actionResponse Is Nothing) And actionResponse.Result = ReferredBack And Not parallelLoopback`
  - `parallelLoopback`
  - `Not (approveResponse.Result = ReferredBack)`
- **Approval / rejection / loops:**
  - Approve → status 3.
  - There is no explicit reject.
  - Refer-back loops:
    - Owner → Assign Owner, local to the department.
    - Assign Owner → Assign Departments, global, done by cancelling the parallel via `CompletionCondition`.
    - Approve → re-run all departments.
- **Escalation etc.:** due dates from `WfSettings.GetDefaultDueDate` and `GetOneDueDate`. No timers.
- **Parallel / multi-instance:** `ParallelForEach` over the selected departments, with `CompletionCondition=[parallelLoopback]` as an early-exit **cancel-all on refer-back**.
- **Status updates:** 1 → 2 → 3.
- **Completion conditions:** Approve not referred back → 3. That is the only end.
- **Client-variant differences:** n/a.
- **Reusable patterns observed:** [capture-then-route] [assign-units-then-fan-out] [org-unit-as-assignee] [per-unit-assign-owner-then-action] [parallel-consult-join] [cancel-parallel-on-refer-back] [refer-back-local-loop] [final-approve-with-rework-loop] [progress-indicator-preplan] [simple-referral]
- **Evidence quality:** Confirmed (fully wired graph read).

### Task Tracking super-process (eResolutions "TaskSuperProcess" and client variants)
- **Files:**
  - Canonical: `boxfusion.GovFlow.eResolutions/Services/WWF/TaskSuperProcess.xaml`.
  - Variants: `DhetPQProcess.xaml`, `DhetASProcess.xaml`, `TTPQProcess.xaml`, `DOLDGProcess.xaml`. All five files declare the same `x:Class=...TaskSuperProcess`. They are copy-and-modify clones, included as EmbeddedResources (`boxfusion.GovFlow.eResolutions.csproj` ~L797–867) and selected by name per `TaskTrackingType.WorkflowDefinition`. `ResolutionController.cs` branches on `.Contains("DhetPQProcess")` and `.Contains("DOLDGProcess")`.
  - Helpers: `TTWorkflowHelper.cs`, `DhetPqProcessHelper.cs`, `WfSettings.cs`, `TTResubmitter.cs`, `TTSkipWorkflowTaskProvider.cs`, `Activities/CompleteTaskActivity.cs`, and `Enums/TaskTracking*.cs`.
- **Domain entity / item type:**
  - A Resolution used as a task-tracking item (inputs `ItemId`, `TaskTrackingTypeId`), for example parliamentary questions ("PQ"), Accounting Officer ("DG") tasks, and correspondence.
  - `TaskTrackingType` is a **configuration entity with feature flags that switch steps on and off**: AllowAssignBranch, AllowAssignBranchQA1, AllowPreparesAcknowledgementLetter, AllowQA1/2/3, AllowPartialResponse, AllowAdministratorVerification, AllowFinalQA…FinalQA5, AllowPQSteps, AllowSupervisorsQAChain, AllowPrimaryBranch, SkipSecondaryQA, DGSendBackType, AllowDMApprove, AllowVerifyFilePlan and IsSingleResponse.
  - `TaskBranch` is the per-branch record (Owner, Branch.AllowAssignOwner, Branch.AllowQA1/2/3, Branch.EscalateQA3, per-step target times GetTargetTime1…5).
- **Initiation:** on capture of the item; status 2 is set first.
- **Actors / roles:** all are workflow roles under "Resolution Tracking", resolved with `ttWorkflowRoleAssigneeResolver`.
  - Capture is done by `TaskTrackingWorkflowRoleCollection.GetCaptureAssignees(ItemId)`.
  - "Task Administrator" handles assign branches, ack letter, admin verification, consolidate and child action.
  - "Task Administrator QA" checks the branch assignment.
  - "Branch Receiver" assigns the owner within a branch.
  - The branch owner (`SingleEmployee(TaskBranch.Owner)`) or the "Default Task Owner" role does the Action.
  - A supervisor post (`SinglePost(supervisorRoleId)`, chosen by the owner) does the supervisor QA chain.
  - "Branch QA1/2/3" do branch QA.
  - "Global QA1/2/3" do global QA.
  - "Accounting Officer" approves as DG.
  - "Final QA" through "Final QA 5" do final QA.
  - "Minister" approves, then "PLO" does the PLO step and PLO tabling.
  - Variants add "DM Approver", "Records Manager" and "ConsolidateResponse".
- **Ordered main path (canonical):**
  1. Status 2.
  2. "Capture Task Details" (capture role). The response has `WrongReferral`, `ParentAction` and `DMRouteType`.
  3. If `WrongReferral`, optionally prepare an acknowledgement letter, then status 3. The item closes as a wrong referral.
  4. If `ParentAction ≠ None` (the item is linked as a child), go to the **Child** path at step 10.
  5. Add main progress items. If `AllowAssignBranch`, "Assign Branches" (Task Administrator, Simple referral). Otherwise use the saved assignment (`TaskAssignBranchResponse.GetActual`).
  6. If `AllowAssignBranchQA1`, "Assign Branches QA" (Task Administrator QA). ReferredBack goes back to Assign Branches. Another ReferredBack at this point goes back to Capture.
  7. `Parallel` "ActionParallel" with `CompletionCondition = branchReferBack Or branchSetParent`. It runs two branches:
     - Branch A (if `AllowPreparesAcknowledgementLetter`): "Prepare Acknowledgement Letter" (Task Administrator).
     - Branch B, in order:
       1. Add per-branch progress items.
       2. `ParallelForEach` "Branches" over `BranchesIdnew`, with `CompletionCondition = primaryBranchCompleted Or branchReferBack Or branchSetParent`. Each branch runs the **Branch flowchart**:
          - If the branch was skipped, end the branch.
          - If the owner is not set (or the item is being restored as a child): if `AllowAssignOwner`, "Assign Owner" (Branch Receiver), else default owner. ReferredBack at Assign Owner → `branchReferBack = CancelAllBranches(item)`, which cancels all branches and returns to Assign Branches.
          - "Action" (owner, Recursive referral). The response can set ParentAction=SetParent (the item becomes a child, so cancel), ReferredBack to Assign Owner or to Assign Branch, DirectToDG (skip the admin QA), and choose a SupervisorRoleId.
          - Optional **supervisor QA chain**: "Supervisor Branch QA" by the chosen post. Each supervisor may escalate to a next supervisor, or send back to the previous supervisor (`SupervisorIndex`) or to the owner.
          - Optional "Branch QA 1", "Branch QA 2", "Branch QA 3". Each is gated by a branch flag, plus `EscalateToNextQA` where applicable. ReferredBack goes to the owner (`branchIneerReferBack`) or to the previous supervisor.
          - At the end: `primaryBranchCompleted = TaskTrackingType.CancelSecondaryBranches(item)`. When the primary branch finishes, the secondary branches are cancelled.
       3. The global QA ladder, in order:
          - "Administrator Verification" (Task Administrator).
          - Optional "Global QA 1", "Global QA 2", "Global QA 3".
          - Optional "Consolidate Response" (if `AllowPartialResponse`).
          - Optional "DG" (Accounting Officer, if `AllowAdministratorVerification`).
          - Optional "Final QA", then "Final QA 2" … "Final QA 5".
          - If `AllowPQSteps`: "Minister Approve" → "PLO" → "PLO Tabling".
          - Then status 3.
  8. After the Parallel:
     - If `branchSetParent`, go to the child path.
     - Else if `branchReferBack`, go back to Assign Branches (or to Capture if assign-branch is disabled).
     - Else status 3 and `CompleteTaskActivity`.
  9. `CompleteTaskActivity` (Confirmed in C#) resumes every open task of linked child items with Approved ("Completed from the parent item"), messages their assignees, and syncs to SharePoint.
  10. Child path: if `AllowPreparesAcknowledgementLetter`, prepare the ack letter. Then "Child Action" (Task Administrator) waits until the parent completes it. If the response is RemoveParent, set `childRestore = True` and restart from the main progress items (step 5). Otherwise status 3.
- **Decision points (selected, verbatim):**
  - `Not step1_DraftResponse.WrongReferral`
  - `step1_DraftResponse.ParentAction = TaskTrackingParentAction.None`
  - `TaskTrackingType.Get(TaskTrackingTypeId).AllowAssignBranch` and the many `Allow*` flags
  - `step3_AssignBranchResponse.Result.Value = ReferredBack`
  - `TaskBranch.IsSkipped(item)`, `TaskBranch.Get(item).Owner Is Nothing Or childRestore`, `TaskBranch.IsNotAccepted(item)`
  - `TTWorkflowHelper.IsSecondaryOwner(item)`
  - `skipSecondary Or (Not againQASteps) Or skipAdminQA` (skip the QA ladder for secondary branches, or when the sender asked not to redo QA, or for direct-to-DG)
  - `Not (step_actionResponse Is Nothing) And step_actionResponse.SupervisorRoleId > 0 And ...AllowSupervisorsQAChain`
  - In the global ladder: `Allow<Level> And If(step_QAResponse Is Nothing, True, step_QAResponse.EscalateToNextQA)`. A level runs only if it is enabled **and** the previous reviewer chose to escalate.
  - `step_QAResponse.SendBackType = TaskTrackingSendBackType.Previous`. Send-back types: None 0, Previous 1, Owner 2, Reassign 3, Receiver 4, LastQA 5, Administrator 6.
  - `If(TaskTrackingType...DGSendBackType, 0) = 0` (DG sends back to the receiver, otherwise to the previous QA)
  - `step_commonResponse.ParentAction = TaskTrackingParentAction.RemoveParent`
- **Approval / rejection / loops:**
  - Approval moves up the ladder level by level, skipping disabled levels.
  - Rejection: a Declined response on Assign Owner, Action or Branch QA ends **that branch** (the decision has no False/True edge, so the flow stops). There is no item-level reject other than WrongReferral closure.
  - Refer-back is typed, using `SendBackType`:
    - Previous: go to the previous *enabled* level. This is implemented as a chain of "AllowQA(n-1)? → step n-1 : step n-2 …" decisions.
    - Owner, Reassign or Receiver: set `approveReferBack` and `referBackToOwner`, then re-enter the branch ParallelForEach. Reassign first reloads the branch assignment and rebuilds the progress items.
    - Minister referred back: to consolidation if partial responses are allowed, otherwise to Admin Verification.
    - `QAStepAgain` and `AgainQA` decide whether QA levels run again after rework.
- **Escalation, timeouts, delegation, exception handling:**
  - Per-step DueDate comes from `WfSettings.GetDueDate(ItemId, actionType)` or per-branch `TaskBranch.GetTargetTime1..5`.
  - Escalation is the human `EscalateToNextQA` flag.
  - There is no timer.
  - Delegation exists as referrals: Simple on Assign Branches, Recursive on Action.
- **Parallel / multi-instance:**
  - `Parallel` puts the acknowledgement letter alongside the branch work and QA.
  - `ParallelForEach` runs over the assigned branches (org units), with early completion when the primary branch completes (secondaries are then cancelled), on any refer-back to assignment, or on set-parent.
  - Explicit cancellation helpers: `CancelAllBranches` and `CancelSecondaryBranches`.
- **Status / sub-status updates:**
  - Status 2 at start.
  - Status 3 at every end: wrong referral, normal completion, child completion, and end of the global ladder.
  - `TaskTrackingSubStatus` (Draft, AssignBranches, … plus ReferBackFrom* bit flags) exists, but **no `UpdateItemSubStatus` appears in these XAMLs**. Sub-status is presumably set in C#. That is Inferred.
- **Completion conditions:**
  - Completed (3) after the QA ladder or PLO tabling.
  - Completed (3) as a wrong referral.
  - Completed (3) as a child after the parent completes.
  - A Declined response on an individual branch ends that branch only.
- **Client-variant differences (Confirmed via node or condition diff):**
  - **DhetPQProcess (DHET parliamentary questions):**
    - The branch fan-out is wrapped in `Parallel "BranchesAndConsolidate"`. Its second branch is a `ConsolidateResponse` step (role "ConsolidateResponse", only when `IsSingleResponse`). That step then runs `CancelAllBranchesForItem` → `consolidateCompleted`. This is a **race: the consolidator finishing cancels the outstanding branches**.
    - Adds "DM Approve" (role "DM Approver", `AllowDMApprove`) between Final QA 4 and Final QA 5.
    - Adds "Record Management: Verify File Plan" (Records Manager, `AllowVerifyFilePlan`) after PLO tabling.
    - Adds the "To Branch" send-back (`SendBackType ≠ Administrator`).
    - The Minister refer-back goes to Receiver/Reassign → branches, otherwise to Admin QA.
    - No supervisor QA chain, no secondary-owner, skip or declined checks, and no separate status 3 after the ladder.
  - **DhetASProcess (DHET, uses legacy `ssw:HumanActivity`):**
    - The acknowledgement letter is done **before** routing, by the capture role, sequentially. The parallel ack branch is empty.
    - Final QA stops at level 3.
    - No supervisor chain.
    - Otherwise the same as the canonical process.
  - **TTPQProcess (uses legacy `ssw:HumanActivity`):**
    - Only one Final QA.
    - Adds Verify File Plan after PLO tabling.
    - No supervisor chain.
  - **DOLDGProcess (DoL DG tasks):**
    - Assign Branches is gated by the capturer's choice `step1_DraftResponse.EscalateToNextStep` instead of the type flag.
    - The branch has a **sequential owner relay**: Action (owner 1) → optional Action (`owner2Id` chosen by owner 1) → optional Action (`owner3Id` chosen by owner 2). The decision is "Skip next Owner" when the id is 0.
    - No Minister or PLO steps.
    - Single Final QA.
    - No supervisor chain.
- **Reusable patterns observed:** [config-flag-gated-steps] [capture-then-triage (wrong-referral close)] [assign-units-then-fan-out] [assign-owner-within-unit] [parallel-consult-join] [primary-wins-cancel-secondaries] [race-consolidate-cancels-branches] [cancel-parallel-on-refer-back] [n-level-chain (QA ladder) with conditional-skip-step] [escalate-to-next-level (human flag)] [typed-send-back (previous / owner / reassign / receiver / administrator)] [refer-back-to-previous-enabled-level] [dynamic-supervisor-chain (actor picks next approver post)] [actor-picks-next-owner relay (DOL)] [parent-child item linking (child waits; parent completion auto-completes children)] [parallel-side-task (ack letter)] [recursive-referral] [skip-completed-on-replay] [status-update-step]
- **Evidence quality:** Confirmed by direct reading: the canonical wiring (all 154 nodes resolved), the variant diffs (activity and condition sets compared programmatically, then key nodes read), the enum values, and the `CompleteTaskActivity` behaviour. Inferred: the business meaning of PQ, AS, DG, DM and PLO (from naming); that sub-status is maintained in C#; and the variant "client" attributions (DHET, TT, DoL) taken from file names.

### Report Process (eReports: draft → stakeholder consultation → management ladder → committee clusters → MayCo)
- **Files:** `boxfusion.GovFlow.eReports/Services/WWF/ReportProcess.xaml` (canonical, no variants). Helpers: `Model/eReportsProcessHelper.cs`, `Model/eReportsAssigneesHelper.cs`, `Model/eReportsBaseResponse.cs`, `Enums/ErActionType.cs`, `Enums/ReportSubStatus.cs`, `ReportResubmitter.cs`.
- **Domain entity / item type:** Report (a municipal council or committee report). It has a stakeholder list (departments and wards) and committee clusters.
- **Initiation:** the drafter starts it. Status = Draft via `UpdateItemStatusV3`.
- **Actors / roles:**
  - The drafter: `SinglePost(currentRoleId)`, later `SingleEmployee(currentUserId)` for final comments.
  - A reviewer post chosen in the response (`defaultResult.ReviewRoleId`).
  - Stakeholder assigners: `StakeholderAssignOwner(itemId, unitId)`, an org-unit receiver.
  - The commenter assigned by them: `SingleEmployee(AssignedToId)`.
  - A QA post chosen by the commenter (`QARoleId`).
  - Ward owners: `WardOwners`.
  - A supervisor post chosen in the response (`SupervisorRoleId`, with `IndexSupervisor`).
  - DCMs, CMs, "Tops" (Executive Committee Secretariat) and MMCs, from helper functions based on the report's directorate.
  - Gov administrators filter the report to committees.
  - Language Services: unit receiver, then the assigned editor, then a QA post.
  - Cluster secretaries per cluster, and the primary cluster secretary.
  - The MayCo secretary.
- **Ordered main path:**
  1. Status Draft.
  2. "Draft report" (drafter, Due and Checkpoint).
  3. Status Submitted.
  4. Progress indicator.
  5. While `EscalateToNext`: sub-status Review, then "Review report" by the chosen post. ReferredBack goes back to Review. Otherwise `ChangeSubmitter` and loop, so the reviewer can escalate again. This is an n-reviewer relay.
  6. Build the stakeholder progress items. Sub-status AwaitingStakeholders.
  7. `ParallelForEach` "Stakeholder ForEach". For each item:
     - **Department:** if StakeholderState is New: "Assign Report – {name}" → "Finalise/Consolidate Comments – {name}" (Recursive referral). ReferredBack goes back to Assign. Then "QA & Approve Comments – {name}" by the chosen QA post. ReferredBack with type ToCommenter goes back to Comments; otherwise QA repeats, and while `EscalateToNext` the QA repeats for the next QA. If StakeholderState is Consult, re-enter at Comments.
     - **Ward:** unless Skip: "Ward Comments – {name}" (Recursive referral).
  8. Sub-status Finalising. "Receive comments and draft Final Report" (drafter). ReferredBack goes back to step 6 (re-consult stakeholders).
  9. `globalReferBack = GetGlobalReferBack()`, which works out which later level triggered the consultation round. If it is not GlobalReturn, **return to that level** (MMC, Cluster Edit, Cluster Recommend, MayCo Resolve).
  10. Supervisor ladder: while `EscalateToNext`, "Supervisor Review and Approve" by the chosen post. ReferredBack: ForConsult → stakeholders; `IndexSupervisor = 0` → final report; otherwise the previous supervisor.
  11. Sub-status Finalising. Management ladder, each level gated by `AllowDCM`, `AllowCM`, `AllowTop` or `AllowMMC`:
      - "DCM Review and Approve"
      - "CM Review and Approve"
      - "Executive Committee Secretariat Review and Approve"
      - "MMC Review and Approve"
      ReferredBack goes to the previous enabled level, or `ToSED` goes to the originator or supervisor chain.
  12. Sub-status FilterAndLSCheck. "Filter Report to Relevant Committees" (Gov administrators). ReferredBack goes to MMC.
  13. Cluster progress items. If `EscalateToLS`: "Language Services – Assign Report" → "Language services – Edit Report Content" (Recursive referral; ReferredBack goes to Assign) → while `EscalateToNext`, "Language services – QA & Approve Comments" (ReferredBack goes to Edit).
  14. Sub-status AwaitingClusters. If there are clusters: `ParallelForEach` over the clusters, "Cluster Comment" by each cluster secretary. Any ReferredBack sets `clusterReferBack` → early completion → back to Filter.
  15. If there is a primary cluster: "Cluster Edit content" → "Cluster Recommend" (primary cluster secretary). Typed refer-backs: ToSED, ToFilterCommittees, ForConsult, Previous.
  16. Sub-status AwaitingMayCo. "MayCo Edit content" → "MayCo Resolve" (MayCo secretary). Typed refer-backs to SED, Consult, Admin (filter), Previous, cluster.
  17. Status Approved.
- **Decision points:**
  - `defaultResult.EscalateToNext` (repeated)
  - `If(defaultResult.Result = ReferredBack, false)`
  - `defaultResult.ReferBackType = eReportsBaseResponse.ReferBackForConsult | ReferBackToSED | ReferBackToFilterCommittees | ReferBackToCommenter | ReferBack`. The refer-back types are: ReferBack 0 = previous, ToOriginator 1, ToCommenter 2, ForConsult 3, ToFilterCommittees 4, ToSED 5, ToCluster 6.
  - `eReportsProcessHelper.AllowDCM/AllowCM/AllowTop/AllowMMC(itemId)`
  - `globalReferBack = GlobalReturn | GlobalReturnToMMC | ...ClusterEdit | ...ClusterRecommend | ...MayCoRecommend`
  - `defaultResult.EscalateToTop`
  - `defaultResult.EscalateToLS`
  - `clusters.Count > 0`
  - `primaryClusterId > 0`
  - `stakeholderState = StakeholderNew | StakeholderConsult | StakeholderSkip`
  - `checkItem.Type = StakeholderProcessData.Stakeholder` (department vs ward)
- **Approval / rejection / loops:**
  - Approval moves up each ladder.
  - There is no reject outcome in the flow. Cluster and MayCo results such as "hold in abeyance" or "withdrawn" exist only as sub-status values. Inferred: they are set in C#.
  - Refer-back has typed targets, including "for consultation", which re-opens the whole stakeholder fan-out and then **returns to the level that requested it** (the global-return pattern).
- **Escalation etc.:**
  - Due and checkpoint dates per step, with department- and ward-specific SLAs.
  - The Language Services due date is chosen by the user (`LSDueDate`).
  - No timers.
  - Recursive referrals are used on comment steps.
- **Parallel / multi-instance:**
  - `ParallelForEach` over the stakeholders (departments and wards), joined after all complete. No completion condition.
  - `ParallelForEach` over the clusters, with early completion on any refer-back.
- **Status / sub-status updates:**
  - Status: Draft → Submitted → Approved, using `UpdateItemStatusV3` with symbolic constants.
  - Sub-status (`UpdateItemSubStatus`, 11 uses): Review, AwaitingStakeholders, Finalising (×3), FilterAndLSCheck, AwaitingClusters (×4), AwaitingMayCo. The sub-status is set at the **entry of each stage**, including re-entry after loops.
- **Completion conditions:** "MayCo Resolve" not referred back → Approved. That is the only end in the XAML.
- **Client-variant differences:** n/a. Level presence is data-driven through the `Allow*` helpers.
- **Reusable patterns observed:** [draft-review-relay (escalate to another reviewer)] [stakeholder-consultation-fan-out (dept vs ward sub-types)] [assign-then-comment-then-QA per unit] [parallel-consult-join] [consult-round-then-return-to-requester (global return)] [dynamic-supervisor-chain] [n-level-chain with conditional-skip-step] [typed-refer-back (previous / originator / consult / admin)] [optional-specialist-detour (Language Services)] [committee-cluster fan-out with cancel-on-refer-back] [primary-cluster-then-executive-committee] [sub-status-per-stage] [recursive-referral]
- **Evidence quality:** Confirmed: wiring, conditions, step names, the sub-status and constant values, and `GetGlobalReferBack`. Inferred: the meaning of "SED", "MMC", "MayCo" and "DCM/CM" (municipal titles, from naming), and that cluster and MayCo outcome sub-statuses are written outside the flow.

### Meeting Version (SmartCommittees)
- **Files:** `boxfusion.GovFlow.SmartCommitees/Workflow/MeetingVersionProcess.xaml`. Activity: `Workflow/Activities/CompleteSCActivitity.cs`.
- **Domain entity / item type:** `MeetingVersion`.
- **Initiation:** on create (input `itemId`).
- **Actors / roles:** all three steps are configured (`Assignees={x:Null}`, with ConfigurationUids), so the assignee is defined in configuration.
- **Ordered main path:**
  1. Status 2.
  2. `DataDrivenHumanActivityV2` "Create Meeting Version" (`MeetingVersionActions.Create`).
  3. `DataDrivenHumanActivityV3` "Upload Minutes".
  4. `CompleteSCActivitity`: SharePoint sync if enabled.
  5. `DataDrivenHumanActivityV3` "Filing".
  6. Status 3.
- **Decision points:** none. Responses are captured into variables but never branched on.
- **Approval / rejection / loops:** none.
- **Escalation etc.:** none in XAML. The code activity catches exceptions and logs to Elmah.
- **Parallel:** none.
- **Status updates:** 2 → 3.
- **Completion:** a single end.
- **Client-variant differences:** n/a.
- **Reusable patterns observed:** [linear-task-sequence] [system-step (sync) between human steps] [filing-final-step] [status-bracket]
- **Evidence quality:** Confirmed.

### User Profile Update / User Profile Verification (core GovFlow)
- **Files:**
  - Canonical: `boxfusion.GovFlow/Services/Workflow/UserProfileVerifications/UserProfileVerificationProcess.xaml`.
  - Variant: `boxfusion.GovFlow/Services/Workflow/UserProfileUpdates/UserProfileUpdateProcess.xaml`.
  - Defaults: `*WorkflowDefaultsProvider.cs`.
- **Domain entity / item type:** a UserProfileVerification or UserProfileUpdate request item.
- **Initiation:** the user submits a profile change or a verification request.
- **Actors / roles:**
  - Update: `UserProfileUpdateWorkflowDefaultsProvider` sets the assignment model `WorkflowRoleByGroup` with the workflow role **PostAdministrator** for "TakeAttention". Confirmed.
  - Verification: "Review And Verify" (the variable is named `supervisorResponse`), then "Confirm User Profile". Assignees come from configuration and the defaults provider. The supervisor role is Inferred from the variable name.
- **Ordered main path:**
  - Verification:
    1. Status 2.
    2. `DataDrivenHumanActivity` "Review And Verify".
    3. `FlowSwitch` on the result: Declined → status 4 (end). Approved → `DataDrivenHumanActivity` "Confirm User Profile" (end, **no closing status update**). Other responses: no edge, so the flow ends.
  - Update:
    1. Status 2.
    2. `DataDrivenHumanActivity` "Review and Approve" (TakeAttention).
    3. Status 3. No branching.
- **Decision points:** `supervisorResponse.Result.GetValueOrDefault()` switch with cases Declined and Approved.
- **Approval / rejection / loops:** approve → confirm. Decline → status 4. No loops.
- **Escalation etc.:** none.
- **Parallel:** none.
- **Status updates:** 2 → 4 (declined). Update process: 2 → 3. The Verification approved path leaves the status at 2 in the XAML, presumably closed in C#. That is Inferred.
- **Completion:** declined (4), approved and confirmed, or reviewed (Update).
- **Client-variant differences:** Update is the single-step form. Verification adds the approve/decline switch and the confirm step.
- **Reusable patterns observed:** [approve-reject] [verify-then-confirm] [single-review-task] [status-update-step] [role-by-group assignment from defaults provider]
- **Evidence quality:** Confirmed: flow, ActionTypes and the Update defaults. Inferred: the Verification assignees and the missing final status.

### Alert (Shesha core)
- **Files:** `Shesha/app/Shesha.Services/Workflow/Alerts/AlertProcess.xaml` (helper `AlertWorkflowHelper.cs`).
- **Domain entity / item type:** Alert, linked to a Notification with a `TaskDistributionList`.
- **Initiation:** an alert is raised (input `alertId`).
- **Actors / roles:** `AlertWorkflowHelper.GetAssignees(alertId)` maps the notification's distribution-list items of type System to `StepAssignee`, by sub-type (Person, …). The action text is computed (`GetActionText`).
- **Ordered main path:**
  1. Status 2.
  2. `HumanActivityV3` "TakeAttention" (distribution-list recipients).
  3. Status 3.
- **Decision points:** none.
- **Approval / rejection / loops:** none. This is an acknowledgement task.
- **Escalation etc.:** none.
- **Parallel:** not multi-instance. All recipients sit on one task as a group.
- **Status updates:** 2 → 3.
- **Completion:** a single end.
- **Client-variant differences:** n/a.
- **Reusable patterns observed:** [acknowledge-task (take attention)] [assignees-from-distribution-list] [status-bracket]
- **Evidence quality:** Confirmed.

### Letter Process (core GovFlow): no process
- **Files:** `boxfusion.GovFlow/Services/Workflow/LetterProcess.xaml`
- **Finding:** an empty `<Activity>` shell. It has only namespace and assembly imports and no body. Letters in this codebase are routed by C# step classes in the same folder (`SerialStep`, `ParallelStep`, `ReferralStep`, `DraftStep`, `ManualStepBase` …). Those classes are outside this XAML group and were not analysed.
- **Evidence quality:** Confirmed: the file is empty.

---

## Cross-family patterns (Group A)

| Pattern | Intent | Structure (steps + decisions) | Seen in | Naming conventions observed |
|---|---|---|---|---|
| **Status bracket** | Mark an item in-flight, then done | `UpdateItemStatus(2 Submitted)` at entry → … → `UpdateItemStatus(3 Approved)` at each end. Draft (1) is set first when there is an initiator draft step. | All 10 non-empty processes | Integer statuses from `RefListSubmissionStatus` reused as the generic item status. V2 adds `OnlyIfStatusIs`. V3 uses symbolic constants. |
| **Sub-status per stage** | Show which stage a long process is in | `UpdateItemSubStatus(stage)` placed immediately before each stage, and again on every loop re-entry | ReportProcess (11×). Enum present but unused in XAML for Task Tracking. | "Review", "AwaitingStakeholders", "Finalising", "FilterAndLSCheck", "AwaitingClusters", "AwaitingMayCo". DisplayName "<Stage> Substatus". |
| **Initiator draft step** | Let the initiator compile or capture, and resume there after a send-back | First human task assigned to the starting post or capture role, `IsDraftStep`, `SkipCompleted`. Bookmark "Draft". | Submission, Resolution, TaskSuper (Capture Task Details), Report | "Compile Draft", "Capture …", "Draft report", "Capture Task Details" |
| **Progress-indicator pre-plan** | Show the future route before steps activate | `AddItemsToProgressIndicator(items, PlaceholderBookmarkName, hint)` right after submit and after each fan-out decision, often inside an index loop over the chosen units | Submission, Resolution, TaskSuper and variants, Report | Placeholders "resolution-base", "departments", "report-base", "report-stakeholder", "report-cluster", "rlsSubprocess" |
| **Approve / reject switch** | Binary decision on a review | Human task → `FlowSwitch` on `Result` with keys Approved, Declined, ReferredBack, plus Default | Submission, UserProfileVerification | Response keys come from `RefListHumanResponseType`. Default routes to "continue". |
| **Data-driven serial chain (n-level)** | Route through an ordered, per-item list of approvers | Loop: `next = NextX(item)` → decision `next Is Nothing` → dynamic human task (assignee, text and type from the row) → switch → loop | Submission (signatories and nested pre-signatories) | Bookmarks encode identity, e.g. `signatory_<id>_<person>_<role>`, `presignatory_…` |
| **Config-flag-gated ladder (n-level with conditional skip)** | One template covers many client configurations | For each level: decision `Allow<Level> And (prev.EscalateToNextQA)` → task → decision ReferredBack? → back to the previous enabled level (nested AllowX fallbacks) | TaskSuper and all variants (Global QA 1–3, DG, Final QA 1–5, DM, Minister, PLO), Report (DCM / CM / Top / MMC) | Flags `Allow*` on a type/config entity. Decision DisplayNames "AllowQA2", "AllowFinalQA3", "Allow DCM". |
| **Escalate-to-next (human-chosen)** | The reviewer decides whether a further level is needed | Response flag `EscalateToNext` / `EscalateToNextQA` / `EscalateToTop` / `EscalateToLS`. The next level runs only if it is set. | TaskSuper, Report | "Escalate", "Escalate to Next" |
| **Dynamic supervisor chain** | The actor picks who reviews next (post) | Response carries `SupervisorRoleId` and `SupervisorIndex` → assign → the same task re-entered with the new post. Refer-back to the previous index. | TaskSuper (Supervisor Branch QA), Report (Supervisor Review, Review report via `ReviewRoleId`) | "Prev Supervisor", "Escalate" |
| **Actor picks next owner (relay)** | Hand an action from person to person | Action response `OwnerId` → `ownerNId` → decision `ownerNId = 0` "Skip next Owner" → Action(ownerN) | DOLDGProcess (up to 3 owners) | "Action (Comment)" |
| **Typed refer-back / send-back target** | Return work to a chosen earlier point | ReferredBack, then a second decision on `SendBackType` / `ReferBackType` / history-computed target | TaskSuper (Previous / Owner / Reassign / Receiver / Administrator), Report (Previous / Originator / Commenter / Consult / FilterCommittees / SED), Submission (history-computed + DirectReturn) | Decision DisplayNames "ReferBack", "To previous", "to SED", "to Consult", "to Admin", "Reassign" |
| **Refer-back loop to previous step** | Simple rework | `If(result = ReferredBack)` → edge back to the earlier task | Every multi-step family | Bare "ReferBack" decision after almost every task |
| **Assign units then fan out (parallel consult/join)** | Work done by several org units in parallel | Admin picks units → progress items per unit → `ParallelForEach` over the unit ids → per unit: assign owner → action → (QA) → implicit join | Resolution, TaskSuper (+variants), Report (stakeholders, clusters) | "Assign departments"/"Assign Branches", "Assign owner", "Action", "Assign Report – {name}" |
| **Org unit as assignee** | Route to a unit's receiver rather than a person | `StepAssignee{ItemId=unitId, TypeShortAlias=<OrgUnit>}` + resolver, or helper `StakeholderAssignOwner(unit)` | Resolution, Report | Role "Branch Receiver" |
| **Cancel parallel on refer-back / early completion** | Abort sibling branches when one branch needs re-planning | Branch sets a shared flag → `ParallelForEach.CompletionCondition = flag` → after the join, a decision on the flag loops back to the planning step | Resolution (`parallelLoopback`), TaskSuper (`branchReferBack`, `branchSetParent`), Report (`clusterReferBack`) | "parallelLoopback?", "Branch Refer Back", "clusterReferBack" |
| **Primary wins, cancel secondaries / consolidator race** | The first authoritative answer closes the rest | `primaryBranchCompleted = CancelSecondaryBranches()`, or a parallel consolidate branch → `CancelAllBranchesForItem` → CompletionCondition | TaskSuper, DhetPQ | "Cancel outstanding branches", "BranchesAndConsolidate" |
| **Consult round then return to requester** | A later approver asks for more consultation without losing their place | Refer-back type ForConsult → re-run the stakeholder fan-out → `GetGlobalReferBack()` reads the last completed level → jump straight back to it | Report | GlobalReturnToMMC, …ToClusterEdit, …ToClusterRecommend, …ToMayCoRecommend |
| **Admin/PA review gate** | A delegate checks the principal's decisions | After the principal's response: decision on a per-user setting (`AdminReviewsApproved` / `Declined` / `SentBack`) → "Review Approved" / "Review Declined" / "Review Sent Back" by the admin person | Submission | "Need admin action?", "Need admin's review?", "Don't need review by Admin?" |
| **Legal / specialist pre-review** | A mandatory specialist check before certain approvers | Decision on the approver type → specialist step(s) → continue | Submission (RLS Coordinator → Head of RLS before Approval-type signatories), Report (Language Services detour if `EscalateToLS`) | "RLS Coordinator", "Head Of RLS", "Language Services – Assign / Edit / QA" |
| **Parallel side task** | Independent admin work alongside approval | `Parallel{ sideTask, mainFlow }` | Submission (File Reference ‖ Approval), TaskSuper (Ack Letter ‖ branches + QA) | "File Reference and Approval process", "ActionParallel" |
| **Per-recipient multi-instance** | One task per derived recipient | `ForEach` (sequential) over a computed id list → HumanActivity with the bookmark suffixed by the id | Submission (Sign Related Documents per letter or circular signatory post) | Bookmark `sign_<postId>` |
| **Post-approval dispatch steps** | Physical or electronic distribution after approval | Code activity "Complete" → decision `NeedX` (only if Approved or PartiallyApproved) → "Letter Post" → "Circular Distribution" | Submission | `NeedLettersPost`, `NeedCircularDistribution` |
| **Filing / archive as the final step** | Records management | Final "Filing" or "Verify File Plan" task (often `SkipCompleted`), optionally skipped by classification, then a SharePoint sync activity | Submission, MeetingVersion, DhetPQ, TTPQ | "Filing", "Record Management: Verify File Plan", `ShouldSkipFilingStep` |
| **Completion code activity** | Final status, notifications, cascade | Custom `Complete*Activity` after the last human step | Submission (`CompleteSubmissionActivity`), TaskSuper (`CompleteTaskActivity` auto-completes children), MeetingVersion (`CompleteSCActivitity`) | "Complete<Domain>Activity" |
| **Parent/child item linking** | Duplicates or related items follow a master | Response `ParentAction=SetParent` → cancel the branches → "Child Action" waits → parent completion resumes the child (Approved); RemoveParent → restore and re-run | TaskSuper and variants | `TaskTrackingParentAction` None / SetParent / RemoveParent |
| **Capture triage / early close** | Close items that should not be processed | Capture response `WrongReferral` → optional acknowledgement letter → status 3 | TaskSuper and variants | "not WrongReferral" |
| **Skip-completed replay** | Re-run the flowchart after a send-back or resubmit without redoing done work | `SkipCompleted` on tasks + `*Resubmitter` reconstructing typed responses. Flags such as `approveReferBack` turn skipping off for deliberate rework. | Submission, Resolution, TaskSuper, Report (`skipCompleted` variable) | `SkipCompleted=[Not approveReferBack]` |
| **Ad-hoc referral on a task** | Consult someone without changing the route | `ReferralMode = Simple/Recursive`, `ReferralActionText="Comment"` on the task | Resolution, TaskSuper, Report, Submission | "Comment", "Comment as Referral" |
| **Single acknowledgement / confirmation task** | Someone must acknowledge or confirm | Status 2 → one task → status 3 | Alert ("TakeAttention"), SubmissionArchiving ("Confirm Submission Archiving"), UserProfileUpdate ("Review and Approve") | ActionType "TakeAttention" |

**Naming conventions summary:**
- Human-task labels are "Verb + object": "Assign owner", "Review report", "Confirm User Profile". Ladder levels are numbered by suffix: "Global QA 1..3", "Final QA 2..5".
- Every flowchart decision DisplayName is either a question ("Has any responses?", "Need admin action?", "Is it Stakeholder?") or a flag name ("AllowQA1", "ReferBack", "Escalate").
- Bookmark names are unique per instance and use `<Action>_<entityId>[_<subId>]` (e.g. `AssignOwner_<unitId>`, `GlobalQA3_<typeId>`).
- Response variables are typed per step family (`TaskQAResponse`, `ResolutionAssignOwnerResponse`, `eReportsBaseResponse`). Those types carry the routing data (`EscalateToNextQA`, `SendBackType`, `SupervisorRoleId`, `OwnerId`, `UnitsId`, `BranchesIdnew`) along with the outcome.
- Assignment styles: `SingleWorkflowRole("<Module>", "<Role>")`, `Post(id)`, `Employee(id)`, org-unit `StepAssignee`, a helper function, or configuration (null in the XAML).

**Absent in Group A (Confirmed by search across the 14 files):** WWF timers (`Delay`), `Pick`, `TryCatch`, `Compensate`, and `CancellationScope`. Timeouts and escalation by time are not modelled in the flowcharts.

**Could not interpret / limits:**
- `LetterProcess.xaml` is empty.
- The responses offered on `DataDriven*` steps live in DB configuration (`ConfigurationUid`), so the full response sets for MeetingVersion, SubmissionArchiving, the profile processes, and the configured steps in Submission are unknown.
