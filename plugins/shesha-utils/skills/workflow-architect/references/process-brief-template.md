# Process Brief template (the statement of business intent)

A Process Brief is the business-owned description of a process: plain language, no BPMN, no element ids. It replaces flowcharts as the record of intent. Business analysts, product owners or the developer write and sign it off; the skill drafts it on request.

- **Where it lives:** wherever the team reviews documents: the project wiki (Azure DevOps wiki renders Mermaid in `::: mermaid` blocks) or the repo (`docs/processes/<process>.md`, fenced ```` ```mermaid ```` blocks). Ask; never assume.
- **It is not the workflow definition.** The BPMN in `WorkflowSchema` stays the only executable artefact. The brief is input, and `compare.mjs --coverage` checks the BPMN against it.
- **Machine-readable by convention:** `scripts/inventory.mjs` reads the four tables below by heading and column name. Keep the headings (numbering optional) and the column names; add columns freely.
- **Drafting a brief for someone else:** fill what the sources say, mark every row's origin in *Source* (`CRS §4.2`, `legacy ReportProcess.xaml`, `existing definition`, `workshop 2026-11-03`, `inferred`), and put every unknown in §11. Never invent a rule to fill a gap.

## Template

```markdown
# <Process name>: Process Brief (v<n>, <date>) — STATUS: DRAFT | IN REVIEW | SIGNED OFF (<who>, <date>)

## 1. Purpose
<What the process achieves, what starts it, what "done" means. 2–4 sentences.>

## 2. Actors
| Actor | How the person is chosen | Source |
|---|---|---|
| Unit administrator | the administrator configured on the unit | domain model |

## 3. Steps
| # | Step | Kind | Who | What they do | Per | Notes | Source |
|---|---|---|---|---|---|---|---|
| 1 | Capture Report | person | Report capturer | completes the report and selects units | | | CRS §3.1 |
| 2 | Update Subject | system | | sets the item's subject from its details | | | existing definition |
| 3 | Prepare Unit Comment | person | Report owner | writes the unit's comment | each selected unit (parallel) | | Lucid export |

*Kind* is `person` or `system` (automatic: status updates, notifications, calculations). *Per* is empty for once-per-process steps; otherwise what the step repeats for and whether in parallel or one after another.

## 4. Decisions
One row per outcome of a step. "Goes to" is a step from §3, an end state from §9, "back to <step>", or "(branch ends)" for the last step of a side task started by a §7 event.
| Step | Outcome | Condition (optional) | Goes to | What changes | Source |
|---|---|---|---|---|---|
| Review Unit Comment | Approve | | QA Unit Comment | | |
| Review Unit Comment | Send Back | | back to Prepare Unit Comment | unit status → In Progress | |
| Validate Virement | Valid | amount > R500 000 | CFO Approval | | CRS BR-3 |

## 5. Rules and conditions
<Thresholds, skips and eligibility, e.g. "supervisor review only when the unit requires it", "over R5m goes to the CFO".>

## 6. Parallel work
<What happens at the same time, what it is per (each unit, each signatory), and what waits for what.>

## 7. Events during a step
Things that can happen while a step is open without completing it: referral, extension request, reminder, cancellation.
| Event | During step | What happens | Then (step) | Source |
|---|---|---|---|---|
| Referral for input | Prepare Unit Comment | the colleague comments; the owner keeps the step | Comment on Referral | |
| Reminder | Prepare Unit Comment | after 3 working days, remind the owner | | |

*Then* names the §3 step the event starts (side-task steps are listed in §3 too), or is empty.

## 8. Statuses
| Status | Set when |
|---|---|

## 9. End states
| End state | Reached when | Final status |
|---|---|---|
| Closed | approver approves | Closed |

## 10. Deadlines and reminders
<Due dates per step, who is reminded, what happens on breach.>

## 11. Out of scope and open questions
| # | Item | Owner | Status |
|---|---|---|---|

## Diagram
<Mermaid flowchart LR matching §3, §4 and §7. The tables win if they disagree.>
```

## Review checklist (before sign-off)
- Every step in §3 has at least one row in §4, except the last steps before an end state.
- Every "Goes to" names a §3 step, a §9 end state or "(branch ends)" (side tasks only).
- Every return ("back to …") says what changes on return.
- §7 lists every action available while a step is open (refer, extend, withdraw, cancel).
- Every end state has a final status.
- Nothing in §11 blocks the design; blocking items are resolved first.
