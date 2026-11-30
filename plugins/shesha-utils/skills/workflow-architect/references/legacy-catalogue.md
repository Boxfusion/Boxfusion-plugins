# Legacy WWF catalogue (PD-SmartGov)

> **Cards are XAML-level summaries.** Assignee rules, routing flags and refer-back targets are often computed in C# (controllers' response builders, `*AssigneesHelper`, event handlers), and a card can be wrong about them (eReports Report Process: ward, stakeholder-receiver and DCM/MMC assignees). Always confirm against the code with legacy-analysis.md §2 before relying on a card.


- **Repository:** `PD-SmartGov`, paths relative to `app/` (Alert: `Shesha/app/...`).
- **Scope:** 91 workflow `.xaml` files in 38 families. Variants are client clones of a base process.
- **Not workflows:** 26 other `.xaml` files (WinRT UI, `*Designer.xaml`, `VB/Activity1.xaml`).

Each family has a pattern card in the file named in its "Cards" column. To find a card, grep the heading, e.g. `grep -n "^### Leave Approval" references/legacy-cards-c-hr-leave-travel.md`. The tags refer to [legacy-patterns.md](legacy-patterns.md).

| Family | Canonical file (variants) | Cards | Patterns |
|---|---|---|---|
| Submission Approval | `boxfusion.GovFlow.eSubmissions/Services/WWF/SubmissionApprovalProcess.xaml` | a | P1 P2 P4 P7 P9 P11 P15 |
| Submission Archiving | `boxfusion.GovFlow.eSubmissions/Services/WWF/SubmissionArchivingProcess.xaml` | a | single task |
| Resolution Tracking | `boxfusion.GovFlow.eResolutions/Services/WWF/ResolutionProcess.xaml` | a | P9 P11 |
| Task Tracking super-process | `eResolutions/Services/WWF/TaskSuperProcess.xaml` (DhetPQ, DhetAS, TTPQ, DOLDG) | a | P2 P3 P7 P8 P10 |
| Report | `boxfusion.GovFlow.eReports/Services/WWF/ReportProcess.xaml` | a | P2 P3 P9 P11 |
| Meeting Version | `boxfusion.GovFlow.SmartCommitees/Workflow/MeetingVersionProcess.xaml` | a | sequence |
| User Profile Update / Verification | `boxfusion.GovFlow/Services/Workflow/UserProfile*/…Process.xaml` | a | P1 |
| Alert | `Shesha/app/Shesha.Services/Workflow/Alerts/AlertProcess.xaml` | a | single task |
| Letter (empty shell) | `boxfusion.GovFlow/Services/Workflow/LetterProcess.xaml` | a | none |
| Payment | `boxfusion.GovFlow.Payments/Workflow/PaymentProcess.xaml` (+11 client variants) | b | P1 P2 P4 P6 P9 P11 |
| Invoice | `boxfusion.GovFlow.Payments/Workflow/InvoiceProcess.xaml` | b | P1 P6 |
| Order Uploading | `boxfusion.GovFlow.Payments/Workflow/OrderUploadingProcess.xaml` (+3) | b | P12 |
| BAS Payment | `boxfusion.GovFlow.eBASPayments/Services/Workflow/BASPaymentProcess.xaml` (+V1, Sundry) | b | P1 P12 |
| Quotation / RFQ | `boxfusion.GovFlow.QuotationManagement/Workflow/QuotationProcess.xaml` (+4) | b | P1 P6 P13 |
| Requisition | `QuotationManagement/Workflow/RequisitionProcess.xaml` (+DEDEA) | b | P1 P6 |
| Expenditure Approval | `boxfusion.GovFlow.ExpenditureApproval/Workflow/ExpenditureApprovalProcess.xaml` | b | P1 P3 |
| Supplier Registration | `boxfusion.GovFlow.SupplierManagement/Workflow/SupplierRegistrationProcess.xaml` | b | P1 |
| Tender | `boxfusion.GovFlow.eBidManagement/Workflow/TenderProcess.xaml` | b | P1 (routing defect at step 6) |
| Demand Plan | `boxfusion.GovFlow.eDemandManagemet/Workflow/DemandPlanProcess.xaml` | b | P1 P3 |
| Leave Approval | `boxfusion.GovFlow.eLeaveRequests/Services/WWF/LeaveApprovalProcess.xaml` (+PERSAL, BeyondWater) | c | P1 P5 P7 P8 P12 |
| Leave Cancellation | `eLeaveRequests/Services/WWF/CancellationLeaveProcess.xaml` (+PERSAL) | c | P14 |
| Leave Reschedule | `eLeaveRequests/Services/WWF/RescheduleLeaveProcess.xaml` (+PERSAL) | c | P14 |
| Leave Routing Verification | `eLeaveRequests/Services/WWF/LeaveRoutingVerificationProcess.xaml` | c | P1 |
| PERSAL Interface Report Upload | `eLeaveRequests/Services/WWF/PersalInterfaceReportUpload.xaml` | c | P12 |
| Travel Booking | `boxfusion.GovFlow.eTravelBooking/Services/Workflow/TravelProcess.xaml` (+DOJ, ECDC, ECDEDEA) | c | P1 P10 (decline sets Approved: defect) |
| Travel Booking Cancellation | `eTravelBooking/Services/Workflow/CancelTravelProcess.xaml` (+DOJ, ECDC) | c | P14 |
| S&T Claim | `boxfusion.GovFlow.eSubsistenceTravelClaims/Workflow/SubsistenceTravelClaimProcess.xaml` (+5) | c | P1 P3 P5 |
| Travel Application | `boxfusion.GovFlow.eTravelApplication/Workflow/TravelApplicationProcess.xaml` | c | P1 P5 |
| Job Posting | `boxfusion.GovFlow.eRecruitment/Workflow/JobPostingProcess.xaml` | c | P1 |
| Declaration of Interest | `boxfusion.GovFlow.eDeclarationOfInterest/Workflow/DeclarationOfInterestProcess.xaml` | c | P1 |
| PMDS Assessment | `boxfusion.GovFlow.Pmds/Workflow/AssessmentProcess.xaml` (+Dhet, ECDSRAC) | d | P1 P3 P12 |
| PMDS Legacy Review | `Pmds/Workflow/QuarterlyReviewProcess.xaml`, `AnnualReviewProcess.xaml` | d | P1 |
| PMDS Contracting | `Pmds/Workflow/ContractingProcessV2.xaml` (+V1, Doj, Dhet) | d | P1 P6 |
| PMDS PDP | `Pmds/Workflow/PdpProcess.xaml` | d | P1 |
| Contract (baseline V1) | `boxfusion.GovFlow.eContractManagement/Services/Workflow/ContractProcess.xaml` (+KznCogta) | d | P1 P3 |
| Contract lifecycle router (V2) | `eContractManagement/Services/Workflow/ContractProcessV2.xaml` (+KznOtp, Nhfc) | d | P2 P7 |
| Milestone report / supplier performance | `eContractManagement/Services/Workflow/ContractReportProcess.xaml`, `SupplierPerformanceReviewProcess.xaml` | d | P1 P3 |
| Single-task wrappers | `ContractNotificationProcess.xaml`, `Pmds/Workflow/PmdsPersalInterfaceReportUpload.xaml`, `boxfusion.Govflow.ProjectManagement/Workflow/ProjectProcess.xaml` | d | single task |
| ICT Service Request | `boxfusion.GovFlow.Ict/Services/Workflow/IctProcess.xaml` | d | P1 P7 |

Card files:
- a = `legacy-cards-a-submissions-resolutions-reports.md`
- b = `legacy-cards-b-finance-procurement.md`
- c = `legacy-cards-c-hr-leave-travel.md`
- d = `legacy-cards-d-pmds-contracts-projects.md`

Each card file ends with a "Cross-family patterns" table holding the naming conventions observed.
