# Shesha BPMN workflow engine: current conventions (evidence pack)

> **Evidence baseline:** read from the `Shesha.BpmnEngine` and `Shesha.Workflow` source (pd-enterpriseproject, commit 1147976a, 2026-09-25) and the bpmn-js 15.2.2 designer. Consumers at the time used `EnterpriseVersion` 5.1.8. When a project uses a newer Shesha.Workflow, re-verify any behaviour a design depends on (§1, §4, §5) and note the version in the generation report.

## Contents (generated)
Grep a heading to jump to it, e.g. `grep -n "^### Leave Approval" <file>`.

- How to read citations
  - Corpus
- 1. Supported element matrix
  - 1.1 How the engine maps XML to behaviour
  - 1.2 Which task delegates Shesha.Workflow wires
  - 1.3 Matrix
  - 1.4 Wiki comparison
  - 1.5 Schema validation blocks start
- 2. WorkflowDefinition and schema
  - 2.1 Base class (`wf/Domain/WorkflowDefinition.cs`) [C]
  - 2.2 Declaring a subclass (observed pattern) [C]
  - 2.3 Detecting subclasses in a project
  - 2.4 Configuration-item JSON shape (export/import)
- 3. Shesha extension elements
  - 3.1 Process settings: `<Shesha:processSettings>` (in `bpmn:process/extensionElements`)
  - 3.2 Start event: `<Shesha:startEventSettings>`
  - 3.3 User task: `<Shesha:userTaskSettings>`
  - 3.4 Service task: `<Shesha:serviceTaskSettings>`
  - 3.5 Send task: `<Shesha:sendTaskSettings>`
  - 3.6 Script task: `<Shesha:scriptTaskSettings><Shesha:javaScript>…</Shesha:javaScript></Shesha:scriptTaskSettings>`
  - 3.7 Message boundary event: `<Shesha:messageEventSettings>`
  - 3.8 Timer events
  - 3.9 Multi-instance: `<Shesha:multiInstanceSettings>`
  - 3.10 Sequence flow: `<Shesha:sequenceFlowSettings>`
- 4. Conditions
  - 4.1 Where conditions are evaluated
  - 4.2 Condition types
  - 4.3 Exclusive gateway semantics
  - 4.4 Other gateways
  - 4.5 Variables
  - 4.6 Decision uids
- 5. Engine send-back compared with manual loops
  - 5.1 Built-in send-back (runtime) [C]
  - 5.2 Manual loop: SaGov Submissions main-process-v1 [C]
  - 5.3 test-manual-loops and test-resubmit [C]
  - 5.4 Choosing between them (evidence-based)
- 6. Service tasks in code
- 7. IDs and naming conventions (production, designer-authored)
- 8. DI and designer import requirements
- 9. Gaps and unknowns needing a human answer
- 10. Assignment, hooks, triggers, versioning, lanes (10.1 classes, 10.2 assignment, 10.3 hooks, 10.4 starting, 10.5 conditions/JS, 10.6 service tasks, 10.7 versioning, 10.8 lanes, 10.9 tests, 10.10 verified by execution)


Purpose: evidence for a future skill that generates Shesha workflow definitions (BPMN XML + DI) that import into the Shesha designer and run on the Shesha engine.
Method: read-only source review plus a census of 64 exported definitions. Produced 2026-11-19.

## How to read citations

Paths are repo-relative. These root aliases keep them short:

| Alias | Repo-relative root |
|---|---|
| `engine/` | `pd-enterpriseproject/backend/src/Module/Shesha.BpmnEngine/` |
| `wf/` | `pd-enterpriseproject/backend/src/Module/Shesha.Workflow/Workflow/` |
| `designer/` | `pd-enterpriseproject/adminportal/packages/workflow/src/components/workflow/bpmn-designer/` |
| `tests/` | `pd-enterpriseproject/backend/test/Shesha.Enterprise.Tests/Workflow/` |
| `defs/` | `workflow-architect-workspace/research/current-definitions/` (BPMN lives in the `WorkflowSchema` string. "XML line N" means line N of that string.) |

Every claim carries one label:
- **[C] Confirmed:** read in source.
- **[I] Inferred:** reasoned from code or data, not executed.
- **[U] Unknown:** needs a human answer.

### Corpus

The census was scripted over every `WorkflowSchema` string. [C]

- **Production, designer-authored (25 files).** pd-approvals, pd-approvals02, taletso-smartgov, pd-sagov, pd-ExpenseClaims. Many are copies of the same definitions across repos: Submissions, Memos, Letters, LeaveGratuity, SundryPayment, ExpenseClaims.
- **GPOtp-SmartGov (3 files).** `ocpol-*` definitions. They are not designer-authored:
  - IDs are hand-written, such as `Task_Capture`, `Svc_…` and `F_…`.
  - Decision uids are words such as `submit` and `sendBack`, not nanoids.
  - Task shapes are 110x80.
  - They are treated as low-confidence "generated" samples. [I]
- **Unit-test fixtures (36 files).** `pd-enterpriseproject__Shesha.UnitTests__*`. Driven by `tests/WorkflowTestBase.cs`.
- **Two empty placeholders.** The production files `memo-workflow-definition` (pd-approvals and pd-approvals02) contain only the empty template.

---

## 1. Supported element matrix

### 1.1 How the engine maps XML to behaviour

- **Parsing.** Each element class carries `[XMLTag(prefix, name)]`. Parsing looks up the tag in a cache built from those attributes (`engine/Utility.cs:44-62`, `engine/ElementTypeCache.cs:31-57`). [C]
- **Unknown tags.** An unrecognised tag yields `null` from `ConstructElementType` (`engine/Utility.cs:200-212`). The element and its subtree are silently dropped. [C]
- **Flows into dropped elements.** A sequence flow that targets a dropped element is followed with `GetElementOrNull(...)`. If that returns null, nothing executes and no error is raised (`engine/BusinessProcess.cs:761-773`). That branch silently dies. [C]
- **Runtime dispatch.** `GetUnderlayingActivityInstanceOrNull` maps elements to runtime instances (`engine/BusinessProcess.cs:653-683`). An element with no mapping throws `NotSupportedException("Elements of type … are not supported")` (`engine/BusinessProcess.cs:682`). [C]
- **Loops.** `standardLoopCharacteristics` throws `NotSupportedException("Standard loop activities are not supported")` (`engine/BusinessProcess.cs:616-617`). [C]
- **Multi-instance.** Multi-instance applies only to `ATask` subclasses, which include `subProcess` (`engine/BusinessProcess.cs:622-636`, `engine/Elements/SubProcess.cs:16`). [C]
- **Prefix mapping.** The Shesha XML prefix is resolved by namespace URI. Any `xmlns:x="https://shesha.io/"` maps to the internal prefix `Shesha` (`engine/XmlPrefixMap.cs:51`, regex at `:117`). Tag lookup is case-insensitive (`engine/ElementTypeCache.cs:16-22`). [C]

### 1.2 Which task delegates Shesha.Workflow wires

`WorkflowHelper.InitBusinessProcess` wires delegates only for (`wf/WorkflowHelper.cs:440-473`): [C]
- user tasks, sub-processes, multi-instance bodies
- send tasks, script tasks, service tasks
- flow validity and sequence-flow completion
- timers and message subscriptions
- start events

It does **not** wire `ProcessTask`, `BeginManualTask`, `ProcessReceiveTask` or `ProcessBusinessRuleTask`. Those instances therefore throw `"<Delegate> must not be null"` when executed:
- `engine/State/TaskInstance.cs:17`
- `engine/State/ManualTaskInstance.cs:17`
- `engine/State/ReceiveTaskInstance.cs:15`
- `engine/State/BusinessRuleTaskInstance.cs:17`

No assignment to these delegates exists anywhere in `backend/src` (grep). [C]

### 1.3 Matrix

Column meanings:
- **Engine:** E = executes in Shesha, P = parsed only (no or broken runtime), X = not parsed (dropped).
- **Palette:** the designer uses the stock bpmn-js 15 `Modeler` with no custom palette, context-pad or replace modules (`designer/bpmn-designer-provider/index.tsx:62-75`; no `palette`/`additionalModules` anywhere in `packages/workflow/src`). Every element the stock bpmn-js palette or replace menu offers is therefore drawable. [C] (The stock menu contents are [I], from bpmn-js 15.)
- **Editor:** a Shesha settings dialog exists (`designer/bpmn-designer-provider/index.tsx:118-131`, `designer/element-editors/index.tsx:21-35`).
- **Prod / Test:** number of files using the element (census).

