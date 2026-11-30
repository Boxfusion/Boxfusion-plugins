// Deterministic left-to-right layered layout with scored orthogonal edge routing and collision-aware labels.
// Rules: references/layout-rules.md. Never hand-place coordinates; change the spec (roles/order) instead.

export const SIZE = { task: { w: 100, h: 80 }, gateway: { w: 50, h: 50 }, event: { w: 36, h: 36 } };
const GAP_X = 100;     // horizontal gap between columns (routing gutter + edge labels)
const GAP_Y = 80;      // vertical gap between rows (routing gutter + labels)
const CH = 22;         // spacing between outer loop channels
const LANE = 10;       // offset between parallel edges sharing a gutter
const PAD = 40;        // subprocess inner padding
const ORIGIN = { x: 160, y: 80 };

const isTask = t => /Task$/.test(t);
const isGw = t => /Gateway$/.test(t);

function sizeOf(n) {
  if (n.type === 'subProcess') return { w: n._inner.w, h: n._inner.h };
  if (isTask(n.type)) return SIZE.task;
  if (isGw(n.type)) return SIZE.gateway;
  return SIZE.event;
}
const textLines = (s, perLine) => Math.max(1, Math.ceil(String(s || '').length / perLine));

/** Layout one scope. Returns {shapes, edges, minX, minY, w, h} in local coordinates. */
export function layoutScope(scope) {
  for (const n of scope.nodes) if (n.type === 'subProcess') n._inner = layoutScope(n);
  const nodes = scope.nodes.filter(n => n.type !== 'boundaryEvent');
  const boundaries = scope.nodes.filter(n => n.type === 'boundaryEvent');
  const byId = new Map(scope.nodes.map(n => [n.id, n]));
  const hostOf = id => { const n = byId.get(id); return n?.type === 'boundaryEvent' ? n.attachedTo : id; };

  const out = new Map(nodes.map(n => [n.id, []]));
  const flows = scope.flows.map((f, i) => ({ ...f, i, gFrom: hostOf(f.from), gTo: f.to }));
  for (const f of flows) out.get(f.gFrom)?.push(f);
  const rank = f => ({ main: 0, alt: 1, exception: 2, loop: 3 })[f.role] ?? 0;
  const isB = f => byId.get(f.from)?.type === 'boundaryEvent';
  for (const l of out.values()) l.sort((a, b) => rank(a) - rank(b) || isB(a) - isB(b) || a.i - b.i);

  // 1. back edges by DFS (main flows first, loop-role flows last)
  const indeg = new Map(nodes.map(n => [n.id, 0]));
  for (const f of flows) indeg.set(f.gTo, (indeg.get(f.gTo) || 0) + 1);
  const roots = nodes.filter(n => n.type === 'startEvent').concat(nodes.filter(n => n.type !== 'startEvent' && !indeg.get(n.id)));
  const state = new Map(); const back = new Set();
  const dfs = id => {
    state.set(id, 1);
    for (const f of out.get(id) || []) { const s = state.get(f.gTo); if (s === 1) back.add(f); else if (!s) dfs(f.gTo); }
    state.set(id, 2);
  };
  for (const r of roots) if (!state.get(r.id)) dfs(r.id);
  for (const n of nodes) if (!state.get(n.id)) dfs(n.id);
  const fwd = flows.filter(f => !back.has(f));

  // 2. columns = longest path over forward edges
  const col = new Map(nodes.map(n => [n.id, 0]));
  const fin = new Map(nodes.map(n => [n.id, 0]));
  for (const f of fwd) fin.set(f.gTo, fin.get(f.gTo) + 1);
  const queue = nodes.filter(n => !fin.get(n.id)).map(n => n.id);
  const topo = [];
  while (queue.length) {
    const id = queue.shift(); topo.push(id);
    for (const f of fwd.filter(x => x.gFrom === id)) {
      col.set(f.gTo, Math.max(col.get(f.gTo), col.get(id) + 1));
      fin.set(f.gTo, fin.get(f.gTo) - 1);
      if (!fin.get(f.gTo)) queue.push(f.gTo);
    }
  }

  // 3. main path → row 0
  const row = new Map(); const occ = new Map(); const key = (c, r) => `${c},${r}`;
  const place = (id, r) => { row.set(id, r); occ.set(key(col.get(id), r), id); };
  const primaryOut = id => fwd.filter(f => f.gFrom === id && !isB(f)).sort((a, b) => rank(a) - rank(b) || a.i - b.i);
  let cur = roots[0]?.id; const mainSet = new Set();
  while (cur && !mainSet.has(cur)) { mainSet.add(cur); place(cur, 0); cur = primaryOut(cur)[0]?.gTo; }

  // 4. remaining rows: alt/loop branches above, exception/boundary branches below
  const dirOf = f => (isB(f) || f.role === 'exception') ? 1 : -1;
  const freeRow = (c, start, dir) => { let r = start; while (occ.has(key(c, r))) r += dir; return r; };
  for (const id of topo) {
    if (row.has(id)) continue;
    const ins = fwd.filter(f => f.gTo === id && row.has(f.gFrom));
    if (!ins.length) { place(id, freeRow(col.get(id), 0, 1)); continue; }
    const cont = ins.find(f => {
      const outs = primaryOut(f.gFrom);
      const firstUnplaced = outs.find(x => !row.has(x.gTo) || x.gTo === id);
      return !isB(f) && firstUnplaced === f && (outs[0] === f || !mainSet.has(f.gFrom));
    });
    if (ins.length > 1 || cont) {
      const ref = cont || ins.slice().sort((a, b) => Math.abs(row.get(a.gFrom)) - Math.abs(row.get(b.gFrom)))[0];
      const r0 = row.get(ref.gFrom);
      place(id, freeRow(col.get(id), r0, r0 === 0 ? dirOf(ref) : Math.sign(r0)));
    } else {
      const f = ins[0]; const dir = dirOf(f);
      place(id, freeRow(col.get(id), row.get(f.gFrom) + dir, dir));
    }
  }

  // 5. grid geometry
  const cols = [...new Set(col.values())].sort((a, b) => a - b);
  const rows = [...new Set(row.values())].sort((a, b) => a - b);
  const colW = new Map(cols.map(c => [c, 0])), rowH = new Map(rows.map(r => [r, 0]));
  for (const n of nodes) {
    const s = sizeOf(n);
    colW.set(col.get(n.id), Math.max(colW.get(col.get(n.id)), s.w));
    rowH.set(row.get(n.id), Math.max(rowH.get(row.get(n.id)), s.h, 80));
  }
  const colX = new Map(); { let x = 0; for (const c of cols) { colX.set(c, x); x += colW.get(c) + GAP_X; } }
  const rowY = new Map(); let yEnd = 0; { let y = 0; for (const r of rows) { rowY.set(r, y); y += rowH.get(r) + GAP_Y; } yEnd = y - GAP_Y; }
  const box = new Map();
  for (const n of nodes) {
    const s = sizeOf(n); const c = col.get(n.id), r = row.get(n.id);
    const cx = colX.get(c) + colW.get(c) / 2, cy = rowY.get(r) + rowH.get(r) / 2;
    box.set(n.id, { id: n.bpmnId, x: cx - s.w / 2, y: cy - s.h / 2, w: s.w, h: s.h, cx, cy, col: c, row: r, node: n });
  }
  const perHost = new Map();
  for (const b of boundaries) {
    const h = box.get(b.attachedTo); if (!h) continue;
    const k = perHost.get(b.attachedTo) || 0; perHost.set(b.attachedTo, k + 1);
    const cx = h.x + h.w - 22 - k * 44, cy = h.y + h.h;
    box.set(b.id, { id: b.bpmnId, x: cx - 18, y: cy - 18, w: 36, h: 36, cx, cy, col: h.col, row: h.row, node: b, boundary: true });
  }
  const top = rowY.get(rows[0]), bottom = yEnd;
  const gapAfter = c => colX.get(c) + colW.get(c) + GAP_X / 2;          // x of the gutter right of column c
  const gutterBelow = r => rowY.get(r) + rowH.get(r) + GAP_Y / 2;       // y of the gutter below row r
  const gutterAbove = r => rowY.get(r) - GAP_Y / 2;

  // 6. scored orthogonal routing
  const obstacles = [...box.values()];
  const routed = []; // {f, segs}
  const P = (x, y) => ({ x, y });
  const segsOf = pts => pts.slice(1).map((p, i) => [pts[i], p]).filter(([a, b]) => a.x !== b.x || a.y !== b.y);
  const segHitsBox = ([a, b], B, m = 3) => {
    const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
    return x2 > B.x - m && x1 < B.x + B.w + m && y2 > B.y - m && y1 < B.y + B.h + m;
  };
  const crosses = (s, t) => {
    const hs = s[0].y === s[1].y, ht = t[0].y === t[1].y; if (hs === ht) return false;
    const [H, V] = hs ? [s, t] : [t, s]; const x = V[0].x, y = H[0].y;
    return x > Math.min(H[0].x, H[1].x) + 0.5 && x < Math.max(H[0].x, H[1].x) - 0.5 && y > Math.min(V[0].y, V[1].y) + 0.5 && y < Math.max(V[0].y, V[1].y) - 0.5;
  };
  const overlaps = (s, t) => {
    if (s[0].y === s[1].y && t[0].y === t[1].y && Math.abs(s[0].y - t[0].y) < LANE - 1)
      return Math.min(Math.max(s[0].x, s[1].x), Math.max(t[0].x, t[1].x)) - Math.max(Math.min(s[0].x, s[1].x), Math.min(t[0].x, t[1].x)) > 2;
    if (s[0].x === s[1].x && t[0].x === t[1].x && Math.abs(s[0].x - t[0].x) < LANE - 1)
      return Math.min(Math.max(s[0].y, s[1].y), Math.max(t[0].y, t[1].y)) - Math.max(Math.min(s[0].y, s[1].y), Math.min(t[0].y, t[1].y)) > 2;
    return false;
  };
  const offs = [0, LANE, -LANE, 2 * LANE, -2 * LANE, 3 * LANE, -3 * LANE];

  function candidates(f) {
    const S = box.get(f.from), T = box.get(f.to); const c = [];
    const sTop = P(S.cx, S.y), sBot = P(S.cx, S.y + S.h), sRight = P(S.x + S.w, S.cy);
    const tTop = P(T.cx, T.y), tBot = P(T.cx, T.y + T.h), tLeft = P(T.x, T.cy);
    const forward = T.x > S.x + S.w - 1;
    const exitsV = S.boundary ? [sBot] : isGw(S.node.type) ? [sTop, sBot] : [];
    const entersV = [tTop, tBot];
    if (S.boundary) {
      if (Math.abs(T.cx - S.cx) < 1 && T.y > S.y) c.push([sBot, tTop]);
      if (forward) c.push([sBot, P(S.cx, T.cy), tLeft]);
    } else if (forward) {
      if (Math.abs(S.cy - T.cy) < 1) c.push([sRight, tLeft]);
      for (const e of exitsV) if ((e === sTop) === (T.cy < S.cy) && Math.abs(T.cy - S.cy) > 1) c.push([e, P(S.cx, T.cy), tLeft]);
      for (const e of entersV) if ((e === tTop) === (S.cy < T.cy) && Math.abs(T.cy - S.cy) > 1) c.push([sRight, P(T.cx, S.cy), e]);
    }
    // Z-routes through column gutters between S and T
    if (forward && !S.boundary) for (let k = S.col; k < T.col; k++) for (const o of offs) { const gx = gapAfter(k) + o; if (gx > S.x + S.w && gx < T.x) c.push([sRight, P(gx, S.cy), P(gx, T.cy), tLeft]); }
    // U-routes through row gutters / outer channels
    const levels = new Set();
    for (const r of rows) { levels.add(gutterAbove(r)); levels.add(gutterBelow(r)); }
    for (let k = 0; k < 8; k++) { levels.add(top - 30 - k * CH); levels.add(bottom + 30 + k * CH); }
    const sCol = gapAfter(S.col), tCol = colX.get(T.col) - GAP_X / 2;
    for (const L0 of levels) for (const o of offs) {
      const Y = L0 + o;
      const starts = [];
      for (const e of exitsV) if ((e === sTop && Y < S.y) || (e === sBot && Y > S.y + S.h)) starts.push([e, P(S.cx, Y)]);
      if (!S.boundary) for (const ox of [0, LANE, -LANE, 2 * LANE]) starts.push([sRight, P(sCol + ox, S.cy), P(sCol + ox, Y)]);
      const ends = [];
      for (const e of entersV) if ((e === tTop && Y < T.y) || (e === tBot && Y > T.y + T.h)) ends.push([P(T.cx, Y), e]);
      for (const ox of [0, -LANE, LANE, -2 * LANE]) ends.push([P(tCol + ox, Y), P(tCol + ox, T.cy), tLeft]);
      for (const s of starts) for (const e of ends) c.push([...s, ...e]);
    }
    return c;
  }

  function cost(f, pts) {
    const S = box.get(f.from), T = box.get(f.to);
    const segs = segsOf(pts);
    if (!segs.length) return Infinity;
    for (const s of segs) if (s[0].x !== s[1].x && s[0].y !== s[1].y) return Infinity;
    for (const B of obstacles) {
      if (B === S || B === T) continue;
      if (S.boundary && B.node.id === S.node.attachedTo) { if (segs.slice(1).some(s => segHitsBox(s, B, 1))) return Infinity; continue; }
      if (segs.some(s => segHitsBox(s, B))) return Infinity;
    }
    // must not run back through its own source/target
    if (segs.slice(1).some(s => segHitsBox(s, S, -2)) || segs.slice(0, -1).some(s => segHitsBox(s, T, -2))) return Infinity;
    let cx = 0, ov = 0;
    for (const r of routed) {
      const shareT = r.f.to === f.to, shareS = r.f.from === f.from;
      for (const s of segs) for (const t of r.segs) {
        if (crosses(s, t)) cx++;
        else if (!shareT && !shareS && overlaps(s, t)) ov++;
      }
    }
    const len = segs.reduce((a, [p, q]) => a + Math.abs(p.x - q.x) + Math.abs(p.y - q.y), 0);
    const last = pts[pts.length - 1], first = pts[0];
    let pen = 0;
    const isBack = back.has(f);
    if (!isBack && !isGw(T.node.type) && last.x !== T.x) pen += 6;             // forward edges should enter from the left
    if (isBack && last.y > T.cy && f.role !== 'exception') pen += 3;           // loops prefer to come from above
    if (f.role === 'exception' && first.y < S.cy) pen += 3;                     // exceptions prefer to leave downwards
    return cx * 60 + ov * 80 + (segs.length - 1) * 6 + len / 40 + pen;
  }

  const order = flows.slice().sort((a, b) => {
    const span = f => Math.abs(box.get(f.to).cx - box.get(f.from).cx) + Math.abs(box.get(f.to).cy - box.get(f.from).cy);
    return back.has(a) - back.has(b) || rank(a) - rank(b) || span(a) - span(b) || a.i - b.i;
  });
  for (const f of order) {
    let best = null, bestCost = Infinity;
    for (const pts of candidates(f)) { const k = cost(f, pts); if (k < bestCost) { bestCost = k; best = pts; } }
    if (!best) { const S = box.get(f.from), T = box.get(f.to); best = [P(S.x + S.w, S.cy), P(T.x, T.cy)]; }
    routed.push({ f, segs: segsOf(best), pts: dedupe(best) });
  }

  // 7. labels: collision-aware placement
  const placed = []; // label boxes
  const allSegs = () => routed.flatMap(r => r.segs.map(s => ({ s, f: r.f })));
  const free = (L, ownFlow) => {
    for (const B of obstacles) if (L.x < B.x + B.w + 2 && B.x < L.x + L.w + 2 && L.y < B.y + B.h + 2 && B.y < L.y + L.h + 2) return false;
    for (const P2 of placed) if (L.x < P2.x + P2.w + 2 && P2.x < L.x + L.w + 2 && L.y < P2.y + P2.h + 2 && P2.y < L.y + L.h + 2) return false;
    for (const { s, f } of allSegs()) if (f !== ownFlow && segHitsBox(s, L, 1)) return false;
    return true;
  };
  const edgeLabel = new Map();
  for (const r of routed) {
    const f = r.f; if (!f.label) continue;
    let L = null;
    for (const perLine of [20, 14, 10]) { // try wider single-line first, then narrower multi-line labels
      const h = 14 * textLines(f.label, perLine), w = Math.min(perLine * 6.5 + 6, f.label.length * 6 + 6);
      L = placeEdgeLabel(r, f, w, h, perLine === 10);
      if (L) break;
    }
    placed.push(L); edgeLabel.set(f, L);
  }
  function placeEdgeLabel(r, f, w, h, lastTry) {
    const cands = [];
    for (const [a, b] of r.segs) {
      if (a.y === b.y) { const x0 = Math.min(a.x, b.x) + 6; cands.push({ x: x0, y: a.y - h - 3, w, h }, { x: x0, y: a.y + 3, w, h }, { x: Math.max(a.x, b.x) - w - 6, y: a.y - h - 3, w, h }); }
      else { const y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y); for (const t of [0.5, 0.25, 0.75]) cands.push({ x: a.x + 4, y: y0 + (y1 - y0) * t - h / 2, w, h }, { x: a.x - w - 4, y: y0 + (y1 - y0) * t - h / 2, w, h }); }
    }
    let L = cands.find(c => free(c, f));
    if (!L) { // slide along every segment
      const more = [];
      for (const [a, b] of r.segs) {
        if (a.y === b.y) for (let x = Math.min(a.x, b.x) + 4; x < Math.max(a.x, b.x) - 10; x += 15) more.push({ x, y: a.y - h - 3, w, h }, { x, y: a.y + 3, w, h });
        else for (let y = Math.min(a.y, b.y); y < Math.max(a.y, b.y) - h; y += 12) more.push({ x: a.x + 4, y, w, h }, { x: a.x - w - 4, y, w, h });
      }
      L = more.find(c => free(c, f));
    }
    if (!L) for (const d of [12, 24, 36]) { L = cands.map(c => ({ ...c, y: c.y - d })).concat(cands.map(c => ({ ...c, y: c.y + d }))).find(c => free(c, f)); if (L) break; }
    return L || (lastTry ? cands[0] : null);
  }
  const shapeLabel = new Map();
  for (const b of box.values()) {
    const n = b.node; if (!n.name || isTask(n.type) || n.type === 'subProcess') continue;
    const w = 90, h = 14 * textLines(n.name, 16);
    const cands = b.boundary
      ? [{ x: b.x + b.w + 2, y: b.y + b.h - 4, w, h }, { x: b.x - w - 2, y: b.y + b.h - 4, w, h }]
      : [{ x: b.cx - w / 2, y: b.y + b.h + 5, w, h }, { x: b.cx - w / 2, y: b.y - h - 5, w, h }, { x: b.cx - w - 6, y: b.y - h + 4, w, h }, { x: b.cx + 6, y: b.y - h - 2, w, h }, { x: b.cx - w - 6, y: b.y + b.h - 4, w, h }, { x: b.cx + 6, y: b.y + b.h + 2, w, h }];
    const L = cands.find(c => free(c, null)) || cands[0];
    placed.push(L); shapeLabel.set(b.node.id, L);
  }

  const edges = routed.map(r => ({ id: r.f.bpmnId, points: r.pts, label: edgeLabel.get(r.f) }));
  const shapes = [];
  for (const b of box.values()) {
    const n = b.node;
    shapes.push({ id: b.id, x: b.x, y: b.y, w: b.w, h: b.h, gateway: n.type === 'exclusiveGateway', expanded: n.type === 'subProcess', label: shapeLabel.get(n.id) });
    if (n.type === 'subProcess') {
      const ox = b.x + PAD - n._inner.minX, oy = b.y + PAD - n._inner.minY;
      for (const is of n._inner.shapes) shapes.push(shift(is, ox, oy));
      for (const ie of n._inner.edges) edges.push({ ...ie, points: ie.points.map(p => ({ x: p.x + ox, y: p.y + oy })), label: ie.label && { ...ie.label, x: ie.label.x + ox, y: ie.label.y + oy } });
    }
  }
  const xs = shapes.flatMap(s => [s.x, s.x + s.w, ...(s.label ? [s.label.x, s.label.x + s.label.w] : [])]).concat(edges.flatMap(e => e.points.map(p => p.x)), edges.flatMap(e => e.label ? [e.label.x, e.label.x + e.label.w] : []));
  const ys = shapes.flatMap(s => [s.y, s.y + s.h, ...(s.label ? [s.label.y, s.label.y + s.label.h] : [])]).concat(edges.flatMap(e => e.points.map(p => p.y)), edges.flatMap(e => e.label ? [e.label.y, e.label.y + e.label.h] : []));
  const minX = Math.min(...xs), minY = Math.min(...ys);
  return { shapes, edges, minX, minY, w: Math.max(...xs) - minX + 2 * PAD, h: Math.max(...ys) - minY + 2 * PAD };
}

function dedupe(pts) {
  const r = [pts[0]];
  for (const p of pts.slice(1)) { const q = r[r.length - 1]; if (p.x !== q.x || p.y !== q.y) r.push(p); }
  // drop collinear middle points
  return r.filter((p, i) => i === 0 || i === r.length - 1 || !((r[i - 1].x === p.x && p.x === r[i + 1].x) || (r[i - 1].y === p.y && p.y === r[i + 1].y)));
}
function shift(s, dx, dy) { return { ...s, x: s.x + dx, y: s.y + dy, label: s.label && { ...s.label, x: s.label.x + dx, y: s.label.y + dy } }; }

/** Layout the whole process and move it to a positive origin like the designer does. */
export function layoutProcess(model) {
  const l = layoutScope(model);
  const dx = ORIGIN.x - l.minX, dy = ORIGIN.y - l.minY;
  return {
    shapes: l.shapes.map(s => shift(s, dx, dy)),
    edges: l.edges.map(e => ({ ...e, points: e.points.map(p => ({ x: p.x + dx, y: p.y + dy })), label: e.label && { ...e.label, x: e.label.x + dx, y: e.label.y + dy } })),
  };
}
