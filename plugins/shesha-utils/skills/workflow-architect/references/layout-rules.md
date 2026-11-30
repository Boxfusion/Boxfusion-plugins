# Layout rules (diagram readability is a first-class requirement)

`scripts/build.mjs` and `scripts/relayout.mjs` apply these rules deterministically.
- **Never hand-edit coordinates.** To change the picture, change the spec: flow `role`, node and flow order, or splitting a step. Then rebuild.
- Judge readability from `validate.mjs` (V checks) and the `render.mjs` PNG, not by eye alone.

## Direction and grid
- **Left to right, always.** One start event, at the far left. Ends sit at the right of their branch.
- **Columns:** longest-path layering over forward flows, so a step is always right of everything that precedes it. Loops are excluded.
- **Gaps:** 100 px between columns and 80 px between rows. These gaps are the routing gutters and label space.
- **Sizes (bpmn-js defaults, as in the designer):** task and subProcess 100×80 (subProcess grows to its content), gateway 50×50, event 36×36.

## Rows: what goes where

| Flow role | Placement |
|---|---|
| `main`: the happy path | Centre row (row 0). The first `main` outflow of a node continues the node's row. |
| `alt`: alternative continuation | Above the source row |
| `exception`: decline, reject, cancel, error | Below the source row |
| `loop`: send back, rework | Not a placement. Routed back through a channel. |
| Boundary event branch | Below the host task |

- Every non-main gateway outflow must have its role set in the spec. With no roles, everything stacks on the centre row and edges detour.
- Merge points sit on the row of their main-path predecessor.
- **Parallel branches:** the first branch stays on the row, the others go above (alt) or below (exception). The join is on the row of the split.

## Edges
- **Orthogonal only:** horizontal and vertical segments, no diagonals.
- **Preferred shapes:**
  - straight, right side to left side;
  - L from a gateway (leave top or bottom, enter the target from the left);
  - L into a join gateway (enter top or bottom);
  - Z through a column gutter;
  - U through a row gutter or an outer channel, for loops.
- **Router scoring.** An edge must not pass through a shape. Costs:

  | Item | Cost |
  |---|---|
  | crossing | 60 |
  | segment overlapping another edge | 80 |
  | bend | 6 |
  | length | per 40 px |
  | entering a task from top or bottom on a forward flow | +6 |
  | loops not coming from above, exceptions not leaving downwards | small extra |

- **Order:** forward main flows are routed first, loops last.
- Parallel edges in the same gutter are offset by 10 px. Edges converging on the same target may share their final segment (a visual merge).

## Labels
- Task names go inside the shape (bpmn-js wraps them). Keep them at most 30 characters, verb-noun: "Review Payment", "Set Status Approved".
- Gateway, event and boundary names go outside the shape, placed by collision search: below, above, above-left, and so on.
- Name exclusive gateways as questions ("Approved?", "Amount > R5m?"). Leave parallel and merge gateways unnamed.
- Edge labels only on gateway outflows, short: "Approved", "Send back", "> R5m". The placer tries both sides of each segment and narrower multi-line variants, and never overlaps a shape, a label or another edge (check V2).

## Targets (validator)
- **0** overlaps (V1, V2, V3, V6), **0** diagonal segments (V5), left-to-right (V7).
- **0** crossings (V4) by default. When the structure forces crossings (e.g. a parallel split whose join is far away while loops cross it), allow them with `--max-crossings N` **only** with a one-line justification in the generation report.
- Height not more than 1.2 × width (V7). If a design grows very tall, move side branches into an embedded subProcess, or split the process.

## When the layout is still hard to read
1. Check the roles: a decline marked `main` pulls the exception path onto the centre row.
2. Check the flow order: the first `main` outflow continues the row.
3. Add a merge gateway where several branches converge on one step.
4. Move a self-contained repeated part into a subProcess.
5. Re-render and compare. Report what changed.
