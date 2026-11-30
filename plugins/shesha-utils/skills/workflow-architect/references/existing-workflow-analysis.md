# Existing workflow analysis (Extension scenario, Review mode)

The existing implementation is the baseline: understand all of it before proposing changes, and extend it rather than rebuild it.

## Contents
1. Collect the baseline
2. Read the behaviour
3. Gap analysis (template)
4. Regression risks
5. Review-mode report

## 1. Collect the baseline

| What | How |
|---|---|
| Definition versions, Live id, running instances | `backend.mjs versions` / `instances` (local backend), or the config packages (`discover.mjs`) |
| Live schema | config package JSON (`WorkflowSchema`), or `backend.mjs list --json` then `Get` |
| Structure and defects | `inventory.mjs <schema>`, `validate.mjs <schema>`, `render.mjs <schema> --png` |
| Assignment | `assignments.mjs <schema>` |
| Classes | `discover.mjs`: definition and instance classes, `Model`, `CreateInstance()` |
| Code around it | `discover.mjs`: <ul><li>service tasks (args, `IsResubmit`)</li><li>app-service actions and managers (pattern A)</li><li>process-variable writers (pattern B)</li><li>completing forms (pattern C)</li><li>message emitters</li><li>expression helpers</li><li>event handlers</li><li>start calls and jobs</li><li>tests</li></ul> |
| Forms per task | `forms-check.mjs <schema>`; read each task form's actions (which endpoint or decision it calls) |
| Domain | the `Model` entity, its relationships and status reference lists |

## 2. Read the behaviour

For each user task, record:
- actor and assignment rule;
- form and actions;
- decisions and where each one goes;
- what runs before completion (pattern A endpoint), and what runs after it (service tasks, handlers);
- statuses set, notifications, SLA.

For each gateway, record the condition in business words. Existing defects (validator FAILs, unrouted decisions, TODO assignees, missing classes) are findings. They are reported, not preserved as behaviour, unless the developer says the defect is relied on.

## 3. Gap analysis (template)

| # | Existing functionality | Target requirement (tag) | Gap | Action (retain / modify / extend / replace / remove) | BPMN change | Backend change | Form change | Impact on running instances |
|---|---|---|---|---|---|---|---|---|
| 1 | Manager Approval (role "Managers") | Supervisor → HOD → Finance validation `REQ CRS 3.2` | levels missing | extend | insert 3 tasks after Submit; keep `managerApproval` id for Supervisor | HOD resolver (extension method) | 2 new task forms; reuse the approval form | none if the existing ids are kept; new levels apply to new instances only |

Rules:
- **retain** is the default. **replace** and **remove** need a `DEC` or a technical reason, and approval.
- Each row cites the requirement it serves.
- The "impact on running instances" column is filled from `version-diff.mjs` ([versioning-and-impact.md](versioning-and-impact.md)).

## 4. Regression risks

List and test these:
- existing decision paths still route as before (`walk.mjs` paths built from the baseline inventory);
- the existing completion actions (pattern A endpoints, completing form scripts) still find their decision uids and aliases;
- message emitters still match;
- service tasks keep their argument shape;
- reports or queries keyed on task aliases or statuses;
- existing tests still pass.

## 5. Review-mode report

```markdown
# Review: <module/name> v<n> (<date>)
## Summary (one paragraph, business terms)
## Findings
| # | Area (business logic / BPMN structure / layout / backend / assignment / forms / framework compatibility / runtime / regression) | Finding | Evidence (check id, path:line) | Severity | Recommendation |
## Checks executed
<validate / render / assignments / forms-check / version-diff output>
## Not checked (and why)
```

Review mode changes nothing.
