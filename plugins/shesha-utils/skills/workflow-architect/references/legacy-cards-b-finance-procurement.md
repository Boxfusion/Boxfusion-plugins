# Group B: Finance / Procurement legacy WWF workflow patterns

## Contents (generated)
Grep a heading to jump to it, e.g. `grep -n "^### Leave Approval" <file>`.

- Conventions that apply to every family
  - Payment (Invoice-to-Payment) Process
  - Invoice Process (Invoice-level approval with EAF)
  - Order Uploading Process
  - BAS Payment Process (eBASPayments)
  - Quotation / RFQ Process (Quotation Management)
  - Requisition Process
  - Expenditure Approval (EAF) Process
  - Supplier Registration Process
  - Tender Process (eBid Management)
  - Demand Management Plan (DMP) Process
- Cross-family patterns (Group B)
- Files I could not fully interpret


Source: `PD-SmartGov/app` (the legacy repository; ask for its local path or `legacyRepo` in `.claude/workflow-architect.json`) (read-only). 31 `.xaml` files analysed.
Method: view-state was stripped and each Flowchart was turned into a node graph (FlowStep / FlowDecision / FlowSwitch plus wiring) with
`tools/groupb_wfgraph.py`, condensed with `tools/groupb_oneline.py`, and client variants were diffed against the canonical file with `tools/groupb_wfdiff.py`.
Adjacent C# was read only to resolve statuses, thresholds and assignees.

## Conventions that apply to every family

- **Item status codes.** `bgw:UpdateItemStatus Status=[n]` uses the GovFlow submission-status ref-list: 1 = Draft, 2 = Submitted / In progress, 3 = Approved / Completed, 4 = Declined / Rejected, 6 = Cancelled. Source: `boxfusion.GovFlow/Domain/Enums/RefListSubmissionStatusWatermark.cs`. Confirmed.
- **Two-level status model.** The generic `UpdateItemStatus` (lifecycle) is paired with a domain-specific `UpdateItemSubStatus`, which uses enums such as `RefListPaymentStatus`, `RefListRfqStatus` and `RefListRequisitionStatus`. `UpdateItemSubStatusV2` adds a guard `Condition` (for example, skip if the item is still Draft).
- **Human tasks.**
  - `HumanActivity` / `HumanActivityV3` / `V4` set assignees inline in the XAML.
  - `DataDrivenHumanActivity` (V1–V3) carries a `ConfigurationUid`. Its assignees, form and enablement come from a DB `HumanActivityConfiguration`, which points to an `ICustomAssignee` class (examples: `Payments/Workflow/Assignees/*`, `QuotationManagement/Workflow/Assignees/*`).
  - Every task has `ActionType` (an enum per module), `ActionText`, `BookmarkName` and `SortIndexOnProgressBar`. The designer annotation is usually written as `"<step no>. <Role> <Action>"`, for example `"6. Authoriser Authorise Capturing"`. That annotation is the most reliable source for the actor role.
- **Responses.** A task writes a `GovflowHumanResponse`, or a subclass such as `MatchAndVerifyResponse` or `ConfirmServiceDeliveryResponse`. Routing uses:
  - `Result` (`RefListHumanResponseType`: Approved / Declined / ReferredBack / Cancelled / PartiallyApproved / SkippedDisabled / ApprovedWithModifications)
  - `Subresult`, mapped onto a typed domain outcome such as `OrderMatchingOutcome`, `DeliveryStatus` or `RejectionStatus`. Several modules do this mapping in `*Resubmitter.cs` (`IResubmitter.GetResult`).
- **Progress bar forecasting.** `ssw:AddItemsToProgressIndicator` pre-creates upcoming steps on the item's progress bar, often conditionally. It is UX only and does not affect routing.
- **SLA / due dates.** `DueDate=[WfSettings.DueDate()]` or a per-step getter (`WfSettings.GetCapture(paymentId)`, etc.) computes a deadline from a configured SLA on a business calendar (`Payments/Workflow/WfSettings.cs`). No timer boundary events, escalation transitions or `Delay` activities appear in any Group B file. Deadlines are informational. Confirmed for InvoiceProcess and BASPaymentProcess; other files set no DueDate in XAML (it may come from data-driven configuration, which is Inferred).
- **Side effects outside the diagram.** `*WorkflowEventHandler.cs` classes react to task completion by `ActionType` and update domain fields, for example the payment event handler sets CM invoice status to Paid. The XAML is not the whole story.
- **No TryCatch, Pick, ForEach or ParallelForEach** was found in any Group B file. Multi-instance approval is always a hand-rolled `index < list.Count` loop. The only `Parallel` is in the canonical `PaymentProcess.xaml`.

---

### Payment (Invoice-to-Payment) Process

- **Files:**
  - Canonical: `boxfusion.GovFlow.Payments/Workflow/PaymentProcess.xaml`
  - Variants (`boxfusion.GovFlow.Payments/Workflow/`):
    - "LOGIS / SafetyNet" cluster: `PaymentProcessDOH.xaml`, `PaymentProcessDHET.xaml`, `PaymentProcessDSD.xaml`, `PaymentProcessDEDEA.xaml`, `PaymentProcessKZNDOT.xaml`, `PaymentProcessKZNOTP.xaml`
    - "Supplier-portal + sequential sign-off" cluster: `PaymentProcessCollins.xaml`, `PaymentProcessECSRAC.xaml`, `PaymentProcessNWDOH.xaml`, `PaymentProcessMPG.xaml`, `PaymentProcessImplAgentMPG.xaml`
