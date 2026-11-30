# Implementation report (Stage 6)

Present after validation, and save it next to the design (`docs/workflows/<process>/report.md` or `outputDir`). Paste real output. Never summarise checks that did not run. Sections not applicable to the mode say "n/a (mode)".

```markdown
# <Process>: Implementation Report (<date>)

## 1. Scenario and scope
Scenario · mode · module · definition (name, version, id on the local backend) · branch/worktree · what is in and out of scope.

## 2. Business requirements and traceability
| Requirement / rule | Tag + source | Implemented by (BPMN element / class / form) | Verified by (check / walk path) |
Assumptions still open (ASM): none implemented | list.

## 3. Process design
Link to the approved design (version and approval date) + the Mermaid diagram + the rendered BPMN PNG.

## 4. BPMN and WorkflowSchema
File, element/flow counts, where it is deployed (local backend id, status), how to distribute (export package after publish). Version impact (Extension): version-diff summary and instance plan.

## 5. Workflow definition and instance
Classes (existing / new, via shesha-workflow), CreateInstance behaviour, Model.

## 6. Custom workflow actions
| Action | Pattern (A/B/C) | Location | Order (validate → update → complete) | Tests |

## 7. Triggers and event handlers
| Trigger / handler | Event | Location | Guard (no double start) |

## 8. Condition calculations
| Condition | Mechanism (jsonLogic / JS / service-task variable / expression helper) | Location |

## 9. Service tasks
| Class | Args | Reused / new | IsResubmit handling | Error behaviour |

## 10. Task assignment matrix
(final matrix; fallbacks; assignments.mjs output)

## 11. Forms
| UserTask | Form | Created / modified (version) / reused | Delegated to | Auditor verdict |

## 12. Supporting services and integrations
App services, notifications (types/templates), integrations, domain prerequisites delivered (entities, reference lists, roles).

## 13. Tests performed and results
```text
<validate.mjs> <render.mjs> <compare.mjs --coverage> <assignments.mjs> <forms-check.mjs> <version-diff.mjs>
<dotnet build> <repository tests> <walk.mjs>
```
| Check | Result | Not run (why) |
Seeded test data (wa-test- records) and walk instance ids.

## 14. Outstanding assumptions and limitations
Framework limitations that affect this workflow (e.g. reassignment not enforced, no delegation), placeholders, TODOs.

## 15. Risks and follow-up work
Running instances, configuration still to be created per environment (roles by name), items needing business sign-off.
```
