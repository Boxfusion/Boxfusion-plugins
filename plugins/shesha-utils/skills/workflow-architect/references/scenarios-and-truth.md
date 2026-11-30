# Scenarios, source of business truth, traceability

Stage 0 (classify) and the rules that decide what the process *should* be. Most costly mistakes come from designing from the wrong source: designing from the domain model while an approved flow existed, rebuilding a workflow that only needed extending, or copying a legacy behaviour the business has since changed.

## Contents
1. The three scenarios
2. Classifying a request
3. Source of truth per scenario
4. Precedence and conflicts
5. Traceability tags and the requirement register
6. Reconciliation and the coverage gate (COV)

## 1. The three scenarios

| | **Migration** (legacy-led) | **Extension** (existing-workflow-led) | **New** (requirements-led) |
|---|---|---|---|
| Situation | A legacy module (WWF `.xaml` + C#) is moving to Shesha BPMN | A Shesha workflow exists and must change (new levels, paths, rules) | No legacy and no existing definition |
| Default stance | **Preserve legacy behaviour** unless a change is requested, approved, or forced by a technical incompatibility | **Preserve existing behaviour**; extend it, do not rebuild it | **Assume nothing**: every rule comes from a requirement or a decision |
| Business truth | legacy behaviour (XAML **and** the C# around it) + approved changes | the existing implementation as baseline + new approved requirements | approved CRS/FRS, business decisions, Process Brief |
| Analysis output | migration report ([legacy-analysis.md](legacy-analysis.md)) | gap analysis + version impact ([existing-workflow-analysis.md](existing-workflow-analysis.md), [versioning-and-impact.md](versioning-and-impact.md)) | requirement register + open questions |
| Versioning | a new definition (or a new version of a migrated draft) | **always a new version** of the existing definition; ids, decision uids, aliases and message names preserved | a new definition |

In every scenario, existing production workflows and legacy code are **evidence**, not specifications. They show what happens, not necessarily what is approved.

## 2. Classifying a request

Infer the scenario from the request and from `discover.mjs`; state it, and let the developer override it.

| Signal | Scenario |
|---|---|
| "migrate / move / port <legacy module>", a legacy repo or `.xaml` named, no Shesha definition for the process | Migration |
| "extend / add / change / fix <existing workflow>", or `discover.mjs` / `backend.mjs list` finds a definition for this class and process | Extension |
| a CRS/FRS or process description, and neither of the above exists | New |
| both a legacy process **and** an existing Shesha definition | Extension if the Shesha definition is the one in use (it is the baseline); legacy becomes supporting evidence. Ask if unclear. |

If the signals conflict or are missing, ask **one** direct question, pre-filled with what was found: "I found legacy `TravelProcess.xaml` and a Live `travel-workflow` v3. Is this an extension of v3 (recommended, it is in use) or a fresh migration from the legacy process?"

## 3. Source of truth per scenario

| Scenario | Primary | Supporting | Never authoritative on its own |
|---|---|---|---|
| Migration | legacy behaviour: XAML + helpers, controllers, event handlers and resolvers; approved changes and clarifications | legacy domain model, new domain model (structure), Process Brief/CRS if one exists | the XAML alone (most routing logic lives in C#; see legacy-analysis.md) |
| Extension | the existing BPMN (`WorkflowSchema`), its instance and definition classes, services, forms; the new approved requirements | the domain model, other definitions in the module, legacy (if the workflow was itself migrated) | an existing draft that has never run (check it with `validate.mjs`; its intent counts, its defects do not) |
| New | approved CRS/FRS, business owner decisions, Process Brief | domain model and project conventions | the domain model alone (it says what can be stored, not what should happen) |

**In every scenario:**
- Approved business rules and policies always apply.
- Developer assumptions never silently become requirements: they are `ASM` (§5) until confirmed.
- Material discrepancies between sources are listed and asked about.

## 4. Precedence and conflicts

Propose the order, let the developer change it, and record the final order in design §0. Typical order:
1. signed-off CRS or Process Brief, and explicit decisions;
2. the primary source of the scenario (§3);
3. supporting sources;
4. the domain model.

- **Rank applies to intent, not implementation.** A top-ranked source with defects (a draft definition with FAILs, a legacy decline that set "Approved") still states what the business wants. Carry its intent, rule the defect *adapted*, and tell the reviewer.
- **Conflicts are never resolved silently.** List each one: source A says X, source B says Y, recommended ruling, why.
- **A lower source may add detail a higher one omits.** For example, the domain model has a Final QA list that the brief forgot. Include it as `ASM` and confirm it.

## 5. Traceability tags and the requirement register

Every significant process decision carries one tag:

| Tag | Meaning | Implementable? |
|---|---|---|
| `REQ <ref>` | business requirement (CRS §4.2, FRS FR-12, brief §3 row 4) | yes |
| `RULE <ref>` | approved business rule or policy (delegation of authority, travel policy §3) | yes |
| `IMPL <path:line>` | existing behaviour in code (legacy helper, existing BPMN element, service task) | yes in Migration and Extension (preserve-by-default); in New only if confirmed |
| `DEC <who, date>` | explicit developer or business-owner decision in this engagement | yes |
| `ASM` | assumption awaiting confirmation | **no**: never becomes behaviour until confirmed and retagged |

**Requirement register** (transient working table during analysis; its content goes into design §0 and §15):

| Id | Statement (business words) | Tag | Source | Status (confirmed / inferred / proposed / open) | Design element(s) |
|---|---|---|---|---|---|

Distinguish clearly, in the design and in conversation:
- **confirmed** requirements;
- **inferred** requirements (derived from evidence, awaiting confirmation);
- **proposed** implementation decisions;
- **unresolved** questions;
- **technical constraints** (from the engine or framework, with an engine-evidence reference).

## 6. Reconciliation and the coverage gate (COV)

Design §0 carries one row per inventory item from every in-scope source:

| Item | Source(s) | Ruling | Reason |
|---|---|---|---|
| Take Ownership (Assign Report Owner) | existing definition (`IMPL`) | included | business flow has it |
| Ward Comments branch | legacy (`IMPL`) | excluded | `DEC` wards follow the unit chain now |
| Final QA | domain model | included | `ASM` → confirmed `DEC` |

Rulings are **included**, **adapted** (say how), **excluded** (say why) and **open** (a question). No *open* rows may remain at approval.

After generation, turn the table into `<tmp>/reconcile.json` (`{"excluded": [...], "renamed": {"<source name>": "<BPMN name>"}}`) and run the gate against the authoritative source:

```bash
node <skill>/scripts/compare.mjs <authoritative source> <generated>.bpmn --coverage --reconcile <tmp>/reconcile.json
```

Extension runs the gate twice: the existing BPMN against the new BPMN (nothing lost unless ruled), and the new requirements against the new BPMN (everything added). Migration runs it against the legacy inventory (`xaml-inventory.mjs`) or a brief transcribed from it.