- **Domain entity / item type:** `Payment`, which groups one or more supplier invoices against a purchase order. Args: `paymentId`, `currentUserId`, `currentRoleId`, `useCheckInOption`.
- **Initiation:**
  - Canonical: a draft human step `Register Invoice` (`IsDraftStep=True`, "Finance Register Invoice & issue receipt"), then `UpdateItemStatus 2`.
  - Variants start with the decision `From Supplier Portal?` (`PaymentProcess*Helper.IsPaymentRegisteredViaSupplierPortal(paymentId)`):
    - True: the supplier's draft step "Scan and upload invoice on the portal", assigned via `Get SupplierDraftStepAssignees`.
    - False: an internal "Register, Scan and Upload Invoice" step.
  - KZNOTP adds a third entry, `From Bursary Management System?`.
  - Next, `GetSubmittedAs(paymentId)` switches on what was submitted: `NewInvoice` runs the full process. `ResponseToQuery` runs `ResumeQueriedPaymentsProcessesActivity` (wakes the *original* payment's workflow) and completes this one. `RejectedInvoice` runs `RejectInvoicesActivity` and completes.
- **Actors / roles:** Finance/Registry clerk, Scan clerk, Payments Processing (Match & Verify), End-User (confirms delivery), SCM (re-route / review rejection), Ordering Section (create/change order), ISS (create supplier), Supplier (respond to query), Capturer (WALKER/LOGIS/BAS/MuniSoft), Authoriser, Ordering Supervisor / Finance (bank release for amounts over R1m), Registry (file voucher).
  - Resolution is mostly data-driven (`ConfigurationUid` → assignee classes such as `EndUserAssignee`, `EndUserSupervisorAssignee`, `LogisCapturerAssignee` and `PaymentApproverAsPerDOAAssignee`, which picks the workflow role from config and uses a delegation-level resolver).
  - Supplier steps use `Assignees=[...GetSupplierDraftStepAssignees]` plus `PreferredAssigneeResolvers`.
  - KZNOTP builds a dynamic list of "Responsibility Manager" approvers (`GetAllSupervisorsSignModel`).
- **Ordered main path (canonical):**
  1. AddItemsToProgressIndicator (system).
  2. DataDrivenHumanActivity → Register Invoice → Finance. Draft step.
  3. UpdateItemStatus 2.
  4. FlowDecision `Scan step enabled?`, then optional DataDrivenHumanActivity → Scan and upload documents → Finance. Response: ReferredBack (back to step 2) or continue.
  5. FlowSwitch `GetSubmittedAs` (see Initiation).
  6. **Parallel** (CompletionCondition = `matchAndVerifyCompleted`) with two branches:
     - Branch A: if `deliveryConfirmationRequested And Not deliveryConfirmed`, run SetInProgressComment("Referred to the End-User to confirm delivery"), then DataDrivenHumanActivity → Confirm Service Delivery → End-User. Outcomes: DeliveredSatisfactorily / DeliveryUnacceptable / WrongPersonToConfirmDelivery.
     - Branch B: DataDrivenHumanActivity → Processing Match to order and Verify → Payments Processing. Response: ReferredBack (= "ask end-user", sets `deliveryConfirmationRequested=True`) or done. Then CancelActiveTasksActivity and `matchAndVerifyCompleted=True`.
  7. FlowSwitch on `Step4Response.OrderMatchingOutcome`:
     - `SendForProcessPayment`: main path.
     - `SendForSupplierRegistration`: ISS Create Supplier.
     - `SendForEndUserRelatedQuery`: End-User respond.
     - `SendForCreateOrder`: Create new Order, then Authorise new Order.
     - `SendForChangeOrder`: Update PO Amount, then Authorise Change Order.
     - `SendForSupplierRelatedQuery`: Supplier respond, then ResetOutstandingSupplierQueriesFlag.
     - `SendBack`: back to Scan/Register.
     - All side paths loop back to step 6 (Match & Verify).
  8. DataDrivenHumanActivity → Capture Invoice to WALKER → Capturer. Response: ReferredBack (to step 6) or continue.
  9. DataDrivenHumanActivity → Authorise Capturing → Authoriser. Response: ReferredBack (to step 8) or continue.
  10. FlowDecision `Step6Response.GreaterThenR1m`. True: DataDrivenHumanActivity → Release via letter to bank → Ordering Supervisor.
  11. FlowDecision `Is Paperless?`. False: ReconcileDisbursementsAndNotifySuppliersActivity (system). `Rejected?` True loops to Capture Invoice (step 8). Otherwise DataDrivenHumanActivity → File Voucher → Registry.
  12. FlowDecision `Need close order?` (`CloseOrderAfterPayment`). True: ChangeOrderPaymentStatusActivity(Closed).
  13. UpdateItemSubStatus Paid, then UpdateItemStatus 3.
- **Decision points:**
  - Scan step enabled (`UseScanAndUploadStep`)
  - Submitted-as type
  - Order-matching outcome (7-way)
  - Delivery status (3-way)
  - Rejection review status (`SendBackToEndUser` / `SupportRejection` / `OverridePaymentRejection`)
  - Amount over R1m (`GreaterThenR1m`: sum of invoice totals > 1,000,000, `PaymentWorkflowHelper.cs`)
  - Paperless
  - Close order after payment
  - Disbursement reconciliation rejected
- **Approval / rejection / refer-back / resubmission:**
  - Refer-back is uniform: `(Not StepNResponse.Result Is Nothing) And (Result.Value = ReferredBack)`. It goes to the **immediately preceding** human step (capture to match, authorise to capture, authorise-new-order to create-new-order).
  - Delivery rejection runs "SCM Review rejection". `SendBackToEndUser` re-runs Confirm Delivery. `OverridePaymentRejection` treats delivery as confirmed. `SupportRejection` runs CancelActiveTasks, RejectInvoices, SubStatus Rejected and Status 4.
  - `WrongPersonToConfirmDelivery` runs "SCM Re-route to correct end-user", then Confirm Delivery again.
  - Re-entry after a query is a *new* workflow instance submitted as `ResponseToQuery`, which resumes the parked one.
- **Escalation, timeouts, delegation, exception handling:**
  - No timers.
  - `CancelActiveTasksActivity` kills the sibling branch's open tasks when one branch finishes.
  - `SetInProgressCommentActivity` greys out the waiting Match & Verify task while the end-user is consulted.
  - Check-in scope (`CheckInScope=ConfirmDelivery`, `skipCheckInOnMatchAndVerifyStep`) controls task claiming.
  - DEDEA has an explicit human step "Escalate to SCM" as an outcome (`SendToSCM`) of Match & Verify / LOGIS capture.
- **Parallel / multi-instance work:**
  - Canonical: one `Parallel` with a completion condition. The main task (Match & Verify) runs while an optional consult (end-user confirms delivery) runs alongside. Completing the main task cancels the consult.
  - KZNOTP: sequential multi-instance loop over Responsibility Managers (`supervisorIndex < supervisors.Count`).
- **Status / sub-status updates:**
  - Status: 2 on submit, 3 on Paid/Completed, 4 on Rejected.
  - Sub-statuses (variants): `InProgress`("Registered"), `VerifiedByFinance`, `AuthorisedByEndUser`, `AwaitingSupplierResponse`, `Captured`, `AwaitingInvoicePaymentStatus` (DSD), `DisbursementRejected`, `Paid`, `Rejected`, `Completed`.
- **Completion conditions:** Paid (3), Completed-as-query-response or rejected-resubmission (3), Rejected (4). Canonical also ends silently if `IsRejected(paymentId)` after the Parallel.
- **Client-variant differences:**
  - **DOH / DHET / DSD / DEDEA / KZNDOT / KZNOTP (LOGIS cluster).** These drop the Parallel. The sequence is Match & Verify → Confirm delivery → optional `Supervisor: Confirm Delivery` (`NeedToConfirmDeliveryBySupervisor`) → "Capture and link Invoice on LOGIS" → "LOGIS Pre-authorise" → "Authorise payment" → over R1m "Release payment on SafetyNet" → Reconcile → "Attach Payment Stub" → close order → Paid.
    - Capture, pre-authorise and authorise have multi-target send-backs (`SendBackForEndUser`, `SendBackForOrderMatching`, `SendForSupplierRelatedQuery`, `SendToSCM`) read via `GetSubResultActivity`.
    - New Match & Verify outcomes: `SendForOrderRecapture` (Order Recapture, then Authorize Recaptured Order with ReferredBack/Approved) and `SendForProcessPaymentWithoutConfirmationOfDelivery` (skip delivery confirmation).
    - DHET adds "Link invoice to Contract Milestones" (`NeedLinkToContractMilestones`), "Quality Assure", `StampInvoiceActivity`, "Capture Payment Number" and "Payment Disbursement" with `disbursementStatus` Failed/Processed.
    - DSD (largest) adds:
      - Assign End-User (supplier-portal path)
      - Capture Order Details (`SendForOrderCreation`)
      - linking by `LinkInvoiceToLineItem` (Contract milestones / Budget items / GRV line items / Order line items)
      - SCM Upload Signed SR, QA (`PaymentNotCompliant` → "Payment Section Respond to query"), Approve Payment
      - `AwaitingInvoicePaymentStatusActivity` (external ERP sync, `DeclinedButProceed` → SCM Supervisor Review rejected)
      - "Release Payment On FNB" when `PaymentRequireDisbursementReportReconciliation()` is false
      - post-payment system chain `AddContractExpenditure` → `GenerateProofOfPayment` → `StampProofOfPayment` → `SendProofOfPayment` → `MassTransitPaymentActivity` (message-bus publish on every end state)
    - DEDEA adds "Verify part payment" (`NeedVerifyPayment`), "Perform ICU verification" and "Cancel Order" before rejection.
    - KZNDOT/KZNOTP add Prepare Payment Pack → QA Payment Pack (and V5 doc), `StampPaidActivity`, an Authoriser outcome `PartiallyApproved` → "CFO Approves Payment", and `CreateSupervisorStepsActivity`. KZNOTP's QA outcome routes to `ResponsibilityManager` / `Scm` / BursMan reject.
  - **Collins / ECSRAC / NWDOH / MPG (sign-off cluster).** Confirm delivery comes *before* matching (except Collins, where Finance accepts and matches first). Then `OrderExists?` / `NeedRecaptureOrder?` → Order Capturing or Re-capturing → Supervisor verify → Match & Verify → a **linear chain of sign-offs**:
    - Collins: Supervisor (Dir+) → SCM Manager → CFO → MM (Municipal Manager) → MuniSoft capture → Supervisor approve on MuniSoft.
    - ECSRAC/NWDOH: Supervisor sign per DOA → capture (LOGIS/WALKER) → authorise → Post-audit registry file → Audit (QA) voucher → Processing unit verify → Remittance unit authorise.
    - ECSRAC/NWDOH: `Is above 5 million?` (`CheckOrderAmount`) inserts "CFO recommend the invoice".
    - MPG: `Require Payment Stub?`, and over R1m "Confirm Payment".
    - Here a disbursement rejection sets SubStatus `DisbursementRejected` and loops to capture.
  - **ImplAgentMPG.** Top-level FlowSwitch on `GetServiceType` with three **embedded sub-Flowcharts**:
    - "Internal Project" and "Implementing Agent": PM/Engineer verify → PM/Engineer Supervisor approve, a two-level rejection review (review rejection, then supervisor approve rejection), `IntergratePaymentActivity` ("Integrate Invoice to Relevant Department") and `PaymentVerificationOutcomeActivity`.
    - "Goods and Services".
    - All three then converge on a shared tail (`End Process?` → LOGIS capture → audit → pre-authorise → authorise → reconcile → stub → over 1M confirm → Paid).
- **Reusable patterns observed:** [refer-back-to-previous-step], [multi-outcome-router], [query-side-loop-return-to-hub], [parallel-consult-join], [cancel-sibling-tasks], [amount-threshold-routing] (R1m, R5m), [conditional-skip-step], [n-level-chain], [system-integration-step] (LOGIS/WALKER/BAS/MuniSoft/SafetyNet/FNB/MassTransit), [await-external-event] (disbursement reconciliation, invoice payment status sync), [two-stage-rejection-review], [reroute-wrong-assignee], [entry-channel-switch] (portal / internal / BursMan), [resume-parked-instance], [subprocess-by-type], [status-update-step], [sub-status-milestones], [post-completion-system-chain].
- **Evidence quality:** Confirmed for graph, decisions, outcomes and statuses (all read from XAML). Actor roles are Confirmed via annotations. Exact assignee resolution for data-driven steps is Inferred (DB configuration not inspected).

### Invoice Process (Invoice-level approval with EAF)

- **Files:** `boxfusion.GovFlow.Payments/Workflow/InvoiceProcess.xaml` (class `InvoiceWorkflow`; uses C# expressions). No variants.
- **Domain entity / item type:** Invoice (`invoiceId`) linked to an order, budget items and milestones.
- **Initiation:** HumanActivity "Attach and submit invoice to Payments", assigned to `SingleEmployee(currentUserId)`, then Status 2.
- **Actors / roles:**
  - Inline `GovflowAssignee.SingleWorkflowRole("Payments", <role>)` for: Invoice Capturer, Finance Verifier, Authoriser, BAS Capturer, ICU Verifier, BAS Authoriser, Declined Invoice Reviewer.
  - End-user steps are assigned to `InvoiceWorkflowHelper.GetConfirmationOfDeliveryPersonId(invoiceId)`.
  - EAF approvers come from `BuildEAFApproversListActivity` (`EAFApprovers[i].Assignee`).
- **Ordered main path:**
  1. Attach & submit (initiator).
  2. Capture invoice information and Match to order (Invoice Capturer). ReferredBack returns to 1. `IsRejected` runs `CompleteInvoice(4)`.
  3. UpdateBudgetAllocations (system).
  4. If `OrderWithPartialPayments`: Map Invoice to Milestones.
  5. Confirm Delivery of Services (end-user). NotDelivered runs `CompleteInvoice(4)`.
  6. If `HasMultipleBudgetItems`: Map invoice to Budget Items (Approved / Declined → 4). Otherwise AutoMapToBudgetItem.
  7. BuildEAFApproversList.
  8. End-User Approve invoice (Approved / Declined). Declined runs "Review Declined invoice": Approved confirms the decline and runs `CompleteInvoice(4)`; otherwise it goes back to 8.
  9. If not `SufficientFunds`: "Reallocate funds" (end-user), then continue.
  10. If `OrderWithPartialPayments`: EAF loop `EAFIndex < EAFApprovers.Count()` → "Approve Invoice" (bookmark `supervisorApprove{i}`). Approved goes to the next approver. Declined runs `CompleteInvoice(4)`.
  11. If not `InvoiceWithinOrderAmount`: End User "Get memo approving over expenditure" (Declined → 4).
  12. Verifier Complete checklist & sign.
  13. Authoriser Authorise.
  14. Capturer Capture into BAS.
  15. ICU Verify compliance.
  16. Authoriser QA capture & authorise on BAS.
  17. If `CloseOrderAfterPayment`: CloseOrderActivity.
  18. `CompleteInvoice(3)`.
- **Decision points:** captured-invoice rejected; partial-payment order; delivered; multiple budget items; sufficient funds; within order amount; close order.
- **Approval / rejection / refer-back:**
  - Refer-back only at capture (back to initiator).
  - Decline at the end-user approval goes to a reviewer who can confirm (terminate) or bounce back to the end-user.
  - All other declines terminate with status 4 via `CompleteInvoiceActivity`.
- **Escalation, timeouts, delegation, exception handling:** every task has `DueDate = WfSettings.DueDate()` (SLA business-day deadline). No escalation.
- **Parallel / multi-instance work:** sequential EAF approver loop (index-based).
- **Status / sub-status updates:** Status 2 after submit. The terminal status is set by the custom `CompleteInvoiceActivity Status=[3|4]`.
- **Completion conditions:** Completed (3). Declined (4) from 6 distinct exits.
- **Client-variant differences:** none.
- **Reusable patterns observed:** [n-level-chain] (dynamic EAF list), [decline-review-confirm], [conditional-skip-step], [funds-check-remediation-step], [over-budget-memo-gate], [sla-due-date], [system-integration-step] (BAS).
- **Evidence quality:** Confirmed. Role-to-step mapping for the 7 role assignees is Inferred from ActionText order.

### Order Uploading Process

- **Files:**
  - Canonical: `boxfusion.GovFlow.Payments/Workflow/OrderUploadingProcess.xaml`
  - Variants: `OrderUploadingProcessDOH.xaml`, `OrderUploadingProcessDOPW.xaml`, `OrderUploadingProcessMpg.xaml` (same folder)
- **Domain entity / item type:** `OrderUploading` (a purchase order captured from an external system so that payments can match against it).
- **Initiation:** DataDrivenHumanActivity "Capture Order Details" (draft), then Status 2.
- **Actors / roles:** order capturer, Compliance verifier 1, Compliance verifier 2 (data-driven).
- **Ordered main path (canonical):**
  1. Capture Order Details.
  2. Status 2.
  3. `numVerifiers = GetNumComplianceChecks(id)` (configurable 0, 1 or 2).
  4. If ≥1: Verify Compliance 1. ReferredBack returns to Capture.
  5. If =2: Verify Compliance 2. ReferredBack returns to Verify 1.
  6. SubStatus Completed, then Status 3.
  7. `StampOrderAndEmailActivity` (stamps the PDF and emails the supplier).
  8. `IntergrateOrderActivity` (push to finance system).
- **Decision points:** `numVerifiers >= 1`, `numVerifiers = 2`.
- **Approval / rejection / refer-back:** refer-back to the previous step only. There is no decline path.
- **Escalation, timeouts, delegation, exception handling:** none.
- **Parallel / multi-instance work:** none (the configurable count is implemented as two hard-coded optional steps).
- **Status / sub-status updates:** 2, then Completed / 3.
- **Completion conditions:** single happy end (3).
- **Client-variant differences:**
  - DOH prepends Submit request memo → Accept the request memo → Assign Order practitioner, each referring back one step.
  - DOPW is a single "Upload Supporting Documents" step, then `IntergrateOrderAndEmailActivity`.
  - Mpg:
    - `Implementation Agent?` True goes straight to "PWRT Assign Engineer", then integrate.
    - Otherwise: Upload Requisition → Upload PA → Capture → Verify 1 → Verify 2.
    - `Internal Project?` then routes to Assign Project Manager or straight to integrate.
- **Reusable patterns observed:** [configurable-verifier-count], [refer-back-to-previous-step], [system-integration-step], [document-stamp-and-email], [type-based-entry-routing].
- **Evidence quality:** Confirmed.

### BAS Payment Process (eBASPayments)

- **Files:**
  - Canonical: `boxfusion.GovFlow.eBASPayments/Services/Workflow/BASPaymentProcess.xaml`
  - Variants: `BASPaymentProcessV1.xaml`, `BASPaymentProcessSundry.xaml` (same folder)
- **Domain entity / item type:** `BASPayment` (claim or invoice paid via the national BAS system), with an ordered `Authorisers` collection.
- **Initiation:** HumanActivity "Compile Payment" ("Submit claim or invoice"), assigned to `SingleEmployee(currentUserId)`, bookmark `Draft`. Then Status 2.
- **Actors / roles:**
  - Verifier: `BASPayWorkflowHelper.GetVerifier(paymentId)`.
  - Signatories: per-item list. Each is assigned by WorkflowRole if set, else by Post (Role), else by Employee (a fallback assignee chain in one expression).
  - Finance receiver, BAS authoriser and Internal Control verifier are chosen at runtime by `AutoSelectAssigneeActivity(WorkflowRoleName, BasedOnDelegationLevel)`. For the BAS authoriser `BasedOnDelegationLevel=True`: `WorkflowRoleWithDelegationLevelAssigneeResolver` picks role appointees whose `DelegationLevelTo >= payment total`, preferring the lowest qualifying level.
- **Ordered main path:**
  1. Compile Payment (initiator).
  2. Status 2.
  3. Check and Verify (verifier; due date `GetCheckAndVerify`). ReferredBack goes to 1. Approved continues.
  4. Signatory loop:
     - Set `currentSignatory = GetFirstSignatory`.
     - While `currentSignatory IsNot Nothing`: HumanActivity "Authorise" (`ActionText` and bookmark from the signatory; due date per signatory). ReferredBack goes to 1. Approved sets `GetNextSignatory`.
  5. AutoSelect finance receiver, then Accept Invoice. ReferredBack goes to 1.
  6. Capture into BAS (same person). ReferredBack goes to 1.
  7. AutoSelect BAS authoriser (by delegation level), then Authorise on BAS. ReferredBack goes to 1.
  8. `AwaitDisbursementReportReconciliationActivity`. Rejected goes back to 6.
  9. AutoSelect IC verifier, then Verify.
  10. Status 3.
- **Decision points:** "Authoriser exists?" (end of signatory list); disbursement rejected.
- **Approval / rejection / refer-back:** every refer-back returns **to the initiator** (Compile Payment), not to the previous step. There is no decline end state.
- **Escalation, timeouts, delegation, exception handling:** per-step `DueDate` getters (SLA). Delegation-of-authority amount routing happens at assignee level.
- **Parallel / multi-instance work:** sequential signatory chain driven by a per-item ordered list (a linked-list "next" lookup rather than an index).
- **Status / sub-status updates:** 2, then 3.
- **Completion conditions:** single end (3).
- **Client-variant differences:** V1 and Sundry are simplified linear chains of 5 DataDrivenHumanActivityV3 steps: Acquisition Compile → Expenditure Verify → DD Expenditure/SCM Approve → Payments Clerk Capture to BAS → Authoriser Authorise on BAS. A final switch only handles `Approved`, then 3. Many V1 assignees are hard-coded to `currentUserId`, which looks like test or unfinished wiring. In Sundry the final switch reads `captureIntoBASResponse`, which is never assigned (every step writes `response`). See "Files I could not fully interpret".
- **Reusable patterns observed:** [n-level-chain] (per-item signatory list), [refer-back-to-initiator], [auto-select-assignee-by-delegation-level], [amount-threshold-routing] (assignee level), [await-external-event], [system-integration-step] (BAS), [sla-due-date].
- **Evidence quality:** Confirmed (XAML plus `BASPayWorkflowHelper.cs` and `WorkflowRoleWithDelegationLevelAssigneeResolver.cs`).

### Quotation / RFQ Process (Quotation Management)

- **Files:**
  - Canonical: `boxfusion.GovFlow.QuotationManagement/Workflow/QuotationProcess.xaml`
  - Variants (same folder): `QuotationProcessSap.xaml`, `QuotationProcessDHET.xaml`, `QuotationProcessMidvaal.xaml`, `QuotationProcessECDC.xaml`
- **Domain entity / item type:** `RequestForQuotation` (requisition, RFQ to suppliers, award, purchase order). Arg `entityId`.
- **Initiation:** DataDrivenHumanActivity "Submit Request" (end-user), then Status 2, then SubStatus `Requested`.
- **Actors / roles:**
  - End-user / Chief User Clerk; LOGIS Capturer and LOGIS Supervisor; Procurement Official; Quotation Supervisor; Demand Management; Acquisition; ICU Pre-Audit Clerk; SCM signatory.
  - EAF approvers: `RfqProcess.GetAllApproversModel` gives a list of `{StepAssignee, ActionText, ActionType}`.
  - Assignee classes include CostCentreManager, CostCentreOfficer, Functionary, InitiatorSupervisor and RQApprover.
- **Ordered main path (canonical):**
  1. Submit Request.
  2. Status 2 / Requested.
  3. `Standalone process?`. If False (integrated with LOGIS requisition): Capture RQCP into LOGIS → RQ Approve → Verify RQAT on LOGIS, each with ReferredBack to the previous step. Then `NeedSelectBudgetItem`: either the end-user selects a budget item or `AutoSelectBudgetItemActivity` does.
  4. Select suppliers and send RFQ (Procurement Official). A switch on `GetMethodOfProcurement`: SETA / Internal / Transversal contract go to "Link Requisition to Contract" and skip sourcing. EmergencyProcurement goes to "Link Requisition to Submission".
  5. EmailRfqActivity → SubStatus Advertised → SendRFQActivity.
  6. Collect and capture responses. ReferredBack goes to 4.
  7. If `NeedStartDeviationProcess` (insufficient responses and the deviation is not yet done): Complete Deviation & Upload memo.
  8. Select recommended supplier (ReferredBack to 6; Declined → cancel).
  9. QA capturing & compliance (Quotation Supervisor).
  10. Confirm recommended supplier (ReferredBack to 9; Declined → cancel).
  11. End-user Approve recommendation, including additional budget (ReferredBack to 10; Declined → cancel).
  12. Cost allocation: `ImpactsMultipleBudgetItems` decides between "Allocate quote to budget items" and AutoAllocateCost.
  13. If `RequireEAFSteps` (config: Enabled / Disabled / FinalPriceOverEstimates): CreateEAFSteps → Sign Expenditure Approval → Verify availability of budget → EAF loop `approverIndex < eafApprovers.Count` (Approved goes to next; Declined → cancel). Then ConfirmReservedBudget.
  14. Generate & upload Procurement Advice → Sign PA (ReferredBack / Approved / **SkippedDisabled**) → QA PA (same three responses).
  15. If standalone: Verify RQAT on LOGIS.
  16. ICU Verify compliance.
  17. Generate & upload LOGIS order (ReferredBack to 16).
  18. SCM Sign Order (ReferredBack / Approved / SkippedDisabled).
  19. SendOrderActivity → Status 3 → SubStatus Awarded → SendRfqStatusActivity.
- **Decision points:**
  - standalone vs. integrated
  - method of procurement
  - deviation needed
  - multiple budget items
  - EAF required
  - variant thresholds: ECDC `GetQuoteAmountRange` (≤30k / 30k–500k / >500k, with a 500k–1m band in code) and `IsLessThan30k`; SAP `FinalPriceOverEstimate`
- **Approval / rejection / refer-back:**
  - ReferredBack goes to the previous step throughout.
  - Any Declined goes to a single cancel sub-path: `DeclineReservedBudgetActivity` → Status 6 → SubStatus Cancelled → SendRfqStatus.
  - `SkippedDisabled` is treated as Approved, so a step disabled in configuration is passed through.
  - `NewRfqVersionResubmitter.cs` / `RfqResubmitter.cs` exist. DHET/Midvaal use `CreateNewVersionActivity` (a re-issue creates a new RFQ version).
- **Escalation, timeouts, delegation, exception handling:** none in XAML.
- **Parallel / multi-instance work:** sequential EAF approver loop.
- **Status / sub-status updates:** Requested → Advertised → Awarded (3) or Cancelled (6). DHET/Midvaal add `NewVersionCreated`.
- **Completion conditions:** Awarded (3); Cancelled (6). DHET/Midvaal add "delivery confirmed" (3) and "new version created" (3).
- **Client-variant differences:**
  - **SAP:** front-loaded approvals: End-User manager Approve Request (Declined → cancel) → Financial Manager Confirm budget → SCM Authorise → Demand Manager Verify specs & select method (`Cancelled` response → cancel). Then the canonical sourcing steps. EAF only if `FinalPriceOverEstimate`. ReserveBudget → Sign RLS01 → Create & release shopping cart → Generate SAP order.
  - **DHET (Midvaal is nearly identical):**
    - QA and recommend → QA and approve requisition → Verify Budget → Select official to select suppliers.
    - `UseSupplierRotation` decides between system "Select Suppliers And Source Quote" and Demand Management QA → Acquisition Supervisor selects an official → Source Quote.
    - Verify Expenditure Thresholds. Deviation then **Approve Deviation**. QA/approve capturing.
    - Signing chain: Sign / Confirm supplier → Supervisor approve → End-user support → Internal Control check (any Declined → cancel).
    - `IsBudgetAvailable` False: "Submit the requisition" after funds shifting.
    - ReserveBudget → System Controller → LOGIS capture → Authorize Requisition → Upload order → SendOrder / Notification → Awarded.
    - **Post-award delivery tracking:** Confirm Delivery. If not delivered and not postponed: Cancel Order on LOGIS → "Confirm if goods still required". Required runs CreateNewVersion (SubStatus NewVersionCreated); not required runs cancel. If postponed, it loops back to Confirm Delivery.
    - Midvaal adds `GenerateRequisitionActivity` → Verify / Authorize Requisition on the rotation path, End-User Approve Requisition & Recommended Supplier, and GenerateOrder → Confirm Order Details → Authorize Order → EmailOrder.
  - **ECDC:** step names follow the regulated SCM steps ("Step 1: Need Identification…").
    - Method switch adds `ComplexProject` (Evaluate the Specifications).
    - Collect responses can return `ApprovedWithModifications`, which runs SCM Supervisor "Extend the Quote Validity Period".
    - `IsHighestScoringSuppliers` runs RecommendSupplier → Procurement Administrator approve. `NeedFunctionalityRequirements` runs Calculate functional scoring.
    - **Amount-tiered approval:** ≤30k: Delegated Official approves. 30k–500k: Executive Manager approves. >500k: Quotation Evaluation Committee recommends, then the Bid Adjudication Committee approves. Then Contract Manager compile & sign award letters → generate PO.
- **Reusable patterns observed:** [refer-back-to-previous-step], [decline-to-cancel-with-compensation] (release reserved budget), [amount-threshold-routing], [n-level-chain] (EAF), [conditional-skip-step] (config-disabled steps / SkippedDisabled), [method-of-procurement-switch], [deviation-subprocess-when-insufficient-responses], [budget-reserve-confirm-release], [system-integration-step] (LOGIS/SAP/email RFQ), [post-award-delivery-tracking], [new-version-on-reissue], [committee-approval-step].
- **Evidence quality:** Confirmed for the graph. Threshold values are Confirmed from `RfqProcess.cs`. "SkippedDisabled = step disabled in config" is Inferred from the name.

### Requisition Process

- **Files:**
  - Canonical: `boxfusion.GovFlow.QuotationManagement/Workflow/RequisitionProcess.xaml`
  - Variant: `RequisitionProcessDEDEA.xaml`
- **Domain entity / item type:** Requisition (`entityId`).
- **Initiation:** Status 1 (Draft), then "Initiate requisition" (data-driven), then Status 2.
- **Actors / roles:** initiator; Functionary (confirms); requisition approver; LOGIS capturer; LOGIS verifier.
- **Ordered main path:**
  1. Initiate.
  2. Functionary Confirm (ReferredBack to 1).
  3. Generate requisition no.
  4. Approve Requisition (Approved / Declined → Status 4).
  5. Capture RQCP into LOGIS (ReferredBack to 4).
  6. Verify RQAT on LOGIS (ReferredBack to 5).
  7. Status 3.
- **Decision points:** response switches only.
- **Approval / rejection / refer-back:** refer-back to the previous step. Decline terminates (4).
- **Escalation, timeouts, delegation, exception handling:** none.
- **Parallel / multi-instance work:** none.
- **Status / sub-status updates:** 1 → 2 → 3 or 4. DEDEA adds sub-statuses Draft → Submitted → Approved → Captured → Completed, or Declined.
- **Completion conditions:** Approved (3); Declined (4).
- **Client-variant differences:** DEDEA inserts "Recommend Requisition" (Declined → 4) before Approve, and moves "Generate requisition no" after LOGIS capture.
- **Reusable patterns observed:** [approve-reject], [refer-back-to-previous-step], [recommend-then-approve], [status-update-step], [system-integration-step].
- **Evidence quality:** Confirmed.

### Expenditure Approval (EAF) Process

- **Files:** `boxfusion.GovFlow.ExpenditureApproval/Workflow/ExpenditureApprovalProcess.xaml`
- **Domain entity / item type:** `ExpenditureRequest` (Expenditure Approval Form).
- **Initiation:** HumanActivityV3 "Capture Expenditure Approval" (bookmark `Draft`, assigned to `SingleEmployee(currentUserId)`), then Status Submitted.
- **Actors / roles:**
  - Budget verifier (data-driven "Verification of Budget").
  - A dynamic approver list from `ExpenditureApprovalWorkflowHelper.GetAllApproversModel(entityId)`. It maps the budget hierarchy `BudgetApproverKind` (SubSubProgrammeManager, SubProgrammeManager, ProgrammeManager, ChiefFinancialOfficer, AccountingOfficer) to ActionTypes, with `StepAssignee` taken from high-level assignees.
- **Ordered main path:**
  1. Draft (initiator).
  2. Status Submitted.
  3. Verify budget. ReferredBack goes to Draft.
  4. `approvers = GetAllApproversModel`; `index = 0`.
  5. While `index < approvers.Count And response <> ReferredBack`: HumanActivityV3 for `approvers(index)` (ActionText, ActionType and Bookmark from the list); `index += 1`. Declined → Status Declined (end). ReferredBack → Draft.
  6. After the loop, switch: Approved → Status Approved (SetCompletedDate); Declined → Declined; ReferredBack → Draft.
- **Decision points:** loop guard `index < approvers.Count And response.Result <> ReferredBack`.
- **Approval / rejection / refer-back:** any approver can refer back to the **initiator** (the whole chain restarts from Draft and is recomputed). Any decline terminates.
- **Escalation, timeouts, delegation, exception handling:** none in XAML. `ExpenditureRequestResubmitter.cs` exists (resubmission result mapping).
- **Parallel / multi-instance work:** sequential multi-instance over a computed hierarchy.
- **Status / sub-status updates:** `UpdateItemStatusV3` Submitted / Approved / Declined (`SetCompletedDate=True` on terminals).
- **Completion conditions:** Approved; Declined.
- **Client-variant differences:** none.
- **Reusable patterns observed:** [n-level-chain] (hierarchy-derived, data-driven), [refer-back-to-initiator], [approve-reject], [status-update-step].
- **Evidence quality:** Confirmed (XAML plus helper).

### Supplier Registration Process

- **Files:** `boxfusion.GovFlow.SupplierManagement/Workflow/SupplierRegistrationProcess.xaml`
- **Domain entity / item type:** Supplier registration application.
- **Initiation:** Status 1, then HumanActivity "Register Supplier" (`SingleEmployee(currentUserId)`), then Status 2.
- **Actors / roles:** inline `GovflowAssignee.SingleWorkflowRole("Supplier Management", "Registration Clerk" | "Registration Officer")`.
- **Ordered main path:**
  1. Register (initiator).
  2. Clerk "Scan application". `Is Application Complete?` (`scanStepResponse.IsScanComplete`). If False, it jumps straight to Officer QA (step 5).
  3. Clerk "Check against NT Restricted Suppliers List". `Is not in list?` If listed: Officer "Validate Restricted Supplier Status". Confirmed restricted → Status 4. Not confirmed → continue.
  4. Clerk "Capture application information".
  5. Officer "Quality Assure capturing and outcome". `Supplier is compliant?` False → Status 4.
  6. Clerk "Verify banking details on Safety Net", then "Capture Safety Net response". `Is banking details valid?` True → Status 3.
  7. If invalid: Clerk "Upload updated forms and capture". `Is banking details provided?` True → back to 6. False → Status 4.
- **Decision points:** all are boolean flags on typed step responses (`IsScanComplete`, `IsNotInList`, `IsRestictedStatusConfirmed`, `IsSupplierCompliant`, `IsBankingDetailsValid`, `IsBankingDetailsProvided`).
- **Approval / rejection / refer-back:** no ReferredBack responses. Rejection comes from QA, the restricted-list check or missing banking details. The banking-details loop is a remediation loop.
- **Escalation, timeouts, delegation, exception handling:** none.
- **Parallel / multi-instance work:** none.
- **Status / sub-status updates:** 1 → 2 → 3 / 4.
- **Completion conditions:** Registered (3); Rejected (4, three exits).
- **Client-variant differences:** none.
- **Reusable patterns observed:** [maker-checker] (Clerk / Officer), [compliance-screening-gate] (blacklist check), [exception-validation-step], [remediation-loop], [system-integration-step] (Safety Net bank verification, done manually), [flag-based-decision].
- **Evidence quality:** Confirmed. The "incomplete scan skips to QA" route is in the XAML as-is (it may be intentional so that QA rejects).

### Tender Process (eBid Management)

- **Files:** `boxfusion.GovFlow.eBidManagement/Workflow/TenderProcess.xaml`
- **Domain entity / item type:** Tender (`tenderId`).
- **Initiation:** "1. Capture tender details" (data-driven), then Status 2.
- **Actors / roles:** all data-driven (`ConfigurationUid`). Roles are not visible in XAML.
- **Ordered main path:**
  1. Capture tender details.
  2. Review and Approve (ReferredBack to 1).
  3. Publish Tender (ReferredBack to 2), then `PublishTenderActivity` (system).
  4. Consolidate Responses (ReferredBack to 3).
  5. Appoint winning supplier.
  6. Approve Recommendations. The following switch reads `appointSupplierResponse` (step 5's result), not `approveRecommendationResponse`. ReferredBack goes to Publish.
  7. Upload appointment letter (ReferredBack to 5).
  8. Capture Order information.
  9. Status 3.
- **Decision points:** response switches only.
- **Approval / rejection / refer-back:** refer-back to the previous step (step 6 jumps further back, to Publish). No decline / cancel path.
- **Escalation, timeouts, delegation, exception handling:** none.
- **Parallel / multi-instance work:** none.
- **Status / sub-status updates:** 2 → 3.
- **Completion conditions:** single end.
- **Client-variant differences:** none.
- **Reusable patterns observed:** [refer-back-to-previous-step], [publish-collect-evaluate-award], [system-integration-step] (publish).
- **Evidence quality:** Confirmed. The step-6 switch variable mismatch is a probable legacy bug.

### Demand Management Plan (DMP) Process

- **Files:** `boxfusion.GovFlow.eDemandManagemet/Workflow/DemandPlanProcess.xaml`
- **Domain entity / item type:** Demand Plan (`demandPlanId`).
- **Initiation:** Status 2 immediately (no draft human step in the flow), then the progress indicator.
- **Actors / roles:**
  - Capture: `DemandPlanWorkflowHelper.BusinessUnitCoordinator(id)`.
  - Review & Support: `DemandPlanWorkflowHelper.ReviewAndSupport(id)`.
  - Budget reviewer and consolidator: data-driven.
- **Ordered main path:**
  1. Capture the DMP (BU coordinator).
  2. Review and Support DMP (ReferredBack to 1).
  3. Review Budget / confirm budget items (ReferredBack to 2).
  4. Consolidate and Present to BAC (ReferredBack to 3).
  5. Status 3.
- **Decision points:** response switches only.
- **Approval / rejection / refer-back:** a pure refer-back chain. No decline.
- **Escalation, timeouts, delegation, exception handling:** none.
- **Parallel / multi-instance work:** none. An orphaned (unwired) EAF-approver DataDrivenHumanActivityV3 node exists, a leftover copied from the Quotation process.
- **Status / sub-status updates:** 2 → 3.
- **Completion conditions:** single end.
- **Client-variant differences:** none.
- **Reusable patterns observed:** [refer-back-to-previous-step], [linear-review-chain], [committee-presentation-step].
- **Evidence quality:** Confirmed.

---

## Cross-family patterns (Group B)

1. **Refer-back to previous step** (`[refer-back-to-previous-step]`)
   - **Intent:** let a reviewer return work one step for correction without killing the instance.
   - **Structure:** human task, then a switch or decision on `Result = ReferredBack`, then a transition to the preceding human task. Anything else continues.
   - **Where seen:** every family except Supplier Registration.
   - **Naming:** decision label `SendBack?`, the `RefListHumanResponseType.ReferredBack` enum, response variables `StepNResponse` / `<action>Response`.

2. **Refer-back to initiator** (`[refer-back-to-initiator]`)
   - **Intent:** any approver can send the item back to the draft owner. The chain restarts on resubmission.
   - **Structure:** every ReferredBack goes to the Draft or Compile step, which is assigned to `currentUserId`.
   - **Where seen:** BAS Payment (all steps), Expenditure Approval (all approvers), Invoice (capture step).

3. **Dynamic n-level approval chain** (`[n-level-chain]`)
   - **Intent:** sequential approvers computed at runtime from a hierarchy, DOA or signatory list.
   - **Structure:** `Assign list = Helper.GetAllApproversModel(id)`; `index = 0`; decision `index < list.Count`; a human task whose ActionText, ActionType, Bookmark and Assignee come from `list(index)`; `index += 1`; loop. Declined exits. BAS uses a `GetFirst` / `GetNext` linked lookup instead of an index.
   - **Where seen:** Expenditure Approval, Invoice (EAF), Quotation canonical / SAP (EAF), BAS (signatories), KZNOTP payment (Responsibility Managers).
   - **Naming:** `approvers` / `eafApprovers` / `EAFApprovers` / `supervisors`, `index` / `approverIndex` / `EAFIndex`, models `ApprovalTask` / `EAFApprovalTask` / `SignatoryDto`, a `Create*StepsActivity` to pre-create the progress bar entries.

4. **Fixed linear sign-off chain** (`[linear-sign-off-chain]`)
   - **Intent:** a statutory sequence of signatures, for example Supervisor → SCM Manager → CFO → MM, or ICU → Processing → Remittance.
   - **Structure:** consecutive data-driven tasks without branching, often with no refer-back.
   - **Where seen:** Payment Collins / ECSRAC / NWDOH / MPG, BAS V1 / Sundry, DHET quotation signing.

5. **Amount-threshold routing** (`[amount-threshold-routing]`)
   - **Intent:** add or choose approvers by monetary value.
   - **Structure, two forms:**
     - (a) A flow decision on a helper that inserts an extra step: `GreaterThenR1m` → bank / SafetyNet release or Confirm Payment; `CheckOrderAmount` (>R5m) → CFO recommend; `FinalPriceOverEstimate` → EAF; `IsBudgetAvailable` / `SufficientFunds` / `InvoiceWithinOrderAmount` → remediation steps.
     - (b) A multi-way switch on an amount band: ECDC `GetQuoteAmountRange` gives ≤30k Delegated Official, 30k–500k Executive Manager, >500k Evaluation Committee and Bid Adjudication Committee.
     - (c) At assignee level: `AutoSelectAssigneeActivity(BasedOnDelegationLevel=True)` or `PaymentApproverAsPerDOAAssignee` picks the appointee whose `DelegationLevelTo >= amount`.
   - **Where seen:** Payment (most variants), Invoice, Quotation (SAP, ECDC, DHET), BAS.

6. **Multi-outcome hub with query side-loops** (`[multi-outcome-router]`, `[query-side-loop-return-to-hub]`)
   - **Intent:** a central verification step decides which side-task fixes the problem, then work returns to the hub.
   - **Structure:** the hub task returns a typed outcome enum. A switch runs the side task (End-User query, Supplier query, Create/Change Order + authorise, Create Supplier, Order Recapture + authorise, Escalate to SCM, Payment query), then a transition back to the hub task.
   - **Where seen:** all Payment variants (Match & Verify, LOGIS capture, pre-authorise and authorise all act as hubs), DSD Assign End-User.
   - **Naming:** `OrderMatchingOutcome.SendFor*` / `SendBack*` / `SendToSCM`; `CaptureInvoiceOutcome.ProccedPayment` (sic); `GetSubResultActivity` to read a sub-outcome.

7. **Two-stage rejection review** (`[two-stage-rejection-review]`, `[decline-review-confirm]`)
   - **Intent:** an end-user rejection is not final until a second party confirms it. The reviewer can send it back, support it or override it.
   - **Structure:** Delivery = Unacceptable → "SCM Review rejection" → `RejectionStatus` ∈ {SendBackToEndUser, SupportRejection, OverridePaymentRejection}. SupportRejection runs RejectInvoices → SubStatus Rejected → Status 4. ImplAgentMPG and KZNOTP add a supervisor "Approve invoice rejection" layer. Invoice uses "Review Declined invoice".
   - **Where seen:** all Payment variants, Invoice.

8. **Re-route to correct assignee** (`[reroute-wrong-assignee]`)
   - **Intent:** the assignee says "not me".
   - **Structure:** outcome `WrongPersonToConfirmDelivery` → SCM "Re-route to correct end-user" → the same task again.
   - **Where seen:** all Payment variants.

9. **Parallel consult with join-on-main-task** (`[parallel-consult-join]`, `[cancel-sibling-tasks]`)
   - **Intent:** keep the main task open while consulting another party. The main task finishing ends the consult.
   - **Structure:** a `Parallel` with `CompletionCondition=[flag]`. Branch A is the optional consult, guarded by a request flag. Branch B is the main task, which sets the flag; `CancelActiveTasksActivity` then closes the open tasks of the other branch. Refer-back on the main task sets the request flag and re-enters the Parallel. `SetInProgressCommentActivity` greys out the waiting task.
   - **Where seen:** `PaymentProcess.xaml` only.

10. **Conditional skip / configurable step** (`[conditional-skip-step]`)
    - **Intent:** steps enabled per tenant or per item.
    - **Structure:** (a) a FlowDecision on a helper reading configuration (`UseScanAndUploadStep`, `ConfirmationOfDeliveryDisabled`, `NeedToConfirmDeliveryBySupervisor`, `RequireEAFSteps`, `UseSupplierRotation`, `numVerifiers`); (b) the response value `SkippedDisabled` treated like Approved.
    - **Where seen:** Payment, Quotation, Order Uploading.

11. **Status update steps and sub-status milestones** (`[status-update-step]`, `[sub-status-milestones]`)
    - **Intent:** keep the item's lifecycle status (Draft / Submitted / Approved / Declined / Cancelled) and a domain sub-status in step with the workflow.
    - **Structure:** `UpdateItemStatus 2` right after the draft step. `UpdateItemSubStatus <Milestone>` after key steps. A terminal `UpdateItemStatus 3|4|6` (sometimes `SetCompletedDate=True`) as the last node of every end path.
    - **Naming:** DisplayName `status: <Label>` or `Change subStatus to '<X>'` / `SubStatus = <X>`.
    - **Where seen:** all families.

12. **System integration / automated steps** (`[system-integration-step]`)
    - **Intent:** push to or pull from external finance systems, or generate documents.
    - **Structure:** custom code activities inline in the flow:
      - `IntergrateOrderActivity`, `IntergratePaymentActivity`
      - `EmailRfqActivity` / `SendRFQActivity` / `SendOrderActivity` / `EmailOrderActivity`
      - `StampInvoiceActivity` / `StampPaidActivity` / `StampOrderAndEmailActivity`
      - `GenerateProofOfPayment` → `Stamp` → `Send`
      - `MassTransitPaymentActivity` (message bus)
      - `PublishTenderActivity`
      - `ReserveBudget` / `ConfirmReservedBudget` / `DeclineReservedBudget`
    - Many "integrations" are still *human* capture steps in external systems (LOGIS, WALKER, BAS, MuniSoft, SafetyNet, SAP), named "Capture … on <system>" and "Verify/Authorise … on <system>".
    - **Where seen:** Payment, Order Uploading, Quotation, Tender, BAS.

13. **Await external event** (`[await-external-event]`)
    - **Intent:** pause until an external report or sync arrives.
    - **Structure:** `ReconcileDisbursementsAndNotifySuppliersActivity`, `AwaitDisbursementReportReconciliationActivity` or `AwaitingInvoicePaymentStatusActivity` returns a response. `IsRejected` or `DeclinedButProceed` loops back to capture or review.
    - **Where seen:** Payment (all), BAS.

14. **Entry-channel switch and resume-parked-instance** (`[entry-channel-switch]`, `[resume-parked-instance]`)
    - **Intent:** the same item type arrives via a portal, an internal user or another system. Responses to queries arrive as new submissions.
    - **Structure:** a first decision `From Supplier Portal?` / `From Bursary Management System?` selects a different draft step and assignee resolver. `GetSubmittedAs` = ResponseToQuery runs `ResumeQueriedPaymentsProcessesActivity`, which wakes the original instance; the new one completes. `ManageSupplierPortalRelatedQueryActivity` handles portal queries without a human task.
    - **Where seen:** Payment variants.

15. **Decline-to-cancel with compensation** (`[decline-to-cancel-with-compensation]`)
    - **Intent:** undo side effects on cancellation.
    - **Structure:** every Declined / Cancelled response converges on one cancel tail: `DeclineReservedBudgetActivity` → Status 6 → SubStatus Cancelled → notify (`SendRfqStatusActivity`).
    - **Where seen:** Quotation (all variants).

16. **Sub-process by type** (`[subprocess-by-type]`, `[type-based-entry-routing]`)
    - **Intent:** different front halves per service or procurement type, with a shared tail.
    - **Structure:** a FlowSwitch on a type helper (`GetServiceType`, `GetMethodOfProcurement`, `IsImplementationAgent`) leads either to embedded `Flowchart` sub-diagrams (ImplAgentMPG: Internal Project / Implementing Agent / Goods and Services) or to alternative step sequences, all converging on a common node.
    - **Where seen:** Payment ImplAgentMPG, Order Uploading Mpg, Quotation (method of procurement).

17. **Maker-checker** (`[maker-checker]`)
    - **Intent:** capture by one role, QA or authorisation by a more senior role.
    - **Structure:** "Capture X" followed by "QA / Verify / Authorise X", the checker's refer-back returning to the maker.
    - **Naming:** Clerk/Officer, Capturer/Authoriser, Capturer/Verifier, Order Recapture / Authorize Recaptured Order.
    - **Where seen:** essentially every family.

18. **Progress-bar forecasting** (`[progress-forecast]`)
    - **Intent:** show users the expected remaining steps.
    - **Structure:** `AddItemsToProgressIndicator` with conditional item lists (`If(outcome = X, item, Nothing)`) placed before each branch region.
    - **Where seen:** all except Expenditure Approval, Tender and Supplier Registration (which uses it once).
    - **Implication for BPMN:** this is a UX concern that needs an equivalent (forecasting from the model), not a BPMN element.

**Naming conventions observed across families**
- ActionText is imperative and role-free ("Authorise Payment").
- The designer annotation adds a step number and role ("10. Authoriser Authorise payment").
- Bookmarks are PascalCase action names (`MatchAndVerify`, `CaptureInvoiceToWalker`). Dynamic chains use `<prefix><index>`.
- Action types are an enum per module (`PaymentActionType`, `RfqActionType`, `BASPayActionType`, `ExpenditureApprovalActionType`).
- Typed response classes are named `<Step>Response` and carry an outcome enum (`<Step>Outcome` / `<X>Status`).
- Helper predicates are named `Need*`, `Is*`, `Use*`, `Require*`, `Get*`.

## Files I could not fully interpret
- `BASPaymentProcessSundry.xaml`: the final switch reads `captureIntoBASResponse`, but every step writes `Result=[response]`, so that variable is never assigned. `BASPaymentProcessV1.xaml` correctly reads `response`. In both files assignees are mostly `currentUserId`, so they look like unfinished or test variants.
- `TenderProcess.xaml`: the step-6 switch reads the wrong response variable.
- `DemandPlanProcess.xaml`, `OrderUploadingProcess.xaml`, `PaymentProcessDSD.xaml` and `PaymentProcessKZNOTP.xaml` contain orphaned (unreachable) nodes.
- For data-driven steps the actual assignee and form come from DB `HumanActivityConfiguration` rows (ConfigurationUid), which were not inspected. Role names come from designer annotations.
