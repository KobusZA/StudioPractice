// A floor outline is a sketch, as in Revit: clicking the first corner closes
// it and it waits for ✓ Finish or ✗ Cancel. While it is drawn, an edge that
// runs a few degrees off the wall beside it is called out - nearly square is
// the mistake a builder cannot see on screen and will find on site.

/** An edge this close to a wall's direction is taken as drawn along it. */
export const SKETCH_ANGLE_EXACT_DEG = 0.05;

/** Past this the edge is plainly at its own angle, not a slip. */
export const SKETCH_ANGLE_WARN_DEG = 5;

/** How far from an edge, metres, a wall still counts as beside it. */
export const SKETCH_WALL_NEAR_M = 0.6;

/** Edges shorter than this, metres, have no direction worth judging. */
const MIN_EDGE_M = 0.05;

function distToSeg(ax, ay, bx, by, px, py) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function segGap(e, w) {
  return Math.min(
    distToSeg(w.x1, w.y1, w.x2, w.y2, e.x1, e.y1),
    distToSeg(w.x1, w.y1, w.x2, w.y2, e.x2, e.y2),
    distToSeg(e.x1, e.y1, e.x2, e.y2, w.x1, w.y1),
    distToSeg(e.x1, e.y1, e.x2, e.y2, w.x2, w.y2)
  );
}

/** Degrees between two undirected lines, 0 to 90. */
function lineAngleDeg(ax, ay, bx, by) {
  const a = Math.atan2(ay, ax);
  const b = Math.atan2(by, bx);
  let d = Math.abs(a - b) * (180 / Math.PI) % 180;
  if (d > 90) d = 180 - d;
  return d;
}

/** The sketch's edges, in drawing order; the closing edge only once closed. */
export function sketchEdges(points, { closed = false } = {}) {
  const pts = points || [];
  const edges = [];
  for (let i = 1; i < pts.length; i += 1) {
    edges.push({ index: i - 1, x1: pts[i - 1].x, y1: pts[i - 1].y, x2: pts[i].x, y2: pts[i].y });
  }
  if (closed && pts.length >= 3) {
    const last = pts[pts.length - 1];
    edges.push({ index: pts.length - 1, x1: last.x, y1: last.y, x2: pts[0].x, y2: pts[0].y });
  }
  return edges;
}

/**
 * Edges a few degrees off a wall beside them: `{ index, deg, wallId }`, where
 * `index` is the edge from corner `index` to the next. `walls` are segments
 * `{ id, x1, y1, x2, y2 }`. A square or parallel edge, a plainly angled one,
 * or one with no wall beside it is not reported. Curved walls are skipped.
 */
export function offAngleEdges(points, walls, { closed = false } = {}) {
  const out = [];
  for (const e of sketchEdges(points, { closed })) {
    const ex = e.x2 - e.x1;
    const ey = e.y2 - e.y1;
    if (Math.hypot(ex, ey) < MIN_EDGE_M) continue;
    let best = null;
    for (const w of walls || []) {
      if (w?.arc || ![w?.x1, w?.y1, w?.x2, w?.y2].every(Number.isFinite)) continue;
      const wx = w.x2 - w.x1;
      const wy = w.y2 - w.y1;
      if (Math.hypot(wx, wy) < MIN_EDGE_M) continue;
      if (segGap(e, w) > SKETCH_WALL_NEAR_M) continue;
      // Square to a wall is as deliberate as parallel to it.
      const d = lineAngleDeg(ex, ey, wx, wy);
      const deg = Math.min(d, 90 - d);
      if (!best || deg < best.deg) best = { deg, wallId: w.id ?? null };
    }
    if (best && best.deg > SKETCH_ANGLE_EXACT_DEG && best.deg < SKETCH_ANGLE_WARN_DEG) {
      out.push({ index: e.index, deg: Math.round(best.deg * 10) / 10, wallId: best.wallId });
    }
  }
  return out;
}

/** One sentence for the sketch bar, or null when nothing is off. Edges are numbered from 1. */
export function offAngleMessage(found) {
  if (!found?.length) return null;
  if (found.length === 1) {
    return `Edge ${found[0].index + 1} is ${found[0].deg}° off the wall beside it. Backspace and redraw it, or Finish if that is meant.`;
  }
  const names = found.map((f) => f.index + 1);
  const list = names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `Edges ${list} are a few degrees off the walls beside them. Backspace and redraw them, or Finish if that is meant.`;
}