| Element | Engine | Runtime notes | Palette | Shesha editor | Prod | Test |
|---|---|---|---|---|---|---|
| startEvent (none) | E | `StartEventInstance`. With a `formIdentifier` it creates a draft task for the initiator (`wf/WorkflowHelper.cs:1206-1273`). Exactly one top-level start event is allowed: `SingleOrDefault` at `engine/BusinessProcess.cs:590`. [C] | yes | yes | 27 | all |
| startEvent with message/timer/signal def | P | Parsed (`SubType`). No subtype-specific start logic exists in `StartEventInstance` or `BeginStartEventAsync`, so it acts as a plain start. [I] | yes | no | 0 | 0 |
| endEvent (none) | E | Any **root-level** end event sets workflow `Status=Completed`, even if other parallel branches are still active (`wf/WorkflowHelper.cs:1300-1308`). [C] | yes | no | 26 | all |
| endEvent terminate | X/P | No class for `terminateEventDefinition`, so it behaves as a plain end and does not kill other tokens. [I] | yes | no | 0 | 0 |
| endEvent error/message/signal/escalation | P | `IsProcessEnd=false` (`engine/Elements/Processes/Events/EndEvent.cs:15-23`). The status is still set to Completed by `OnEventCompletedAsync`. No throw semantics. [I] | yes | no | 0 | 0 |
| intermediateCatchEvent timer | E | `EventInstance` suspends and schedules a Hangfire job (`engine/State/EventInstance.cs:30-40`, `wf/WorkflowHelper.cs:1129-1146`). [C] | yes | yes (TimerIntermediateCatchEvent) | 0 | 1 (`test-intermediate-timer-event`) |
| intermediateCatchEvent message/signal/conditional/link | P | `EventInstance` only waits for timers. Other subtypes pass straight through and do **not** wait. [I] The designer's message-intermediate editor is commented out (`designer/bpmn-utils/index.ts:125-129`). [C] | yes | no | 0 | 0 |
| intermediateThrowEvent (any) | P | Pass-through, with no message or signal emission. [I] | yes | no | 0 | 0 |
| boundaryEvent timer, interrupting | E (user tasks only) | Terminates the host user task. A host of any other type throws `NotSupportedException("Interrupting boudnary events are not supported…")` (`engine/State/BoundaryEventInstance.cs:56-63`). [C] | yes | yes | 0 | 1 (`test-boundary-timer-event`) |
| boundaryEvent timer, non-interrupting | E | `cancelActivity="false"`. [C] | yes | yes | 0 | 1 (`…-non-interruptive`) |
| boundaryEvent message, non-interrupting | E | Subscribes with `WorkflowSubscription` (`wf/WorkflowHelper.cs:1012-1030`). Fired by `IProcessDomainService.EmitMessageAsync` / `WorkflowHelper.EmitMessageAsync` (`wf/WorkflowHelper.cs:2564`). Production emitter: `pd-approvals/.../ApprovalManagerBase.cs:99-101` (`"referralAdded"`). [C] | yes | yes | 14 | 0 |
| boundaryEvent message, interrupting | E (user tasks) | Same cancel path as the interrupting timer. [I] | yes | yes | 0 | 0 |
| boundaryEvent error/escalation/signal/conditional/compensation | P | Generic `BoundaryEventInstance.DoActivateAsync` is a no-op, so the event never fires (`engine/State/BoundaryEventInstance.cs:76-82`, `BusinessProcess.cs:641-651`). [C] Service-task exceptions propagate (`engine/State/ServiceTaskInstance.cs:13`; `wf/WorkflowHelper.cs:503-509` rethrows). [C] | yes | no | 0 | 0 |
| exclusiveGateway | E | See section 4. | yes | flows only | 20 | 21 |
| parallelGateway | E | Split takes all flows. Join waits until all incoming flows succeed (`engine/Elements/Processes/Gateways/ParallelGateway.cs:13-36`). [C] | yes | no | 7 | 2 |
| inclusiveGateway | E | Split takes every valid non-default flow, else the default. Join completes only when the number of arrived executions equals **the number of incoming flows**, not the number activated (`engine/State/InclusiveGatewayInstance.cs:30-34`). [C] A partial split therefore likely deadlocks a downstream inclusive join. [I] The only fixture activates all branches (`tests/WorkflowTestBase.cs:1364`). [C] | yes | flows | 0 | 1 |
| eventBasedGateway | P | Generic `GatewayInstance` returns **all** outgoing flows as concurrent branches (`EventBasedGateway.cs:18`). There is no race or cancel semantics. [C] Message catch events after it do not wait. [I] Treat as unsupported. | yes | no | 0 | 0 |
| complexGateway | P | Generic `GatewayInstance`. Inclusive-like split, no join synchronisation (`ComplexGateway.cs:16-31`). [C] Untested. | yes | no | 0 | 0 |
| userTask | E | See section 3. | yes | yes | 22 | 31 |
| serviceTask | E | C# class resolved by `module` + `name` (section 6). | yes | yes | 20 | 5 |
| sendTask | E | Sends a Shesha notification (`wf/WorkflowHelper.cs:767-819`). It needs a deployed `SendTaskConfiguration`, created on deploy (`wf/DomainServices/WorkflowDefinitionManager.cs` DeploySendTask). [C] | yes | yes | 1 (GPOtp only) | 1 |
| scriptTask | E | JavaScript (Jint) from `Shesha:scriptTaskSettings/Shesha:javaScript` (`wf/WorkflowHelper.cs:476-483`). [C] | yes | yes | 2 (memo-referrals) | 2 |
| task (plain), manualTask, receiveTask, businessRuleTask | P | Runtime exception "… must not be null" (section 1.2). [C] | yes | no | 0 | 0 |
| callActivity, transaction, adHocSubProcess | X | No `XMLTag`, so dropped. Flows into them silently stop (section 1.1). [C] | yes | no | 0 | 0 |
| subProcess (embedded) | E | Needs exactly one start event (`engine/State/SubProcessInstance.cs:42`) and at least one end event (validation, `engine/Elements/SubProcess.cs` IsValid). [C] An end event inside a sub-process ends the sub-process, not the workflow (`engine/State/EndEventInstance.cs:19-26`). [C] | yes | yes | 2 | 5 |
| event subProcess (`triggeredByEvent`) | P | Parsed as `SubProcess`. It has no incoming flow, so validation fails ("must have a valid Incoming path"), the schema is invalid and the workflow cannot start. [I] | yes | no | 0 | 0 |
| multiInstanceLoopCharacteristics, parallel | E | Default when `isSequential` is absent (`engine/Elements/Processes/MultiInstanceLoopCharacteristics.cs:13`). Driven by `Shesha:multiInstanceSettings`. [C] | yes (replace menu) | yes (user/service/sub-process editors) | 2 (memo-referrals sub-process) | 5 |
| multiInstanceLoopCharacteristics, sequential | E | `isSequential="true"`. [C] | yes | yes | 0 | 1 (sub-process) |
| standardLoopCharacteristics | P | Throws `NotSupportedException` (`engine/BusinessProcess.cs:617`). [C] | yes | no | 0 | 0 |
| laneSet / lane | P | Parsed (`engine/Elements/Processes/Lane.cs:7`, `LaneSet.cs:10`). No runtime meaning. [I] | yes | no | 0 | 0 |
| collaboration / participant / messageFlow | P | Parsed. `BeginProcessAsync` picks the single startable `Process` with `SingleOrDefault`, so more than one startable process throws (`engine/BusinessProcess.cs:584`). [C] Avoid. | yes | no | 0 | 0 |
| textAnnotation / association | P | Parsed, ignored. [I] | yes | no | 0 | 0 |
| dataObject / dataStore / group | X | Dropped. [I] | yes | no | 0 | 0 |
| `bpmn:conditionExpression` on flows | P | Parsed (`engine/Elements/Processes/Conditions/ConditionExpression.cs:4`) but never evaluated. Shesha evaluates only `Shesha:sequenceFlowSettings` (`wf/WorkflowHelper.cs:953-972`). [C] | via conditional-flow marker | no editor for `ConditionalFlow` | 0 | 0 |

### 1.4 Wiki comparison

The wiki lists 7 supported elements: Start, End, User, Sequence Flow, Exclusive Gateway, Send, Service. The engine actually also executes the following, all exercised by fixtures [C]:
- parallel gateway (production use too)
- inclusive gateway
- script task (production use)
- embedded sub-process (production use)
- parallel and sequential multi-instance (production use)
- timer boundary events, interrupting and non-interrupting
- message boundary event (heavy production use, 14 files)
- timer intermediate catch event

The wiki is accurate that manual, receive, business-rule and plain tasks, plus the error, signal, terminate and event-based behaviours, are not supported. Send task works but is barely used: one GPOtp file plus one fixture.

### 1.5 Schema validation blocks start

- Saving through the designer calls `UpdateSchemaAsync`, which auto-deploys (`wf/AppServices/WorkflowDefinitions/WorkflowDefinitionAppService.cs:202-218`). [C]
- Deploy stores `IsSchemaValid = BpmnReader.IsSchemaValidAsync(...)` (`wf/DomainServices/WorkflowDefinitionManager.cs:263-270`). [C]
- Starting a workflow calls `EnsureDeployedAsync` and throws `"Workflow definition schema is invalid"` when `IsSchemaValid != true` (`wf/DomainServices/ProcessDomainService.cs:105-107`). [C]

Validation rules a generator must satisfy (`engine/BusinessProcess.cs:368-401, 437-457` plus each `IsValid`) [C]:
- **Definitions:** exactly one `bpmn:definitions` containing at least one child (`engine/Elements/Definition.cs`).
- **Required ids:** every `process`, `sequenceFlow`, `subProcess`, `BPMNShape` and `BPMNEdge` needs an `id` (`[Required("id")]`).
- **Start event:**
  - no incoming flow unless it has a sub-type
  - exactly one outgoing flow (`StartEvent.cs` IsValid)
  - The empty placeholder `memo-workflow-definition` violates this and is `isStartable="false"`.
- **End event:** at least one incoming flow and no outgoing flow.
- **Gateway:** at least one incoming and at least one outgoing flow (`engine/Elements/Processes/Gateways/AGateway.cs` IsValid).
- **Boundary event:** exactly one outgoing flow.
- **Intermediate catch event:** an incoming flow and exactly one outgoing flow.
- **Intermediate throw event:** exactly one incoming flow (and one outgoing when it has no definitions).
- **Sub-process:**
  - an incoming flow
  - exactly one start event
  - at least one end event
- **DI shapes and edges** (they are validated too):
  - `BPMNShape` must contain `dc:Bounds` (`engine/Elements/Diagrams/Shape.cs` IsValid)
  - `BPMNEdge` needs at least two `di:waypoint` (`engine/Elements/Diagrams/Edge.cs` IsValid)

---

## 2. WorkflowDefinition and schema

### 2.1 Base class (`wf/Domain/WorkflowDefinition.cs`) [C]

**Class attributes and identity**
- `[Entity(TypeShortAlias="Shesha.Workflow.WorkflowDefinition")]`
- `[Discriminator(FilterUnknownDiscriminators=true)]`
- `[DiscriminatorValue("abstract-workflow")]`
- `[JoinedProperty("workflow_definitions", Schema=workflow)]`
- Base class: `ConfigurationItemBase` (`:17-22`)
- `ItemTypeName = "workflow-definition"` (`:24-26`)

**Behaviour**
- `virtual WorkflowInstance CreateInstance()` throws `NotSupportedException`, so subclasses must override it (`:31-34`).
- `AssignReferenceNumber()` uses `RefNumberGeneratorOptions` (`:159-176`).

**Persisted properties**

| Property | Type / notes |
|---|---|
| `WorkflowSchema` | string, lazy-loaded. **The BPMN XML.** (`:66-68`) |
| `DetailsForm` | `FormIdentifier?` |
| `SubStatusRefList` | `ReferenceListIdentifier?` |
| `NotifyAssigneeOnUserTaskAssignment`, `UserTaskAssignmentNotification` | notification settings |
| `NotifyInitiatorOnUserTaskCompletion`, `UserTaskCompletionNotification` | notification settings |
| `SendUserTaskSlaReminderNotifications`, `UserTaskSlaReminderNotification` | notification settings |
| `UserTaskBreachOfSlaNotification` | notification settings |
| `IsStartable` | default true |
| `StartPermissions` | CSV |
| `DeployedSchemaMD5`, `IsSchemaValid`, `LastDeploymentTime` | deployment bookkeeping |
| `RefNumberGeneratorOptions` | `[SaveAsJson]` `DefaultRefNumberGeneratorOptions` (`:152-153`) |
| `TypeShortAlias`, `SubTypeLkp`, `IsSystem`, `MenuItemName` | legacy |

**The BPMN is the source of truth for process-level settings.** On deploy, `DeployProcessSettingsAsync` overwrites `DetailsForm`, `SubStatusRefList`, all notification fields, `IsStartable` and `StartPermissions` from `<Shesha:processSettings>` (`wf/DomainServices/WorkflowDefinitionManager.cs:325-352`). [C]

**Zero-code generic subclass.** `WorkflowDefinitionGeneric` (discriminator `"workflow-definition"`) creates `WorkflowInstanceGeneric` (`wf/Domain/WorkflowDefinitionGeneric.cs:6-13`, `wf/Domain/WorkflowInstance.cs:108-109`). [C]

