# Process design pack (Stage 3: the developer approval checkpoint)

Produce this **before any BPMN or code**. Show it in chat and offer to save it as `docs/workflows/<process>/design.md` (or `outputDir`). Fill every section, writing "None" rather than omitting one. Tag every significant statement:
- `REQ`, `RULE`, `IMPL`, `DEC` or `ASM` ([scenarios-and-truth.md](scenarios-and-truth.md) §5);
- plain words for **confirmed**, **inferred**, **proposed** (implementation decision), **open** (question) and **constraint** (framework, with an engine-evidence reference).

Mermaid is for discussion. The BPMN generated after approval is the executable definition.

```markdown
# <Process>: Process Design (v<n>, <date>), STATUS: AWAITING APPROVAL
Scenario: <Migration | Extension | New> · Mode: <Design | Generate | Implement | Modify> · Module: <M> · Definition class: <FullName> (<found | chosen | NEW via shesha-workflow>) · Definition: <name> (<new | new version of vN>)

## 0. Sources, reconciliation, version impact
- Sources in precedence order (with authority and confirmation): <...>
- Existing assets reused: <definitions, forms, service tasks, helpers, roles, messages>
- Conflicts and rulings: <source A vs B → ruling, tag>
| Item | Source(s) | Ruling (included / adapted / excluded / open) | Reason (tag) |
(no *open* rows at approval)
- Migration: link to the migration report. Extension: gap table + version impact (versioning-and-impact.md §5).

## 1. Business process overview
<purpose, trigger, outcome, scope boundaries; 3–6 sentences>

## 2. Process initiation
- Who starts it, from where (start form / entity action / manager code / scheduled job / event): <...> (tag)
- Draft step: <start-event form | first initiator task | none>
- Data required at start; how the Model is linked (`prepareInstance` / CreateInstance()): <...>

## 3. Actors and responsibilities
| Actor | Responsibility | Identified by (business words) | Tag |

## 4. Workflow activities
| # | Step (verb-noun) | Type (user / service / script / send / subprocess) | Actor | Per item? | Form / C# class | Alias | Existing id / decision uids (Extension) | Tag |
Parallel and per-item work: <multi-instance collection, element, completion; what waits for what>

## 5. Decision points and conditions
| Gateway (question) | After step | Outcome → target | Condition (decision / workflow.* / JS / backend calculation) | Default (safest branch) | Tag |
Decision tables for multi-factor rules:
| Condition A | Condition B | → Route | Tag |
Every decision of every user task is routed here or marked *handled in code* (§11).

## 6. Approval paths
<happy path(s) in business words, incl. levels and thresholds>

## 7. Rejection, send-back and resubmission
| Return path | From → to | Strategy (manual loop / engine send-back) and why | Reset or skipped on rework | Tag |

## 8. Exception handling
| Situation (withdraw, cancel, no assignee, service failure, timeout, referral, extension) | Handled by (BPMN / action endpoint / handler) | Effect | Tag |

## 9. Task assignment matrix
(task-assignment.md §6: UserTask · mechanism · rule + tag · assignee source · static/dynamic · fallback · multiple assignees · reassignment/delegation · backend needed)

## 10. User tasks and form requirements
| UserTask | Form (reuse / modify / new) | Purpose | Embeds subforms (§10a) | Shows (read-only) | Captures (editable, validation) | Conditional visibility | Decision control (buttons / radio + submit) → decision alias / endpoint | Business rules on the form |
(full spec per form in form-orchestration.md §3, delegated after approval; layout per form-conventions.md §2)

## 10a. Shared subforms
| Subform (module/name) | Sections | Mode (read-only / editable) | Used by (tasks, details view) | reuse / modify / new |
(any section on 2+ screens is a subform: form-conventions.md §1; "None" needs a reason)

## 10b. Screens beyond task forms
- Details view: <form, composed of which subforms>
- Table view(s): <form · columns · filters · table view selector lists · row action · Create New> | not in scope (DEC)
- Menu entry: <location · who sees it> | not in scope (DEC)

## 11. Required backend functionality (implementation inventory)
| Requirement | Category (custom action / trigger / condition calculation / service task / assignment resolution / message emitter / status) | Existing implementation (path) | Proposed implementation (location, pattern A/B/C) | Action (reuse / modify / create) | Delegate |
- Domain prerequisites (entities, reference-list values, roles to configure): <...> → domain-model / configuration
- Process variables: name → set by → read by

## 12. Notifications and integrations
| When | To whom | Channel / notification type | Existing? | Tag |
| Integration | Direction | When | Failure handling | Tag |

## 13. Completion
| End state | Reached when | Final status, set by | Tag |

## 14. Outstanding questions and assumptions
| # | Item | Type (open / ASM / answered → DEC who, date) | Recommended answer | Impact if wrong | Blocking? |

## 15. Requirement traceability
| Requirement / rule (id, words) | Tag + source | Design element(s) (§4/§5/§9 rows) | Test (walk path / check) |

## Diagram (Mermaid, left to right; for large processes one overview plus one diagram per stage or per-item subprocess)
```mermaid
flowchart LR
  S((Start)) --> A[Capture] --> G{Approved?}
  G -- Approve --> B[Next step]
  G -- Send back --> A
  G -- Decline --> X((Declined))
```
```

Checkpoint wording to end with:
> **Please review.** Reply **"approve"** to proceed, or list changes (e.g. "add CFO approval above R5m"). Nothing is generated or implemented until you approve this design. Open items in §14 marked blocking must be answered first.

On change requests: update the design, bump the version, show a short "Changes in v<n>" list, and ask again.