**Instance base classes.**
- `WorkflowInstance` has `Status` (Draft=1, InProgress=2, Completed=3, Cancelled=4, Suspended=5; `wf/Domain/Enums/RefListWorkflowStatus.cs`) and `SubStatus` (`Int64?`, values from the definition's SubStatusRefList; `wf/Domain/WorkflowInstance.cs:56-62`). [C]
- Typed instances derive from `WorkflowInstanceWithTypedDefinition<TWfDef>` (`wf/Domain/WorkflowInstance.cs:101`). [C]

### 2.2 Declaring a subclass (observed pattern) [C]

```csharp
[DiscriminatorValue("submission-workflow")]            // = ItemSubType in exported JSON
[JoinedProperty("eSub_SubmissionWorkflowDefinitions")] // own joined table
[Display(Name = "Submission workflow definition")]
public class SubmissionWorkflowDefinition : WorkflowDefinition
{
    public override WorkflowInstance CreateInstance() =>
        new SubmissionWorkflow { WorkflowDefinition = this, RefNumber = AssignReferenceNumber(), Model = new Submission{...} };
}
public class SubmissionWorkflow : ApprovalWorkflow<SubmissionWorkflowDefinition, Submission> { ... } // → WorkflowInstanceWithTypedDefinition<>
```

Source: `pd-approvals/backend/src/Module/Boxfusion.SaGov.Submissions.Domain/Domain/SubmissionWorkflows/SubmissionWorkflowDefinition.cs:18-41`.

- `[WorkflowDefinition(name)]` exists (`wf/Attributes/WorkflowDefinitionAttribute.cs:23-37`) but no subclass uses it. [C]
- The designer lists available classes through `WorkflowDefinitionAppService.AvailableClassesAsync`. It returns `ClassName`, `InstanceClassName` and `Module` (`wf/AppServices/WorkflowDefinitions/WorkflowDefinitionAppService.cs:72-99`). [C]
- The designer's jsonLogic editor exposes `workflow.*` fields typed by `instanceClassName` (`designer/element-editors/components/transitionConditionEditor/index.tsx:65-71`). [C]

### 2.3 Detecting subclasses in a project

Grep patterns:

```
rg -n --type cs "class\s+\w+\s*:\s*WorkflowDefinition\b"                 # definitions
rg -n --type cs "WorkflowInstanceWithTypedDefinition<\w+>"                 # instances
rg -n --type cs -B8 "class\s+\w+\s*:\s*WorkflowDefinition\b" | rg DiscriminatorValue   # → ItemSubType
rg -n --type cs "(Async)?ServiceTask<\w+(,\s*\w+)?>"                       # service tasks
```

Found by these patterns [C]:

| Repo | Definition class | Discriminator (ItemSubType) | Instance class |
|---|---|---|---|
| pd-approvals | `Boxfusion.SaGov.Submissions...SubmissionWorkflowDefinition` | `submission-workflow` | `SubmissionWorkflow` (via `ApprovalWorkflow<,>`) |
| pd-approvals | `Shesha.Approvals...ApprovalWorkflowDefinition` | `approval-workflow` | `ApprovalWorkflow<TWfDef,TModel>` (abstract) |
| pd-approvals | `Shesha.Memos...MemoWorkflowDefinition` | `memo-workflow` | `MemoWorkflow` |
| pd-approvals | `Shesha.ESign...ESignDefinition` | `esign-workflow-definition` | `ESignWorkflow` |
| pd-sagov | `Boxfusion.LeaveGratuity...LeaveGratuityWorkflowDefinition` | `leave-gratuity` | `LeaveGratuityWorkflow` |
| pd-sagov | `Boxfusion.SaGov.Letters...LetterWorkflowDefinition` | `letter-workflow-definition` | `LetterWorkflow` |
| pd-sagov | `Boxfusion.SundryPayment...SundryPaymentWorkflowDefinition` | `sundry-payments` | `SundryPaymentWorkflow` |
| pd-ExpenseClaims | `Shesha.ExpenseClaims...ExpenseClaimWorkflowDefinition` | `expense_claims` | `ExpenseClaimWorkflow` |
| GPOtp-SmartGov | `Boxfusion.Ocpol...OcpolReportWorkflowDefinition` | `ocpol-report-workflow-definition` | `OcpolReportWorkflow` |
| GPOtp-SmartGov | `GpOtp.OcpolReports...ReportWorkflowDefinition` | `ocpol-reports-report-workflow-definition` | `ReportWorkflow` |
| GPOtp-SmartGov | `GpOtp.OcpolReports...SectionWorkflowDefinition` | `ocpol-reports-section-workflow-definition` | `SectionWorkflow` |
| pd-enterpriseproject (tests) | `CustomWorkflowDefinition`, `WorkflowDefinitionWithRouting` | `custom-workflow-definition`, `workflow-definition-with-routing` | test |
| pd-enterpriseproject (framework) | `WorkflowDefinitionGeneric` | `workflow-definition` | `WorkflowInstanceGeneric` |

Two subclasses also register custom managers: `SubmissionWorkflowDefinitionManager` and `MemoWorkflowDefinitionManager`, both `: WorkflowDefinitionManager<T>`. [C]

### 2.4 Configuration-item JSON shape (export/import)

The DTO is `DistributedWorkflowDefinition` (`wf/Distribution/DistributedWorkflowDefinition.cs`). Export fields: `wf/Distribution/WorkflowDefinitionExport.cs:46-71`. Observed shape (`defs/pd-approvals__Boxfusion.SaGov.Submissions__…main-process-v1.json`) [C]:

```json
{
  "WorkflowSchema": "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<bpmn:definitions …>…</bpmn:definitions>\n",
  "DetailsForm": { "Name": "submission-workflow-details", "Module": "Boxfusion.SaGov.Submissions" },
  "SubStatusRefList": { "Name": "ApprovalStatus", "Module": "Shesha.Approvals" },
  "ItemSubType": "submission-workflow",
  "RefNumberGeneratorOptions": { "refNumberFormat": "REF{0:yyyy}/{1:00000}", "sequenceResetCycle": 1, "resetDayOfMonth": 1,
     "starting": 1, "resetMonth": null, "resetDay": null, "sequenceName": "Submissions", "isCustom": false,
     "customGeneratorTypeName": null, "customGeneratorOptions": null,
     "_className": "Shesha.Enterprise.Domain.Service.RefNumberGenerator.DefaultRefNumberGeneratorOptions" },
  "Id": "<guid>", "OriginId": "<guid>", "Name": "submission-wf-definition-main-process-v1",
  "Label": "General Submissions ", "ItemType": "workflow-definition", "Description": "…",
  "ModuleName": "Boxfusion.SaGov.Submissions", "FrontEndApplication": null, "BaseItem": null,
  "VersionNo": 6, "VersionStatus": 3, "ParentVersionId": "<guid>", "Suppress": false
}
```

**Field rules**
- `VersionStatus`: 1 Draft, 2 Ready, 3 Live, 4 Cancelled, 5 Retired (`designer/diagram-manager/index.tsx:79-104`). [C]
- `RefNumberGeneratorOptions` is `null` in most fixtures and in Letters and GPOtp. [C]
- `ItemSubType` must equal the discriminator of a loaded `WorkflowDefinition` subclass, or import throws `"Workflow subtype '…' is not supported"` (`wf/Distribution/DefaultWorkflowDefinitionImport.cs:51-71`). [C]
- An empty `ItemSubType` imports as the registered default type. [I]

**What import does**
- Matching is by `Name` + `ModuleName`.
- An existing Draft or Ready version is cancelled.
- An existing Live version is retired when the import status is Live.
- A new version is created and gets `WorkflowSchema`, `DetailsForm`, `SubStatusRefList`, `RefNumberGeneratorOptions`, `Label`, `Description` and `Suppress` (`wf/Distribution/DefaultWorkflowDefinitionImport.cs:143-227`). [C]
- Import does **not** deploy. Deployment happens on first start (`EnsureDeployedAsync`) or when the status is set to Live (`wf/DomainServices/WorkflowDefinitionManager.cs:71-72`). [C]

**Dependencies.** Dependencies exported with the item are read from the schema: details form, sub-status ref list, process, task and send-task notifications, and start-event and user-task forms (`wf/Distribution/WorkflowDefinitionDependenciesProvider.cs:26-100`). Every referenced form, ref list and notification must therefore exist in the target app. [C]

**New definitions.** The designer creates them from `wf/Templates/EmptyBpmnSchema.bpmn`. `{processId}` is replaced by `Process_` + 7-character nanoid (`wf/DomainServices/WorkflowDefinitionManager.cs:210-221`). [C]

---

## 3. Shesha extension elements

- Namespace URI: `https://shesha.io/`. Production files always declare `xmlns:Shesha="https://shesha.io/"`.
- Designer moddle: `prefix "Shesha"`, `tagAlias: lowerCase` (`designer/bpmn-designer-provider/shesha-moddle.json:3-4, 894`). Type `UserTaskSettings` is therefore written as `<Shesha:userTaskSettings>`. [C]
- Child elements serialize by **type** name. Property `detailsFormId` of type `FormIdentifier` is written as `<Shesha:formIdentifier>` (observed). [C]
- All settings live in `bpmn:extensionElements` of the owning element. Timer and message settings live in the extensionElements of the **event definition** (`wf/Extensions/BpmnExtensions.cs:120-126, 191-197`). [C]
- The engine finds children by type, so child order does not matter (`Children.OfType<…>()` throughout `engine/Elements/Processes/Shesha/*.cs`). [C]
- Booleans are parsed by `GetBoolOrDefault`. Enum-like attributes use case-insensitive `Enum.TryParse` (`engine/Elements/AElement.cs:156-162`). [C]

### 3.1 Process settings: `<Shesha:processSettings>` (in `bpmn:process/extensionElements`)

Source: `engine/Elements/Processes/Shesha/ProcessSettings.cs`, `ProcessNotificationsSettings.cs`, `StartPermission.cs`. [C]

| Attribute / child | Meaning | Default |
|---|---|---|
| `isStartable` | Can users start it from the menu | true |
| child `formIdentifier` | Details form | none |
| child `refListIdentifier` | Sub-status ref list | none |
| child `processNotificationsSettings` | Process-level notification defaults (all false if absent) | |
| child `startPermissions` | Repeatable element, inner text is a permission name | none |

The engine reads `processNotificationsSettings` attributes `notifyAssigneeOnUserTaskAssignment`, `notifyInitiatorOnUserTaskCompletion` and `sendUserTaskSlaReminderNotifications`. Its children are `userTaskAssignmentNotificationId`, `userTaskCompletionNotificationId`, `userTaskSlaReminderNotificationId` and `userTaskBreachOfSlaNotificationId`, each with `module` and `name`.

Optional for execution. `startPermissions` is never seen in the corpus. [C]

```xml
<bpmn:process id="Process_Ab3dE7x" isExecutable="true">
  <bpmn:extensionElements>
    <Shesha:processSettings isStartable="true">
      <Shesha:formIdentifier module="My.Module" name="my-workflow-details" />
      <Shesha:refListIdentifier module="My.Module" name="MyWorkflowSubStatus" />
      <Shesha:processNotificationsSettings notifyAssigneeOnUserTaskAssignment="false" notifyInitiatorOnUserTaskCompletion="false" sendUserTaskSlaReminderNotifications="false" />
      <!-- optional: <Shesha:startPermissions>my:StartPermission</Shesha:startPermissions> -->
    </Shesha:processSettings>
  </bpmn:extensionElements>
```

### 3.2 Start event: `<Shesha:startEventSettings>`

Source: `engine/Elements/Processes/Shesha/StartEventSettings.cs`. [C]

| Attribute / child | Meaning | Default |
|---|---|---|
| `alias` | Alias | none |
| `allowAnonymousAccess` | Anonymous access | false |
| `showOnProgressIndicator` | Show on progress indicator | true |
| `requireUserInput` | Engine default false. Deploy stores `settings?.RequireUserInput ?? true` (`wf/DomainServices/WorkflowDefinitionManager.cs:389`). No runtime reader found. | |
| child `userDecisions` | Decisions | |
| child `formIdentifier` | The draft form | |

**Draft behaviour** [C]
- If a `formIdentifier` is present, a draft `WorkflowStartEvent` task is assigned to the initiator (`wf/WorkflowHelper.cs:1213-1268`).
- Without a form, the first user task fed directly by the root start event is treated as the draft when it has exactly one `userTaskInitiatorAssignee` (`engine/BusinessProcess.cs:940-954`).

Completing any user task or start-event task requires a `DecisionUid` (`wf/WorkflowHelper.cs:681-682`). Every start event with a form and every user task therefore needs at least one `userDecision`. [C]

```xml
<bpmn:startEvent id="StartEvent_1" name="Draft">
  <bpmn:extensionElements>
    <Shesha:startEventSettings alias="draft" allowAnonymousAccess="false" showOnProgressIndicator="false">
      <Shesha:userDecisions>
        <Shesha:userDecision uid="Kx8xbxLO0D4XGPonQfQXa" alias="submit" label="Submit" />
      </Shesha:userDecisions>
      <Shesha:formIdentifier module="My.Module" name="wf-my-draft" />
    </Shesha:startEventSettings>
  </bpmn:extensionElements>
  <bpmn:outgoing>Flow_1erayze</bpmn:outgoing>
</bpmn:startEvent>
```

### 3.3 User task: `<Shesha:userTaskSettings>`

Source: `engine/Elements/Processes/Shesha/UserTaskSettings.cs`. [C]

**Attributes**

| Attribute | Meaning | Default |
|---|---|---|
| `alias` | Used by `workflowPath.<alias>` in JS and for progress statistics (`wf/WorkflowHelper.cs:844-872`) | none |
| `explicitUidExpression` | JS. Makes the task instance id explicit, used for loops and multi-instance | none |
| `allowAnonymousAccess` | Anonymous access | false |
| `nameUseExpression` + `nameExpression` | Dynamic task name (`wf/WorkflowHelper.cs:1751-1760`) | false / none |

**Children** (designer write order, `designer/bpmn-designer-provider/shesha-moddle.json` UserTaskSettings): `userTaskAssignees`, `userTaskReassignSettings`, `userTaskSendBackSettings`, `userTaskNotificationsSettings`, `userTaskSlaSettings`, `userTaskProgressIndicatorSettings`, `userDecisions`, `formIdentifier`.

**Defaults when a child is absent** [C]
- Reassign: `allowReassignByAssignee=false`, no permissions (`wf/Tasks/DefaultUserTaskReassignSettings.cs`).
- Send-back: `allowSendBackByAssignee=false`, **`allowSendBackToThisTask=true`** (`wf/Tasks/DefaultUserTaskSendBackSettings.cs`).
- Notifications: Inherited.
- SLA: none.
- Progress indicator: shown (`wf/DomainServices/WorkflowDefinitionManager.cs:483`).

**Required for execution**
- At least one decision ([C], see 3.2).
- Assignees: none at all means no inbox item for anyone. [I]
- A form, so the inbox can render the task. [I]

#### Assignees: `<Shesha:userTaskAssignees useExpression="…" expression="…">`

Static assignees each need a `uid`, which is a nanoid (`engine/Elements/Processes/Shesha/UserTask*Assignee.cs`). [C]

| Type | XML | Observed |
|---|---|---|
| initiator | `<Shesha:userTaskInitiatorAssignee uid="EoSdP0UZwoNndBiL9hQn8" assignmentModelUid="initiator" />` | 70x |
| person | `<Shesha:userTaskPersonAssignee uid="…" assignmentModelUid="person" personId="<Person GUID>" />` | 40x, tests only |
| role | `<Shesha:userTaskRoleAssignee uid="…" assignmentModelUid="role" roleId="<ShaRole GUID>" />` | 18x |
| workflowProperty | `<Shesha:userTaskWorkflowPropertyAssignee uid="…" assignmentModelUid="workflow-property" propertyPath="model.claimant" />` | ExpenseClaims |
| position | `<Shesha:userTaskPositionAssignee uid="…" assignmentModelUid="position" positionId="<Position GUID>" />` | none; from engine and moddle |

Notes on the assignee types:
- **workflowProperty:** `propertyPath` is a dot path on the workflow instance and must resolve to a `Person`; otherwise it is ignored (`UserTaskWorkflowPropertyAssignee.cs:22-45`).
- **position:** the designer reads `"position"` at `designer/element-editors/user-task/assignees.tsx:53`.

**Expression mode** (64 occurrences): `useExpression="true"`. The expression is JS that must return `assigneesBuilder.…build()`. Builder methods (`wf/JavaScript/Utils/IAssigneesBuilder.cs`):
- `addInitiator()`
- `addPerson(id)`
- `addRole(id)`
- `addPosition(id)`
- `build()`

In scope: every process variable, `workflow`, `assigneesBuilder` (`wf/Assignees/UserTaskHighLevelAssigneeReader.cs:35-50`). [C]

```xml
<Shesha:userTaskAssignees useExpression="true" expression="return assigneesBuilder.addPerson(currentSignatory.personId).build();" />
```

#### Decisions: `<Shesha:userDecisions><Shesha:userDecision …/></Shesha:userDecisions>`

| Attribute | Notes |
|---|---|
| `uid` | Required: the engine throws if missing (`engine/Elements/Processes/Shesha/UserDecision.cs:16`) |
| `alias` | Optional |
| `label` | Shown as the button |
| `description` | Optional |
| `icon` | antd icon name, for example `CloseOutlined` |
| `outcome` | 1 Positive / 2 Negative / 3 Neutral (`wf/Domain/Enums/RefListUserTaskDecisionOutcome.cs`) |
| `visibility`, `customHandler`, `validationRules` | In the designer moddle only; the engine ignores them |

Deploy upserts decisions by `uid` and orders them by XML order (`wf/DomainServices/WorkflowDefinitionManager.cs:397-425`). [C]

```xml
<Shesha:userDecisions>
  <Shesha:userDecision uid="cfJeARlwRzrplzbSucxaF" alias="approve" label="Approve" outcome="1" />
  <Shesha:userDecision uid="BYPoGdJmTCxXBH0bnXnh2" alias="decline" label="Decline" icon="CloseOutlined" outcome="2" />
</Shesha:userDecisions>
```

#### Send-back: `<Shesha:userTaskSendBackSettings>`

Source: `UserTaskSendBackSettings.cs:16-21`. [C]

| Attribute / child | Default | Runtime use |
|---|---|---|
| `allowSendBackByAssignee` | false | Used (see section 5) |
| `allowSendBackToThisTask` | **true** | Used (see section 5) |
| `subStatusOnSendBackToThisTask` | none | Used |
| `allowSendBackToPreviousTask` | false | Deployed, **never read at runtime** (grep) [C] |
| `sendBackToLastActor` | false | Deployed, never read at runtime [C] |
| children `<Shesha:allowSendBackToTask>activityId</…>` | none | Deployed, never read at runtime [C] |

Moddle mismatch: `allowSendBackToPreviousTask` and `sendBackToLastActor` are not `isAttr` in the designer moddle, so the designer would write them as child elements, while the engine reads attributes. Moot, because they are unused. [I]

```xml
<Shesha:userTaskSendBackSettings allowSendBackByAssignee="false" allowSendBackToThisTask="true" />
```

#### Reassign: `<Shesha:userTaskReassignSettings>`

`allowReassignByAssignee` (default false). Children are `<Shesha:reassignPermission>perm</…>`. Production always writes `workflow:ReassignUserTask`.

```xml
<Shesha:userTaskReassignSettings allowReassignByAssignee="false">
  <Shesha:reassignPermission>workflow:ReassignUserTask</Shesha:reassignPermission>
</Shesha:userTaskReassignSettings>
```

#### SLA: `<Shesha:userTaskSlaSettings>`

Source: `UserTaskSlaSettings.cs`. [C]

| Attribute / child | Values |
|---|---|
| `slaModel` | `none` / `businessDays` / `calendarDays` (`wf/DomainServices/SlaModels/*.cs` Uid) |
| `slaModelSettings` | JSON `{"days":N}`, XML-escaped as `{&#34;days&#34;:1}` |
| `sendReminderNotifications` | `yes` / `no` / `inherited` (default inherited) |
| `daysBeforeSlaReminderNotification` | int |
| children `breachOfSlaNotificationSettings` / `breachOfSlaReassignmentSettings` | `enabled`, `delay` (decimal), `targetType` (`supervisor` or `person`), `targetSettings` (person GUID for `person`) (`wf/DomainServices/WorkflowDefinitionManager.cs:497-535`) |

Production always writes both breach children, even when empty.

```xml
<Shesha:userTaskSlaSettings slaModel="businessDays" slaModelSettings="{&#34;days&#34;:1}" daysBeforeSlaReminderNotification="1">
  <Shesha:breachOfSlaNotificationSettings />
  <Shesha:breachOfSlaReassignmentSettings />
</Shesha:userTaskSlaSettings>
```

#### Notifications: `<Shesha:userTaskNotificationsSettings>`

Source: `UserTaskNotificationsSettings.cs:18-23`. [C]

| Attribute / child | Values | Default |
|---|---|---|
| `notifyAssigneeOnAssignment` | `yes` / `no` / `inherited`; legacy `"true"` means yes | **No** if absent |
| `notifyInitiatorOnCompletion` | `yes` / `no` / `inherited` | **No** if absent |
| child `<Shesha:notificationIdentifier module name/>` | Custom assignment template | |

Production pattern: `notifyAssigneeOnAssignment="yes" notifyInitiatorOnCompletion="inherited"`.

#### Progress indicator: `<Shesha:userTaskProgressIndicatorSettings>`

Source: `UserTaskProgressIndicatorSettings.cs`. [C]

| Attribute | Values / default |
|---|---|
| `showOnIndicator` | Engine default **false** if the element is present without it. If the element is absent, it is shown. |
| `inclusionTrigger` | `processStart` / `taskStart` (default processStart) |
| `sortOrder` | decimal |
| `sortOrderUseExpression` + `sortOrderExpression` | JS |

#### Full user-task example (production pattern)

Condensed from `defs/pd-approvals__…main-process-v1.json`, `Activity_0zex0qj`. [C]

```xml
<bpmn:userTask id="Activity_0zex0qj" name="Filing">
  <bpmn:extensionElements>
    <Shesha:userTaskSettings alias="filing" allowAnonymousAccess="false" nameUseExpression="false">
      <Shesha:userTaskAssignees useExpression="false" expression="">
        <Shesha:userTaskRoleAssignee uid="59l-QWmvjdIhjEVvw8oeD" assignmentModelUid="role" roleId="ca483c80-9dc1-4e7d-97d3-f6dfd55853bf" />
      </Shesha:userTaskAssignees>
      <Shesha:userTaskReassignSettings allowReassignByAssignee="false">
        <Shesha:reassignPermission>workflow:ReassignUserTask</Shesha:reassignPermission>
      </Shesha:userTaskReassignSettings>
      <Shesha:userTaskSendBackSettings allowSendBackByAssignee="false" allowSendBackToThisTask="false" />
      <Shesha:userTaskNotificationsSettings notifyAssigneeOnAssignment="yes" notifyInitiatorOnCompletion="inherited" />
      <Shesha:userTaskSlaSettings slaModel="businessDays" slaModelSettings="{&#34;days&#34;:1}" daysBeforeSlaReminderNotification="1">
        <Shesha:breachOfSlaNotificationSettings />
        <Shesha:breachOfSlaReassignmentSettings />
      </Shesha:userTaskSlaSettings>
      <Shesha:userTaskProgressIndicatorSettings showOnIndicator="true" inclusionTrigger="taskStart" sortOrder="999999" sortOrderUseExpression="false" />
      <Shesha:userDecisions>
        <Shesha:userDecision uid="vt9prZSVSSeZSuTmdOk7P" alias="submit" label="Submit" />
      </Shesha:userDecisions>
      <Shesha:formIdentifier module="Boxfusion.SaGov.Submissions" name="submission-wf-records-filing-step" />
    </Shesha:userTaskSettings>
  </bpmn:extensionElements>
  <bpmn:incoming>Flow_05vgo5x</bpmn:incoming>
  <bpmn:outgoing>Flow_0k7n9rm</bpmn:outgoing>
</bpmn:userTask>
```

### 3.4 Service task: `<Shesha:serviceTaskSettings>`

Source: `engine/Elements/Processes/Shesha/ServiceTaskSettings.cs`, `ServiceTaskType.cs:8`, `ServiceTaskArguments.cs:9`. [C]

- **`serviceTaskIdentifier`:**
  - `name` = the C# class **FullName**.
  - `module` = the class's **configurable module name** (`GetConfigurableModuleName()`), which is not necessarily its namespace. For example, the test uses `module="Shesha.Enterprise.Web"` with `name="boxfusion.enterpriseproject.Workflows.ServiceTasks.GetNextSignatoryServiceTask"`.
  - Resolution requires a public class implementing `IServiceTaskImplementation`, registered in IoC (`wf/WorkflowHelper.cs:532-551`, `wf/Bootstrappers/ServiceTaskBootstrapper.cs:31`).
  - The identifier is required: a missing one throws "settings are missing" or "type of service task is not selected".
- **`serviceTaskArguments`:** inner text is JSON, deserialized into `TArguments` with Newtonsoft (`wf/WorkflowHelper.cs:578-592`). Optional.

```xml
<bpmn:serviceTask id="Activity_01ls1co" name="Get Next Signatory">
  <bpmn:extensionElements>
    <Shesha:serviceTaskSettings>
      <Shesha:serviceTaskIdentifier module="Boxfusion.SaGov.Submissions" name="Boxfusion.SaGov.Submissions.Application.Services.Workflows.Submissions.NextSignatoryServiceTask" />
      <Shesha:serviceTaskArguments>{"variableName":"currentSignatory"}</Shesha:serviceTaskArguments>
    </Shesha:serviceTaskSettings>
  </bpmn:extensionElements>
  …
</bpmn:serviceTask>
```

### 3.5 Send task: `<Shesha:sendTaskSettings>`

Source: `SendTaskSettings.cs`, `SendTaskRecipients.cs`, `Notification*Recipient.cs`. [C]

| Child | Notes |
|---|---|
| `notificationIdentifier module name` | **Required:** runtime throws "Notification Id is not specified" (`wf/WorkflowHelper.cs:780-781`) |
| `notificationChannels/notificationChannelIdentifier` | Optional; none means default channels |
| `sendTaskNotificationData expression` | JS returning an object merged into the template data. Scope: process variables and `workflow` (`wf/Notifications/NotificationDataPreparator.cs:30-50`) |
| `sendTaskRecipients useExpression expression` | Static children: `notificationInitiatorRecipient`, `notificationPersonRecipient personId`, `notificationRoleRecipient` with `<roleIdentifier module name/>`. Expression scope adds `recipientsBuilder` with `addInitiator`, `addPerson`, `addRole`, `build` (`wf/Notifications/SendTaskRecipientsReader.cs:49-52`) |

```xml
<bpmn:sendTask id="Activity_1vmc7k5" name="Notify admin">
  <bpmn:extensionElements>
    <Shesha:sendTaskSettings>
      <Shesha:notificationIdentifier module="My.Module" name="my-notification" />
      <Shesha:notificationChannels>
        <Shesha:notificationChannelIdentifier module="Shesha" name="Email" />
      </Shesha:notificationChannels>
      <Shesha:sendTaskNotificationData expression="return { wfName: workflow.getWorkflowName() };" />
      <Shesha:sendTaskRecipients useExpression="false" expression="">
        <Shesha:notificationInitiatorRecipient uid="sYCpIcN5hU-O6PNAhqJiL" recipientTypeUid="initiator" />
      </Shesha:sendTaskRecipients>
    </Shesha:sendTaskSettings>
  </bpmn:extensionElements>
</bpmn:sendTask>
```

Source of the example: `defs/…test-send-task.json`.

### 3.6 Script task: `<Shesha:scriptTaskSettings><Shesha:javaScript>…</Shesha:javaScript></Shesha:scriptTaskSettings>`

- Engine tag `"JavaScript"` (case-insensitive); the designer writes `javaScript` (`engine/Elements/Processes/Scripts/Javascript.cs:9`, `ScriptTask.cs:15-24`). [C]
- The script runs in Jint (`wf/WorkflowHelper.cs:476-483, 915-937`; `engine/JavaScript/JintHelper.cs:31-44`). [C]

In scope:
- every process variable, as globals
- `workflow`: the workflow instance entity, plus C# extension methods for its type
- `workflowPath`: per-alias stats with `isCompleted`, `isActive`, `decisionTaken` (the decision alias), `activatedOn` and similar
- `execution.setVariable(name, value)`: writes a process variable (`wf/JavaScript/Utils/IExecutionBridge.cs`)
- `console`

Null-propagating member access is enabled (`NullPropagationReferenceResolver`). [C]

```xml
<bpmn:scriptTask id="Activity_0f1cwn7" name="Check Response">
  <bpmn:extensionElements>
    <Shesha:scriptTaskSettings>
      <Shesha:javaScript>const ok = workflowPath.approveAction.isCompleted &amp;&amp; workflowPath.approveAction.decisionTaken === 'approve';
execution.setVariable("approverApproved", ok)</Shesha:javaScript>
    </Shesha:scriptTaskSettings>
  </bpmn:extensionElements>
  …
</bpmn:scriptTask>
```

### 3.7 Message boundary event: `<Shesha:messageEventSettings>`

The settings sit inside the `messageEventDefinition` extensionElements (`MessageEventSettings.cs`). [C]

| Attribute | Meaning |
|---|---|
| `name` | Message name |
| `nameUseExpression` | Use a JS expression for the name |
| `nameExpression` | JS returning the name |

- The message is fired from C# by `EmitMessageAsync(instanceId, name, …)`.
- Delivery fires **every** subscription of the instance with that name (`wf/WorkflowHelper.cs:2564-2595`, loop over `subscriptions`). With `nameUseExpression="true"` the name is evaluated per execution (`wf/WorkflowHelper.cs:1000-1007`), which is how a multi-instance scope correlates a message to one item. [C]
- No `bpmn:message` element is required. [C]

```xml
<bpmn:boundaryEvent id="Event_0madite" cancelActivity="false" attachedToRef="Activity_0rp63qg">
  <bpmn:outgoing>Flow_0mwandm</bpmn:outgoing>
  <bpmn:messageEventDefinition id="MessageEventDefinition_0hskea8">
    <bpmn:extensionElements>
      <Shesha:messageEventSettings name="referralAdded" nameUseExpression="false" nameExpression="" />
    </bpmn:extensionElements>
  </bpmn:messageEventDefinition>
</bpmn:boundaryEvent>
```

### 3.8 Timer events

Source: `designer/element-editors/timer/index.tsx:45-75`, `wf/WorkflowHelper.cs:1032-1111`. [C]

There are three modes:
1. **Duration:** `<bpmn:timeDuration xsi:type="bpmn:tFormalExpression">P1D</bpmn:timeDuration>`. This needs `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"` on definitions.
2. **Date:** `<bpmn:timeDate xsi:type="bpmn:tFormalExpression">…</bpmn:timeDate>`.
3. **Calculator:** `<Shesha:timerEventSettings>` inside the timerEventDefinition extensionElements, with `<Shesha:timeCalculatorIdentifier module name/>` (a C# `ITimerEventCalculator<>` class) and optional `<Shesha:timeCalculatorArguments>{json}</…>`.

`timeCycle` is not parsed: no class exists. [C]

```xml
<bpmn:boundaryEvent id="Event_03qu82s" name="boundary timer" cancelActivity="false" attachedToRef="Activity_01sk4cq">
  <bpmn:outgoing>Flow_06utots</bpmn:outgoing>
  <bpmn:timerEventDefinition id="TimerEventDefinition_1lef14w">
    <bpmn:timeDuration xsi:type="bpmn:tFormalExpression">P1D</bpmn:timeDuration>
  </bpmn:timerEventDefinition>
</bpmn:boundaryEvent>
```

### 3.9 Multi-instance: `<Shesha:multiInstanceSettings>`

Placed inside `bpmn:multiInstanceLoopCharacteristics/extensionElements` (`MultiInstanceSettings.cs`, `engine/State/MultiInstanceActivityInstance.cs:85-163`). [C]

| Attribute | Meaning |
|---|---|
| `inputCollection` | JS returning an array, one instance per item |
| `inputElement` | Variable name holding the current item |
| `completionCondition` | JS. Scope: process variables plus `activityStatistics` (`numberOfInstances` and related counts). An early `true` terminates the remaining instances. |

- Instance ids are `item_0`, `item_1`, …
- Pair multi-instance with `explicitUidExpression` on user tasks inside the instance, as production does. [C]

```xml
<bpmn:subProcess id="Activity_1krpjko" name="Approver and Referrals">
  <bpmn:incoming>Flow_1pjtaxi</bpmn:incoming><bpmn:outgoing>Flow_0vl5dvr</bpmn:outgoing>
  <bpmn:multiInstanceLoopCharacteristics>   <!-- add isSequential="true" for sequential -->
    <bpmn:extensionElements>
      <Shesha:multiInstanceSettings inputCollection="return workflow.getReferrals(currentApproverId)" inputElement="referralItem" completionCondition="return Boolean(approverApproved)" />
    </bpmn:extensionElements>
  </bpmn:multiInstanceLoopCharacteristics>
  …
</bpmn:subProcess>
```

### 3.10 Sequence flow: `<Shesha:sequenceFlowSettings>`

See section 4. Attributes: `transitionCondition`, `transitionConditionType`, `transitionConditionJsExpression`, `updateStatus`, `newStatus` (`SequenceFlowSettings.cs:13-21`). [C]

---

## 4. Conditions

### 4.1 Where conditions are evaluated

**Only on gateway outgoing flows.** [C]
- **User task:** `SkipOutgoingConditions => true`. Every non-default outgoing flow is taken unconditionally (`engine/State/UserTaskInstance.cs:17`, `ActivityInstance.cs:83-107`).
- **Service, script, send tasks and sub-process:** leave through `TaskInstanceBase.LeaveAsync`, which takes **all** outgoing flows (`engine/State/TaskInstanceBase.cs:105`, `ProcessPath.cs:301-305`).

Consequences:
- Two outgoing flows on a task create a parallel fork.
- Decision routing must always be `userTask → (optional service/script tasks) → exclusiveGateway`.
- The `lastDecision` process variable survives intervening tasks, as main-process-v1 shows: Signatory Action → Cancel Active Referrals → `Gateway_0kkc8u3`. [C]

### 4.2 Condition types

| `transitionConditionType` | Field used | Evaluation |
|---|---|---|
| absent or `jsonLogic` (anything other than `javascript`) | `transitionCondition`: JSON Logic string, XML-escaped (`&#34;`) | `IJsonLogic2LinqConverter.EvaluatePredicate` over a model with exactly two members: `Workflow` (the typed instance) and `LastUserDecision` (`wf/WorkflowHelper.cs:821-842`; `wf/Runtime/TransitionConditionEvaluationModel.cs`). Vars are camelCase paths, e.g. `{"var":"lastUserDecision"}`, `{"var":"workflow.model.submissionType.enableFileReferenceStep"}`. **Process variables are not visible to jsonLogic.** [C] Camel-casing comes from the converter. [I] |
| `javascript` (lower case; `SequenceFlowSettings.cs:14-17`) | `transitionConditionJsExpression` | Jint, must return a boolean. Scope: all process variables, `workflow`, `workflowPath`. No `execution` (`wf/WorkflowHelper.cs:965-966`). [C] |

Production usage [C]:
- 122 jsonLogic and 102 javascript conditions.
- jsonLogic is used almost only for `lastUserDecision == <uid>`, sometimes OR-combined, plus simple `workflow.*` checks.
- javascript is used for process-variable checks such as `return Boolean(currentSignatory && …)`.

Designer output always writes all three attributes plus `updateStatus="false"`, with `transitionConditionJsExpression=""` on jsonLogic flows. [C]

```xml
<bpmn:sequenceFlow id="Flow_1dclnsb" name="declined" sourceRef="Gateway_0kkc8u3" targetRef="Activity_1cmpsub">
  <bpmn:extensionElements>
    <Shesha:sequenceFlowSettings transitionCondition="{&#34;and&#34;:[{&#34;==&#34;:[{&#34;var&#34;:&#34;lastUserDecision&#34;},&#34;BYPoGdJmTCxXBH0bnXnh2&#34;]}]}" transitionConditionType="jsonLogic" transitionConditionJsExpression="" updateStatus="false" />
  </bpmn:extensionElements>
</bpmn:sequenceFlow>
<bpmn:sequenceFlow id="Flow_1g7v5ek" name="signatory exists" sourceRef="Gateway_09etaqm" targetRef="Activity_0rp63qg">
  <bpmn:extensionElements>
    <Shesha:sequenceFlowSettings transitionConditionType="javascript" transitionConditionJsExpression="return Boolean(currentSignatory &#38;&#38; !currentSignatory?.hasPreviousApproverDeclined);" updateStatus="false" />
  </bpmn:extensionElements>
</bpmn:sequenceFlow>
```

### 4.3 Exclusive gateway semantics

Source: `engine/Elements/Processes/Gateways/ExclusiveGateway.cs:20-45`; `wf/WorkflowHelper.cs:953-972`. [C]

1. Outgoing flows are walked in the order of the gateway's `<bpmn:outgoing>` children. The first valid flow wins.
2. The `default` flow (gateway `default="Flow_x"` attribute) is skipped during evaluation and used only if nothing matched.
3. A flow **without** `sequenceFlowSettings`, or with an empty condition, evaluates to **false**. The only exception: when it is the gateway's single outgoing flow, it passes (`ConditionIsEmpty`).
4. If nothing matches and there is no default, the gateway is failed. The error is logged, not thrown, so the token is stuck silently (`engine/State/ExclusiveGatewayInstance.cs:36-50`; `wf/WorkflowHelper.cs:511-516` logs only).

**Generator rule:** every branching exclusive gateway must mark its "else" branch with `default=`. Unconditioned non-default branches are dead. [C]

Example: `defs/…test-manual-loops`, `Gateway_11vtc80` → `Flow_0lfxhys` has no settings and no default. On the decline path that flow can never be taken; the fixture only tests the approve path (`tests/WorkflowTestBase.cs:2497-2553`). [C]

Bug note: `ConditionIsEmpty` tests `JsonLogic && empty JsExpression`, so any jsonLogic flow counts as "empty" (`engine/Elements/Processes/SequenceFlow.cs:55-62`). This matters only for single-outflow gateways. [C]

### 4.4 Other gateways

- **Inclusive:** all valid non-default flows, else the default; none and no default fails the gateway (`InclusiveGateway.cs:16-37`). [C]
- **Parallel:** conditions are ignored (`ParallelGatewayInstance` `SkipOutgoingConditions => true`). [C]
- **`updateStatus` / `newStatus`:** when a flow with `updateStatus="true"` is traversed, `WorkflowInstance.SubStatus = newStatus` (`wf/WorkflowHelper.cs:974-991`). This works on any flow, not only gateway flows. It appears only in fixtures (`test-substatus-update*`). Production sets status through service tasks instead (`UpdateStatusServiceTask`). [C]

### 4.5 Variables

| Variable | Set by | Visible to jsonLogic? |
|---|---|---|
| `lastDecision` | Completing a user task or start event sets it to the chosen decision `uid` (`wf/BpmnConstants.cs`; `wf/WorkflowHelper.cs:334`; `wf/DomainServices/ProcessDomainService.cs:205`) | Exposed as `lastUserDecision` (`wf/WorkflowHelper.cs:836`) |
| `workflowInstanceId` | Runtime constant | — |
| Variables set by service tasks (`context.Pvc[...]`), script tasks (`execution.setVariable`) or `inputElement` | As named | JS only |

Production examples of service-task variables: `currentSignatory`, `aliasValue`, `originatorId`. Variables are globals in JS (`foreach FullKeys → engine.SetValue`).

### 4.6 Decision uids

- Generated in the designer by `nanoid()` with the default size: **21 characters, alphabet `A-Za-z0-9_-`** (`designer/user-task/decisions/editor.tsx:22`). Assignee and recipient uids are generated the same way (`designer/user-task/assignees/valueEditor.tsx:21`, `designer/element-editors/send-task/recipients/notificationRecipientsEditor.tsx:21`). [C]
- Census: 382 of 395 decision uids and 130 of 130 assignee uids are 21 characters. The exceptions are GPOtp hand-written words. [C]
- Uids are referenced only by value in `{"var":"lastUserDecision"}` comparisons.
- Uids must be unique within the task (deploy upserts by uid). Unique across the workflow is the safe choice. [I]

---

## 5. Engine send-back compared with manual loops

### 5.1 Built-in send-back (runtime) [C]

**API and runtime**
- API: `POST /api/services/SheshaWorkflow/Process/SendBackUserTask` (`wf/AppServices/Processes/ProcessAppService.cs:829-868`). It requires `TargetUserTaskId` (a `WorkflowTask` id) and `Comments`.
- `WorkflowHelper.SendBackUserTaskAsync` builds a `SendBackUserTaskResponse { TargetUserTaskId, Decision="Send Back" }` and resumes the current task (`wf/WorkflowHelper.cs:2408-2440`).
- In the engine, `UserTaskInstance.LeaveAsync` sees `ISendBackUserTaskResponse` and jumps the token **directly to the target activity id**. It ignores the BPMN flows and gateways (`engine/State/UserTaskInstance.cs:69-76`).
- `subStatusOnSendBackToThisTask` (on the **target** task) is then applied to the instance and log item (`wf/WorkflowHelper.cs:2442-2466`).
- The comment is posted as a workflow message.

**Who sees the button.** `CanSendBack` is true when the current task has `allowSendBackByAssignee=true` **and** at least one completed user task in the instance has `AllowSendBackToThisTask` (`ProcessAppService.cs:395-401`).

**Valid targets.** Any completed user task whose `allowSendBackToThisTask` is true, which is the **default**. [C] Target selection UI is outside this package. [U]

**Settings that do nothing.** `allowSendBackToTasks`, `allowSendBackToPreviousTask` and `sendBackToLastActor` are stored on deploy but never used, so there is no restriction to specific targets. [C]

**Resubmit interaction**
- The send-back target is not persisted. On resubmit a `SentBack` log item is replayed as a normal response with the stored `DecisionUid`, which is null for send-backs (`wf/WorkflowHelper.cs:1644-1672`).
- The replayed path therefore follows normal flow routing, not the jump. [I] A user task with a null decision then hits the "DecisionUid is required" check only for live completion, not replay. Behaviour under resubmit is uncertain. [U]

**Fixture**

`test-user-task-send-back` (`tests/Workflow/WorkflowDefinitions/UserTaskWorkflow.cs`):

```
User Task → Supervisor Approve → XOR(default → End, reject → User Task)
```

- No task sets `allowSendBackByAssignee="true"`.
- The engine send-back is exercised by calling `SendBackUserTaskAsync` directly in `UserTask_ShouldSupportGenericSendBack_Async` (`tests/WorkflowTestBase.cs:586-640`).
- The same fixture also tests a manual reject loop (`tests/WorkflowTestBase.cs:536-572`).
- `test-draft-on-user-task` tests send-back to a draft task (`tests/WorkflowTestBase.cs:2416-2450`).

### 5.2 Manual loop: SaGov Submissions main-process-v1 [C]

Source: `defs/pd-approvals__Boxfusion.SaGov.Submissions__workflow-definition__submission-wf-definition-main-process-v1.json`.

```
Start(Draft) → [svc] Add Tasks to Progress Indicators → XOR …
  → [svc] Get Next Signatory (NextSignatoryServiceTask, args {"variableName":"currentSignatory"})  ◄── loop target (6 incoming flows)
  → XOR Gateway_09etaqm: "signatory exists" (js) → Signatory Action | "no signatory left" (js) → Complete Submission
Signatory Action (userTask, explicitUidExpression=currentSignatory.id, assignees by expression, 12 decisions incl. sendBack/withdraw/decline)
  → [svc] Cancel Active Referrals → XOR Gateway_0kkc8u3 on lastUserDecision:
      approved|recommend|support|… → Get Next Signatory     (loop)
      send to signatory first     → Get Next Signatory
      declined                    → Complete Submission
      send back                   → [svc] Update Execution Log (UpdateExecutionLogServiceTask)
                                      → XOR Gateway_0l3j79j (js on aliasValue):
                                          aliasValue in {draft, compileDraft} → Compile Draft (initiator) → Get Next Signatory
                                          else                                → Get Next Signatory
```

What `UpdateExecutionLogServiceTask` does [C]:
- Marks the current log item `SentBack`.
- Finds the routing item the decision targets and sets `Pvc["aliasValue"]` to that task's alias.
- For draft targets, sets `Pvc["originatorId"]` and deletes duplicate draft tasks.
- Skips the DB side effects on resubmit.

Source: `pd-approvals/backend/src/Module/Shesha.Approvals.Application/Workflows/Approvals/UpdateExecutionLogServiceTaskBase.cs:52-90`.

`NextSignatoryServiceTask` recomputes `currentSignatory` from the routing table each time, so "send back to signatory" works by re-reading routing state, not by graph jumps. [C]

`Shesha.Memos` memo-referrals uses the identical pattern: `UpdateExecutionLogServiceTask` → `aliasValue` → Compile Draft or Get Next Approver. [C]

### 5.3 test-manual-loops and test-resubmit [C]

**test-manual-loops** (`WorkflowDefinitionWithRouting`, `DynamicRoutingWorkflow.cs`):

```
[svc] Get next signatory (variableName currentSignatory)
  → XOR(default → All Approved; js Boolean(currentSignatory) → sub-process "Signatory response")
```

- The sub-process routes by `currentSignatory.actionType` to Recommend or Approve, both with `explicitUidExpression` = signatory id.
- A script task sets `signatoryApproved` from `workflowPath.<alias>.decisionTaken`.
- After the sub-process: XOR → (`signatoryApproved` → back to Get next signatory) or Someone Declined.
- This is the canonical loop: service task computes the next actor, gateway, then loop back to the service task.

**test-resubmit:** a linear workflow with an XOR on `lastUserDecision` and a default branch. It exercises `ResubmitWorkflowAsync`, which replays a fresh run of the schema and auto-completes previously completed tasks using their stored decisions (`wf/WorkflowHelper.cs:1594-1616, 2599-2630`; options in `wf/Models/ResubmitOptions.cs`).

Implications of resubmit [C]:
- Loops must be deterministic from stored decisions and service-task results.
- `explicitUidExpression` makes repeated tasks matchable.
- Service tasks can be skipped on resubmit (`TreatServiceTasksAsCompleted`).

### 5.4 Choosing between them (evidence-based)

**Use the built-in send-back** (`allowSendBackByAssignee="true"` on the sender, `allowSendBackToThisTask` true on targets, optional `subStatusOnSendBackToThisTask`) when all of these hold:
- the user should pick any earlier completed step ad hoc
- no business data or routing state must change
- the graph should stay simple
- resubmit fidelity is not critical

Production uses it on Memos tasks (`allowSendBackByAssignee="true"` in memo-referrals). [C]

**Use a manual loop** (a sendBack decision → XOR on `lastUserDecision` → optional state-fixing service task → flow back to an earlier task or "next actor" service task) when any of these hold:
- the loop must update domain or routing state, as in Submissions and Memos
- the target depends on data (`aliasValue`)
- the loop target is a computed actor, not a fixed task
- behaviour must survive resubmit (decisions replay, jumps are not persisted)
- reporting needs an explicit decision and outcome

Every production approval workflow with a "Send Back" decision uses this pattern, and most set `allowSendBackByAssignee="false"`. [C]

Always set `allowSendBackToThisTask="false"` on tasks that must never be re-targeted, because the default is true. Production does this on Filing and File Reference. [C]

---

## 6. Service tasks in code

**Base types** (`wf/Tasks/ServiceTask.cs`, `wf/Tasks/ServiceTaskExecutionContext.cs`, `engine/Interfaces/IServiceTaskImplementation.cs`) [C]:
- `ServiceTask<TWorkflowInstance>`: `Run(ServiceTaskExecutionContext<TWf> ctx)`.
- `AsyncServiceTask<TWorkflowInstance>`: `RunAsync`, executed via `AsyncHelper.RunSync`.
- `ServiceTask<TWf, TArguments>` and `AsyncServiceTask<TWf, TArguments>`, where `TArguments : class, new()`.
- `ctx.WorkflowInstance`: the instance, refreshed and unproxied. It must be assignable to `TWf`, or activation fails (`wf/WorkflowHelper.cs:563-576`).
- `ctx.Pvc`: read/write process variables.
- `ctx.IsResubmit`.
- `ctx.Arguments`: Newtonsoft-deserialized from `<Shesha:serviceTaskArguments>` JSON (`wf/WorkflowHelper.cs:578-592`). Property names are matched case-insensitively. [I]

**Registration and identity** [C]
- The class must be public, non-abstract, non-generic and IoC-registered (`ITransientDependency`).
- `ServiceTaskBootstrapper` catalogues it with `Name = t.FullName` and its module (`wf/Bootstrappers/ServiceTaskBootstrapper.cs:31-60`).
- `[ArgumentsForm("form-name")]` attaches a designer arguments form (`NextSignatoryServiceTask.cs`).

**Side effects** [C]
- Write variables with `ctx.Pvc["name"] = value`.
- Status is set by repository updates on `ctx.WorkflowInstance`, for example `workflow.SubStatus = …; await repo.UpdateAsync(workflow)` (`GetNextApproverServiceTaskBase.cs:120-133`).
- Exceptions propagate and fail the whole operation; no error boundary exists.

**Examples (pd-approvals)** [C]
- **`NextSignatoryServiceTask`** (`Boxfusion.SaGov.Submissions.Application/Services/Workflows/Submissions/NextSignatoryServiceTask.cs`).
  - Subclasses `GetNextApproverServiceTaskBase<SubmissionWorkflow, …>`, which is `AsyncServiceTask<TWorkflow, GetNextApproverServiceTaskArgs>`.
  - Args `{ VariableName, ForceRecreate }`.
  - Writes `ctx.Pvc[VariableName] = routingItem` (a `RoutingItemDto` or null) and bumps SubStatus to Submitted (`Shesha.Approvals.Application/Workflows/Approvals/GetNextApproverServiceTaskBase.cs:58-133`).
- **`UpdateExecutionLogServiceTask`**: `UpdateExecutionLogServiceTaskBase<SubmissionWorkflow, Signatory>` with `CurrentApproverVariableName = "currentSignatory"`. Behaviour is described in 5.2.
- **`UpdateStatusServiceTask`**: `AsyncServiceTask<SubmissionWorkflow, UpdateStatusArgs>`; args `{"status":3}` in the BPMN.

**Production service-task names:** Get Next Signatory, Get Next Approver, Update Execution Log, Update Status, Update Subject, Cancel Active Referrals, Complete Submission, Add Tasks to Progress Indicators, Referrals Task. [C]

---

## 7. IDs and naming conventions (production, designer-authored)

**IDs** (census) [C]

| Element | Pattern | Count / notes |
|---|---|---|
| definitions | `Definitions_11le993` | All 61 designer files (template constant) |
| process | `Process_` + 7-char nanoid, may contain `-` or `_` | e.g. `Process_-ch-lBC`, `Process__StvJTo`. **Not** bpmn-js style |
| root start event | `StartEvent_1` | Template |
| other start events | `Event_xxxxxxx` | |
| user, service, script, send tasks and sub-processes | `Activity_[a-z0-9]{7}` | 100% |
| end, boundary, intermediate events | `Event_[a-z0-9]{7}` | |
| gateways | `Gateway_[a-z0-9]{7}` | |
| sequence flows | `Flow_[a-z0-9]{7}` | 401/401 in production |
| event definitions | `MessageEventDefinition_xxxxxxx`, `TimerEventDefinition_xxxxxxx` | |
| DI shapes / edges | `<elementId>_di` | Mostly. Exceptions: `_BPMNShape_StartEvent_2` (template), plus stale `_di` ids and `BPMNShape_…`/`BPMNEdge_…` left by bpmn-js element replacement. DI ids need not match the element id. |
| DI diagram / plane | `BPMNDiagram_1` / `BPMNPlane_1` (template) | Collapsed sub-process planes are `BPMNDiagram_xxxxxxx` / `BPMNPlane_xxxxxxx` |

The 7-character suffix is bpmn-js's lowercase base-36 random id. [I]

**Names** [C]
- **Task names:** mostly verb-noun in Title Case: "Approve Claim", "Capture Payment Details", "Compile Draft", "Get Next Signatory", "Update Execution Log". Some are role-named: "Accounting Officer", "HR Verifier", "Salary Verifier", "ICU". Occasional trailing spaces appear ("File Reference ").
- **Gateways:** unnamed. 0 of 93 production gateways have a name.
- **End events:** unnamed.
- **Start event:** `name="Draft"` when it has a form.
- **Flow labels:** lowercase or sentence case describing the condition or decision. Examples: "approved", "declined", "send back", "send back to draft?", "signatory exists", "no signatory left", "Filing enabled". A trailing "?" is common on condition checks. 152 of 401 production flows are named, mainly gateway outflows.
- **Aliases:** camelCase. Task aliases include `compileDraft`, `signatoryAction`, `fileReference`, `draft`. Decision aliases include `submit` (most common), `approve`, `sendBack`, `withdraw`, `decline`, `recommend`, `comment`.
- **Forms:**
  - Step forms are kebab-case, usually `wf-<step>` (LeaveGratuity, SundryPayment, unit tests) or `<domain>-wf-<step>-step` (Submissions), e.g. `submission-wf-signatory-action-step`.
  - Details forms are `<domain>-workflow-details` / `<x>-details`.
  - Memos uses `memo-<step>`; ExpenseClaims uses `workflow-<step>`.
  - The `wf-` prefix is a strong convention, not a rule.
  - Forms always live in the workflow's own module.
- **Modules:** dotted .NET-style names (`Boxfusion.SaGov.Submissions`, `Shesha.Memos`, `Boxfusion.LeaveGratuity`).
- **Definition names:** kebab-case (`submission-wf-definition-main-process-v1`, `leave-gratuity-process`, `expense-claim-workflow-definition`).

---

## 8. DI and designer import requirements

**Does the engine use DI?** It parses DI but does not use it for execution. [C]
- Shapes and edges are validated (Bounds required, two or more waypoints; section 1.5) and feed only the image renderer (`engine/Drawing/*`).
- No DI use exists in `Shesha.Workflow` (grep for `Diagram`).
- Malformed DI makes the schema invalid and blocks start. Missing DI does not. [C]

**Does the designer need DI?** [I] (from bpmn-js 15 import behaviour)
- The designer is a stock bpmn-js 15 Modeler importing with `importXML` (`designer/bpmn-designer-provider/index.tsx:77-91`).
- bpmn-js renders only semantic elements that have a DI shape or edge.
- An element without DI is invisible but kept on save.
- A file with no `BPMNDiagram` cannot be displayed.

A generator must therefore emit:
- one `BPMNShape` per flow node, including boundary events and the gateways
- one `BPMNEdge` per sequence flow, with at least two waypoints
- for collapsed sub-processes, a separate `BPMNDiagram/BPMNPlane bpmnElement="<subProcessId>"` holding the children's DI (the production memo-referrals file has 2 diagrams)

**Sizes in production DI** (100% consistent, designer files) [C]

| Element | Size | Extras |
|---|---|---|
| user / service / script / send task, collapsed sub-process | 100x80 | Collapsed sub-process also has `isExpanded="false"` |
| expanded sub-process | free size, e.g. 610x230 | `isExpanded="true"` |
| exclusive / parallel / inclusive gateway | 50x50 | `isMarkerVisible="true"` on exclusive |
| start, end, boundary, intermediate events | 36x36 | |

GPOtp used 110x80 tasks. Whether they render without issue is [U].

**Labels** [C]
- Tasks carry an empty `<bpmndi:BPMNLabel />`.
- Named events, named flows and gateways carry `<bpmndi:BPMNLabel><dc:Bounds …/></bpmndi:BPMNLabel>`.
- Unnamed gateways and events carry no label.
- Labels are optional for import. [I]

**Save path** [C]
- The designer exports `saveXML({ format: true })` and PUTs it to `UpdateSchema`, which auto-deploys (`designer/toolbar/saveMenu.tsx:22-28`, `designer/diagram-manager/index.tsx:38-52`).
- The designer regenerates the whole XML from its moddle model. Unknown attributes in the `Shesha` namespace that are not in `shesha-moddle.json` would probably be dropped or kept as generic `$attrs`. [I]
- Namespace prefixes are normalised by bpmn-moddle. [I]
- **Anything the generator writes must be expressible in `shesha-moddle.json`**, or a designer round-trip may lose it. [I]

**Header used by all designer files** [C] (add `xmlns:xsi` only for timer formal expressions):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:Shesha="https://shesha.io/" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_11le993" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_Ab3dE7x" isExecutable="true"> … </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Process_Ab3dE7x">
      <bpmndi:BPMNShape id="_BPMNShape_StartEvent_2" bpmnElement="StartEvent_1"><dc:Bounds x="179" y="159" width="36" height="36" /></bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Activity_0abc123_di" bpmnElement="Activity_0abc123"><dc:Bounds x="270" y="137" width="100" height="80" /><bpmndi:BPMNLabel /></bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="Flow_0xyz789_di" bpmnElement="Flow_0xyz789"><di:waypoint x="215" y="177" /><di:waypoint x="270" y="177" /></bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>
```

---

## 9. Gaps and unknowns needing a human answer

1. **GPOtp provenance.** Were the three GPOtp `ocpol-*` definitions generated outside the designer, and do they open, save and round-trip in the designer? They use non-bpmn-js ids, word decision uids and 110x80 tasks. [U]
2. **Send-back target UI.** Which client UI lists send-back targets, and does it filter by anything beyond `AllowSendBackToThisTask`? Should `allowSendBackToTasks`, `allowSendBackToPreviousTask` and `sendBackToLastActor` be emitted at all, given they are unused? [U]
3. **Send-back under resubmit.** Is engine send-back expected to survive `Resubmit`? The target is not persisted (`wf/WorkflowHelper.cs:1663-1664`). [U]
4. **Inclusive gateway joins.** Is the inclusive-join "wait for all incoming" behaviour intended (`engine/State/InclusiveGatewayInstance.cs:30-34`)? If yes, the skill should forbid partial-split inclusive joins. [U]
5. **Premature completion.** Should a root end event reached while parallel branches are active really set `Completed` (`wf/WorkflowHelper.cs:1304-1307`)? The inclusive fixture has a branch ending early. [U]
6. **Event-based gateway and intermediate message catch.** Are these intended to be supported? They currently fork or pass through. [U]
7. **jsonLogic variable naming.** Confirm the `IJsonLogic2LinqConverter` naming rules (camelCase, nested `workflow.model.*`), and whether process variables could be exposed. Today they cannot. [U]
8. **Designer round-trip.** Run a generated XML through the designer and save it, to confirm what bpmn-js adds or reorders (label bounds, `isMarkerVisible`, moddle defaults) and that nothing Shesha-specific is dropped. [U]
9. **Role and person GUIDs.** Assignee `roleId` and `personId` values are environment-specific GUIDs; production role GUID `ca483c80-…` appears in all three Submissions repos. How should a skill obtain them: per-environment lookup, or prefer expression or workflow-property assignees? [U]
10. **`requireUserInput`.** This start-event flag is deployed but has no runtime reader. Is it obsolete? [U]
11. **Engine moddle file.** `engine/moddle.json` and `engine/Extensions.xsd` describe the legacy BPMEngine `exts` namespace (`https://raw.githubusercontent.com/roger-castaldo/BPMEngine/...`), not Shesha. Confirm they can be ignored. [I] = yes, nothing Shesha uses them.
12. **Wiki update.** The wiki's supported list understates the engine (section 1.4) and should be updated by the owners. [C]

## 10. Assignment, hooks, triggers, versioning, lanes (research 2026-11-24) [C]

Prefixes: `wf/` = `Shesha.Workflow/Workflow/`, `engine/` = `Shesha.BpmnEngine/`, `fe/` = `adminportal/packages/workflow/src/components/workflow/bpmn-designer/`.

### 10.1 Classes
- `WorkflowDefinition : ConfigurationItemBase`: the BPMN is in `WorkflowSchema` (`wf/Domain/WorkflowDefinition.cs:68`, lazy). `CreateInstance()` throws by default (:31-34). Also `IsStartable` (:122), `StartPermissions` (:129) and `RefNumberGeneratorOptions` with `AssignReferenceNumber()` (:153-176).
- `WorkflowInstanceWithTypedDefinition<TWfDef>`: one type parameter (`wf/Domain/WorkflowInstance.cs:101-103`). The only virtual hook is `Init()` (:95-98). Process state is held in `WorkflowInstanceState.ProcessState` XML.
- Binding: `CreateWorkflowDefinitionDto.ClassName` (`WorkflowDefinitionAppService.cs:166-178`). The instance type comes from `CreateInstance()` (`wf/Extensions/DomainExtensions.cs:24-32`).

### 10.2 Assignment
- Static assignee types: person, role, position, initiator and workflow-property (`engine/Elements/Processes/Shesha/UserTask*Assignee.cs`).
  - Workflow-property resolves to null unless it reaches a `Person` (`UserTaskWorkflowPropertyAssignee.cs:24-36`).
  - Initiator is `SubmittedBy` (`wf/Runtime/EvaluationContext.cs:20`).
- Expression mode exposes process variables, `workflow` and `assigneesBuilder` (`wf/Assignees/UserTaskHighLevelAssigneeReader.cs:35-51`). The builder provides `AddInitiator/AddPerson/AddRole/AddPosition` (`wf/JavaScript/Utils/AssigneesBuilder.cs`).
- Ids are parsed with `ToGuidOrNull()`, so a bad or missing id is **skipped silently** (`PersonAssigneeResolver.cs:34`, `ShaRoleAssigneeResolver.cs:36`, `PositionAssigneeResolver.cs:39`).
  - Roles resolve through `ShaRoleAppointedPerson`.
  - Positions resolve through an active `PositionAppointment` (:48).
- When nobody resolves, the task is still active with zero todos (`wf/WorkflowHelper.cs:2089-2109`). The exception is an anonymous task, which gets an `AnonymousWorkflowTodoItem` (:2114-2119).
- Multiple assignees work as "any one": the first completion deletes the other todos (:2336).
- Reassign settings feed `CanReassign` only (`ProcessAppService.cs:624-660`). `ReassignUserTaskAsync` does not enforce them ("TODO: check permissions", :725). Reassigning an inactive task is `NotImplementedException` (`wf/WorkflowHelper.cs:2390-2394`).
- Delegation: there is only an interface with no implementation (`wf/Interfaces/IFilterDelegationLevelProviderByProcess.cs`).
- At start, the progress indicator resolves assignees (`wf/WorkflowHelper.cs:1340-1396`): static ones **and assignee expressions** (verified, E11). It skips multi-instance tasks, tasks with `ExplicitUidExpression`, tasks with `InclusionTrigger == TaskStart` (spec `progress.trigger: "taskStart"`), and tasks hidden from the indicator.
- Role ids differ per database, and package import creates new ids: stated in GPOtp `Boxfusion.Ocpol.Application/Workflows/OcpolReportWorkflowExtensions.cs` (role-by-name helper). [I from consumer comment]

### 10.3 Hooks around user tasks
- Completion chain:
  1. `ProcessAppService.CompleteUserTaskAsync` (:471)
  2. `ProcessDomainService.CompleteUserTaskAsync` (:209), which takes a lock and runs `DataBinding` (:188)
  3. `WorkflowHelper.ResumeUserTaskAsync` (:320-340)
  4. `CompleteUserTaskWithResponseAsync` (:691-728)
- Before completion: only `CompleteUserTaskArgs.DataBinding`. After completion: `UserTaskCompletedEventData` (:727). On assignment: `UserTaskAssignedEventData` (:2112).
- No hook was found named `OnUserTaskCompleting`, no completion-handler interface, and no "custom action" concept.
- Status and sub-status updates use HQL (:1398-1414, 985-987), so no entity events fire.
- Consumer patterns:
  - **A**, manager action → `CompleteUserTaskAsync`: pd-approvals `ApprovalWorkflowManagerBase.ProcessStepActionAsync` (~149-305), helper ~1581-1597.
  - **B**, service task → process variable → JS gateway: GPOtp `GpOtp.OcpolReports.Application/Workflows/SectionWorkflowServiceTasks.cs`.
  - **C**, form script calls `Process/UserTaskComplete`: pd-ExpenseClaims task forms in `ConfigMigrations/package20261106_0930.shaconfig`.

### 10.4 Starting
- Entry points: `ProcessAppService.StartByNameAsync` (:203), `StartByAccessorAsync` (:221) and `StartAsync` (:262), all through `StartProcessAsync` (:269-314), which checks `IsStartable` and permissions.
- `IProcessDomainService.StartByNameAsync<TDef,TInst>(identifier, prepareInstanceAsync)` (`ProcessDomainService.cs:95-151`).
- There are no built-in triggers.
- Consumer convention: commit entity changes in a `RequiresNew` unit of work before starting (GPOtp `OcpolReportManager.cs` ~190, `SectionManager.cs` ~188). Scheduled starts use `OcpolReportsDailyJobs`.

### 10.5 Conditions and JS
- Condition types are JsonLogic and JavaScript only (`engine/Model/Enums/TransitionConditionType.cs`), evaluated in `IsFlowValidAsync` (`wf/WorkflowHelper.cs:953-972`). A flow with no settings is false.
- JS globals (:915-937): process variables, `workflow`, `workflowPath`, `execution` (not for flows) and `console`.
- Static extension methods on the workflow-instance type are registered into Jint (`engine/JavaScript/JintHelper.cs:24-29`).
- Time calculators: `TimerEventCalculator<TWI[,TArgs]>` (`wf/Events/TimerEventCalculator.cs`).
- Suspected engine bug: `SequenceFlow.ConditionIsEmpty` checks JsonLogic twice (`engine/Elements/Processes/SequenceFlow.cs:60-62`).

### 10.6 Service tasks
- Resolved by full type name plus configurable module, then from IoC (`wf/WorkflowHelper.cs:535-549`); they must be registered (`wf/Bootstrappers/ServiceTaskBootstrapper.cs:48`). Arguments are JSON deserialised into `TArgs` (:589-604).
- Errors: `OnTaskErrorAsync` rethrows (:503-509), so the start or complete call fails. There is no incident or auto-suspend.
- With `TreatServiceTasksAsCompleted`, resubmit skips them (:521-526).

### 10.7 Versioning
- `CreateNewVersionAsync` makes `VersionNo+1` as a Draft and copies the schema (`wf/DomainServices/WorkflowDefinitionManager.cs:224-245`). Going Live deploys (:67-73). Import retires the previous Live version (`wf/Distribution/DefaultWorkflowDefinitionImport.cs:163-170`).
- Instances keep an FK to their definition row (`WorkflowInstance.cs:93`), but the **schema is re-read on every step** (`wf/WorkflowHelper.cs:2236-2241`).
- `UpdateSchemaAsync` has **no status guard** and auto-deploys (`WorkflowDefinitionAppService.cs:202-219`). Deploy deletes `UserTaskConfiguration` and start-event rows whose ids left the schema (`WorkflowDefinitionManager.cs:299-310`).
- The designer allows editing only the latest Draft, and offers new versions from the latest Live or Cancelled version (`adminportal/packages/workflow/src/components/workflow/versioningHelpers.ts`).
- Generic routes (from `@shesha-io/reactjs`):
  - `POST /api/services/app/ConfigurationItem/CreateNewVersion {id}`
  - `PUT /api/services/app/ConfigurationItem/UpdateStatus {filter: JSON.stringify({in:[{var:"Id"},[ids]]}), status}`
- Migration of running instances: only `ResubmitWorkflowAsync` with `UseLatestVersionOfWorkflowDefinition`, which replays from the start (`wf/WorkflowHelper.cs:2599-2633`). Consumer example: pd-approvals `ApprovalWorkflowManagerBase.ResubmitAsync` (~1318).

### 10.8 Lanes and pools
- The engine parses `laneSet`/`lane` inside a process (`engine/Elements/Processes/LaneSet.cs`, `Lane.cs`), and nothing reads `AFlowNode.Lane`.
- `collaboration`/`participant` parse too, but start needs a single startable process (`engine/BusinessProcess.cs:584`).
- The designer is stock bpmn-js 15 and can draw lanes and pools (`fe/bpmn-designer-provider/index.tsx:61-74`). Its `getProcess` needs exactly one Process root (`fe/bpmn-utils/index.ts:482-488`), so in a collaboration the process-settings editor probably gets null. [I, code reading]
- Conclusion: pools are a technical prohibition; lanes are a house rule.

### 10.9 Tests
- Framework: `WorkflowTestBase` (DB-backed engine) in `backend/test/Shesha.Enterprise.Tests/Workflow/WorkflowTestBase.cs:42`. Its helpers are private and it is not packaged.
- Consumers:
  - schema tests: pd-approvals `Shesha.Approvals.Common.Domain.Tests` (`SubmissionMainProcessSchemaTests` reads the newest `.shaconfig`);
  - Testcontainers integration: pd-ExpenseClaims.
  - No consumer runs a workflow end to end.

### 10.10 Verified by execution (local sandbox, eReport v2, 2026-11-24) [C]

Shesha 0.43.38 / Enterprise 5.1.x. Each item was found by `walk.mjs` and then traced to source.

| # | Behaviour | Source | Rule in the skill |
|---|---|---|---|
| E1 | A CLR collection in a process variable is not a JS array: `Array.isArray(units)` is false. A gateway written that way silently took its default branch, and every unit was skipped. | Jint wraps CLR objects | shesha-engine-rules §7: use `Count` or primitives |
| E2 | Object variables are persisted only if their type is `[Serializable]`, `JObject`, `ExpandoObject`, or an array of those; otherwise they are saved as `type="Null"`. A per-item DTO without `[Serializable]` was lost, and the next completion failed with "Failed to load workflow instance state". | `State/ProcessVariableBase.cs` `GetVariableType` / `IsSerializableObject` | mark Pvc DTOs `[Serializable]` |
| E3 | After a reload, object variables are `JsonConvert.DeserializeObject` output. A top-level list comes back as a **`JArray`, which is not persistable** (only `JObject` is), so it is saved as `Null` at the **next** save. That is a second-step failure. Wrapping the list in a `[Serializable]` object works, because it reloads as a `JObject`. | `Utility.cs` (`VariableTypes.Object` → `JsonConvert.DeserializeObject`), `IsSerializableType` | wrap lists in an envelope object |
| E4 | Writes to a variable inside multi-instance scopes create per-scope copies, so a value written in one item's scope is not visible in a sibling's or the parent's copy. Nested JSON values reach expressions as Newtonsoft objects; use `String(x)` to get text. | state XML of the instance | assign from domain data through an expression helper (task-assignment §4.3) |
| E5 | When `explicitUidExpression` is set, the engine looks up an existing `WorkflowTask` **by explicit id alone**. Two tasks yielding the same value (`return unit.id;`) share one task record: the second task's todo appeared under the first task's name. | `Workflow/WorkflowHelper.cs` ~1904-1907 | validator C10 |
| E6 | **Engine defect:** `ActivityIdentifier.Equals` compares `ElementId` and `InstanceId` but ignores `ExplicitId`. Per-item instances of one task are therefore "equal", and `TriggerEventAsync`'s `SingleOrDefault` throws "Sequence contains more than one matching element" when two parallel items wait on the task. A message boundary inside a parallel multi-instance scope cannot be triggered in that state, even with per-item names (which do work: subscriptions were `referralAdded:<unit id>`). | `BpmnEngine/State/Structures.cs:113-116`; `BusinessProcess.TriggerEventAsync` | validator C9; use a separate workflow for per-item side processes; report upstream |
| E7 | A fresh database is not created by migrations on start: the app queries configuration tables first. Local databases come from the repo's `<App>.bacpac` (SqlPackage Import). After import, **dynamic CRUD needs a second boot** (404 on the first). | startup log; `ShaPermissionManager.InitializeDbPermissionsAsync` | environment-and-test-data §3 |
| E8 | Shesha 0.43.38 has no `ShaRoleAppointedPersonActions/AddToRole` (404); role appointments go through the generic CRUD. 0.43.40+ is the reverse. `UserManagement/Create` needs `typeOfAccount: {itemValue: 1}`. | `Shesha.Application` 0.43.41 decompiled; sandbox | seed.mjs handles both |
| E9 | Start-API `data: { model: { id } }` binds the instance `Model`; a workflow-property assignee (`model.capturedBy`) then resolves at the first task. | sandbox | walk scenarios start that way |
| E10 | Errors inside service tasks surface to the caller as HTTP 500 "Task execution failed … elementId". The real exception is in the host's `App_Data/Logs/App_<machine>.log`, not the console. That path is under the build output when run with `dotnet run` (`bin/Debug/net8.0/App_Data/Logs`); under Visual Studio/IIS Express it can be elsewhere, so ask the developer. | sandbox | validation-matrix: diagnose from the app log |
| E11 | **Assignee expressions run at instance start** (progress indicator), not only when the task activates. A helper that threw `UserFriendlyException("no approver")` from the expression of a later task made **every** start fail with that message, because the Model was still empty. | TravelBooking 0.43.41, local run 2026-11-29 | task-assignment §2/§4.4: helpers return empty; a guard service task fails visibly |
| E12 | A `UserFriendlyException` thrown in a service task is wrapped (`AggregateException` → `TargetInvocationException`). The caller and the portal get only "Task execution failed … (Exception has been thrown by the target of an invocation.)". The step rolls back: the previous task stays with its assignee. | TravelBooking 0.43.41 app log | backend-engineering §6: also validate in the form / pattern-A action when the message matters |
| E13 | Enum reference lists (`[ReferenceList("My.Module", "Status")]`) are registered as configuration items named **`My.Module.Status`** (module-prefixed) in module `My.Module`. `ReferenceList/GetByName?module=My.Module&name=Status` → 404; `name=My.Module.Status` → found. A process `subStatusRefList` must use the prefixed name. | TravelBooking 0.43.41 `Frwk_ConfigurationItems` + API | shesha-engine-rules §6; spec-format §1 |
| E14 | A definition whose `CreateInstance()` creates the Model (`Model = new X()`) rejects task data `{ model: { ...no id } }` with "`Model` is not allowed to be created". Task data must carry `model.id` of the instance's own Model, as the forms do. | TravelBooking 0.43.41 | walk.mjs `modelOf` + `{{model}}` |
| E15 | Dynamic CRUD verbs are strict: `Crud/Update` is PUT-only and `Crud/Create` POST-only (wrong verb → 405). A form script that POSTs to Update loses the save silently in the UI, because the API walk bypasses the form. | TravelBooking draft form v12 | forms-check.mjs script lint |
| E16 | On Shesha.Enterprise 0.43, `PositionAppointment` has **no dynamic CRUD** (404 on `/api/dynamic/Shesha.Enterprise/PositionAppointment/Crud/*`). `Position` has it. `PositionAppointment.IsActive` is computed from start/end dates (`fn_isActiveAppointment`). | local 0.43.41 | environment-and-test-data §4: seed appointments another way |
