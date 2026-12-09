// Snapping helpers for the v2 canvas UI.
//
// Three things live here:
//  - Point/alignment snapping: while drawing or moving a wall, beam, room,
//    slab, roof, or (while a finish is being drawn or its corners dragged)
//    a floor finish, a corner/endpoint is pulled onto nearby wall/beam
//    endpoints and room/slab/roof/finish corners (an exact join), or onto
//    the same X or Y as one of those points (an alignment guide, e.g. a
//    roof eave lining up with a wall without touching it).
//    Moving a whole edge does not use those corner guides. The edge lines
//    up with another edge, and only that coincidence draws an alignment line.
//    Moving a wall also pulls each of its faces onto a parallel face, so a
//    side can meet another wall's end and an end can meet its side. The
//    nearer correction on each axis wins, centreline included.
//  - Nice-length snapping: a free endpoint is attracted to round millimetre
//    offsets (3500 mm before 3507 mm) from the wall's start, a nearby object,
//    or the origin. The pull is a magnet, not a lock: zoom in and the same
//    1 mm values remain reachable.
//  - The join/magnet tolerance is expressed in screen pixels by the caller
//    and converted to world units with the current zoom, so snapping gets
//    easier to trigger - and more precise - the further in you zoom.
//
// This module has no canvas/DOM dependency so it can be unit tested directly.

import { paramOnSeg, roundGrid } from "./geom.js";
import { roomPolygon, shapePolygon } from "./model.js";

/** Default screen-pixel radius a point must be within to snap. */
export const SNAP_PIXEL_TOL = 10;

/**
 * Length increments the cursor is attracted to, coarsest first, in metres.
 * 3500 mm sits on 0.5 m and 0.1 m; 3507 mm only on 0.001 m. Coarser steps
 * get a larger magnet (capped by the pixel tolerance), so round numbers
 * stick until the user zooms in far enough to pick a 1 mm value.
 */
export const NICE_STEPS_M = [1, 0.5, 0.1, 0.05, 0.01, 0.005, 0.001];

/** Finest length the magnet will settle on, 1 mm. */
export const NICE_MIN_STEP_M = 0.001;

/** Pull radius for one increment: 40% of the step, never more than `tolWorld`. */
export function niceMagnet(step, tolWorld) {
  return Math.min(tolWorld, step * 0.4);
}

/**
 * Snap `value` to a round offset from one of `origins`. Coarser increments
 * win when they fall inside their magnet, so 3.500 m from a wall at 1.007 m
 * is preferred over the world-grid neighbours 3.498 / 3.507. Outside every
 * magnet, the result is still 1 mm from the nearest origin - not from 0 -
 * so a wall that started off the world grid can still land on 3500 mm.
 */
export function snapCoord(value, origins, tolWorld, minStep = NICE_MIN_STEP_M) {
  const refs = origins.length ? origins : [0];
  // Origins are tried in caller order (run start, then a nearby object, then
  // the world origin) so a 0.5 m world grid cannot steal a 3500 mm length
  // from a wall that started 7 mm off that grid.
  for (const origin of refs) {
    for (const step of NICE_STEPS_M) {
      if (step < minStep - 1e-12) continue;
      const snapped = origin + roundGrid(value - origin, step);
      if (Math.abs(snapped - value) <= niceMagnet(step, tolWorld)) return snapped;
    }
  }
  let nearest = refs[0];
  let nearestD = Math.abs(value - nearest);
  for (const origin of refs) {
    const d = Math.abs(value - origin);
    if (d < nearestD) {
      nearest = origin;
      nearestD = d;
    }
  }
  return nearest + roundGrid(value - nearest, minStep);
}

/** Snap a signed length (metres) toward the nicest increment within `tolWorld`. */
export function snapNiceDelta(delta, tolWorld, minStep = NICE_MIN_STEP_M) {
  return snapCoord(delta, [0], tolWorld, minStep);
}

/** Pull `to` along the ray from `from` so the length is a round millimetre. */
export function snapLengthFrom(from, to, tolWorld, minStep = NICE_MIN_STEP_M) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return { x: to.x, y: to.y };
  const nice = snapNiceDelta(len, tolWorld, minStep);
  const s = nice / len;
  return { x: from.x + dx * s, y: from.y + dy * s };
}

export function isExactPointSnap(join) {
  return Boolean(
    join?.snapped
    && join.guideX != null
    && join.guideY != null
    && join.guideXPoint
    && join.guideYPoint
    && join.guideXPoint.x === join.guideYPoint.x
    && join.guideXPoint.y === join.guideYPoint.y,
  );
}

/**
 * After a join/alignment test, pull any still-free axis onto a round
 * millimetre. Exact endpoint joins win outright. A single-axis alignment
 * keeps that axis locked so a tracking line is not broken to chase 3500 mm.
 */
export function applyNicePoint(wx, wy, opts = {}) {
  const join = opts.join || { snapped: false, x: wx, y: wy, guideX: null, guideY: null };
  const tolWorld = opts.tolWorld ?? 0;
  const minStep = opts.minStep ?? NICE_MIN_STEP_M;
  const from = opts.from || null;
  const originsX = opts.originsX || [0];
  const originsY = opts.originsY || [0];
  if (isExactPointSnap(join)) return { x: join.x, y: join.y };
  const lockX = join.snapped && join.guideX != null;
  const lockY = join.snapped && join.guideY != null;
  let x = lockX ? join.x : snapCoord(wx, originsX, tolWorld, minStep);
  let y = lockY ? join.y : snapCoord(wy, originsY, tolWorld, minStep);
  if (from) {
    if (!lockX && !lockY) {
      const p = snapLengthFrom(from, { x, y }, tolWorld, minStep);
      x = p.x;
      y = p.y;
    } else if (lockX && !lockY) {
      y = from.y + snapNiceDelta(y - from.y, tolWorld, minStep);
    } else if (lockY && !lockX) {
      x = from.x + snapNiceDelta(x - from.x, tolWorld, minStep);
    }
  }
  return { x, y };
}

const DEG = Math.PI / 180;

/**
 * How close the next wall must come to a right angle or a straight
 * continuation before it jumps onto that line. Wide enough to feel at a
 * normal zoom. Leaving it is `CHAIN_JUMP_LEAVE_DEG`, so 1° and 2° still place.
 */
export const CHAIN_JUMP_CATCH_DEG = 4.5;

/** Once the jump has been met, this far off it the wall follows the pointer again. */
export const CHAIN_JUMP_LEAVE_DEG = 1;

/** A small outward wobble does not count as leaving the jump. */
export const CHAIN_JUMP_NOISE_DEG = 0.25;

/** Coming back this close, after leaving, jumps onto the angle again. */
export const CHAIN_JUMP_REARM_DEG = 0.35;

/** The plan draws the corner or straight ray once the pointer is this close. */
export const CHAIN_GUIDE_DEG = 8;

/**
 * The right angle or straight continuation of `prev` nearest the vector
 * `(dx, dy)`. `prev` is the wall just drawn, any non-zero length.
 * `errDeg` is how far the aim sits from that ray. Null when either
 * direction has no length.
 */
export function chainAngleTarget(prev, dx, dy) {
  const plen = Math.hypot(prev?.x || 0, prev?.y || 0);
  const len = Math.hypot(dx, dy);
  if (plen < 1e-9 || len < 1e-9) return null;
  const px = prev.x / plen;
  const py = prev.y / plen;
  const delta = Math.atan2(px * dy - py * dx, px * dx + py * dy);
  const rays = [
    { target: 0, ux: px, uy: py, kind: "straight" },
    { target: Math.PI, ux: -px, uy: -py, kind: "straight" },
    { target: Math.PI / 2, ux: -py, uy: px, kind: "corner" },
    { target: -Math.PI / 2, ux: py, uy: -px, kind: "corner" },
  ];
  let best = null;
  for (const ray of rays) {
    let err = delta - ray.target;
    if (err <= -Math.PI) err += Math.PI * 2;
    else if (err > Math.PI) err -= Math.PI * 2;
    const abs = Math.abs(err);
    if (!best || abs < best.abs) best = { ux: ray.ux, uy: ray.uy, kind: ray.kind, abs, errDeg: abs / DEG };
  }
  return best;
}

/**
 * Jump the next wall onto a corner (90°) or a straight continuation (180°)
 * of the wall just drawn.
 *
 * Entering the catch lands the end on that ray, which is the jump. It stays
 * there while the pointer homes in or simply stops. Moving back out to 1°
 * or more lets the wall follow the pointer, so a 1° or 2° run still places.
 * Coming back to within `CHAIN_JUMP_REARM_DEG` jumps again. `latch` is the
 * value returned last move; null on the first.
 */
export function chainAngleJump(from, wx, wy, prev, latch) {
  const dx = wx - from.x;
  const dy = wy - from.y;
  const target = chainAngleTarget(prev, dx, dy);
  if (!target) return { jumped: false, latch: null, kind: null, point: null };
  const same = Boolean(
    latch
    && Math.abs(latch.ux - target.ux) < 1e-6
    && Math.abs(latch.uy - target.uy) < 1e-6,
  );
  const project = () => {
    const span = dx * target.ux + dy * target.uy;
    return { x: from.x + target.ux * span, y: from.y + target.uy * span };
  };
  const hold = (minErr, freed) => ({
    ux: target.ux,
    uy: target.uy,
    kind: target.kind,
    minErr,
    freed,
  });

  if (latch?.freed && same && target.errDeg <= CHAIN_JUMP_CATCH_DEG) {
    if (target.errDeg <= CHAIN_JUMP_REARM_DEG) {
      return { jumped: true, kind: target.kind, point: project(), latch: hold(target.errDeg, false) };
    }
    return { jumped: false, kind: target.kind, point: null, latch };
  }
  if (latch?.freed && (!same || target.errDeg > CHAIN_JUMP_CATCH_DEG)) latch = null;

  if (latch && !latch.freed && same) {
    const minErr = Math.min(latch.minErr, target.errDeg);
    const pushedOut = target.errDeg > minErr + CHAIN_JUMP_NOISE_DEG
      && target.errDeg >= CHAIN_JUMP_LEAVE_DEG;
    if (!pushedOut && target.errDeg <= CHAIN_JUMP_CATCH_DEG) {
      return { jumped: true, kind: target.kind, point: project(), latch: hold(minErr, false) };
    }
    if (target.errDeg <= CHAIN_JUMP_CATCH_DEG) {
      return { jumped: false, kind: target.kind, point: null, latch: hold(minErr, true) };
    }
    latch = null;
  }

  if (target.errDeg <= CHAIN_JUMP_CATCH_DEG) {
    return { jumped: true, kind: target.kind, point: project(), latch: hold(target.errDeg, false) };
  }
  return { jumped: false, kind: null, point: null, latch: null };
}

/**
 * An existing wall's own line, other than the one just drawn. Parallel to
 * `prev` is the straight continuation, and perpendicular to it is the corner
 * (including that wall's own end). The angle jump owns both, so they are
 * left out. The start has to lie on the line too, the same rule as
 * `runDirection`.
 */
function foreignLineAim(from, wx, wy, lines, prev, tolWorld) {
  const plen = Math.hypot(prev?.x || 0, prev?.y || 0);
  if (plen < 1e-9) return null;
  const px = prev.x / plen;
  const py = prev.y / plen;
  const dx = wx - from.x;
  const dy = wy - from.y;
  let best = null;
  for (const edge of lines) {
    const ex = edge.x2 - edge.x1;
    const ey = edge.y2 - edge.y1;
    const len = Math.hypot(ex, ey);
    if (len < 1e-9) continue;
    const ux = ex / len;
    const uy = ey / len;
    const cross = Math.abs(ux * py - uy * px);
    const dot = Math.abs(ux * px + uy * py);
    if (cross < Math.sin(DEG) || dot < Math.sin(DEG)) continue;
    const dFrom = Math.abs((from.x - edge.x1) * -uy + (from.y - edge.y1) * ux);
    if (dFrom > tolWorld) continue;
    const dPtr = Math.abs((wx - edge.x1) * -uy + (wy - edge.y1) * ux);
    if (!(dPtr <= tolWorld)) continue;
    const along = dx * ux + dy * uy;
    const sign = along >= 0 ? 1 : -1;
    const span = along * sign;
    if (Math.abs(span) < 1e-9) continue;
    if (!best || dPtr < best.dist - 1e-9) {
      best = { dist: dPtr, x: from.x + ux * sign * span, y: from.y + uy * sign * span };
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

/**
 * Where a wall's free end lands.
 *
 * An exact join, or a single-axis alignment, is unchanged. Otherwise the
 * direction is chosen before the length. With `prev` — the wall just drawn —
 * a run that comes within `CHAIN_JUMP_CATCH_DEG` of a right angle or a
 * straight continuation jumps onto that ray. Moving on past the jump, to
 * 1° or more, leaves it, and that aim is not pulled back onto an axis.
 * A run within `tolWorld` of the horizontal or vertical through `from` is
 * stored on that axis, and one close to a 45° or 15° plan angle
 * (`ANGLE_SNAP_STEPS`) on that angle. A run within `tolWorld` of an existing line, with
 * the start on that line too, is stored on that line's direction. Anything
 * else keeps the ray from `from` through the pointer: only the length is
 * pulled to a round millimetre. Rounding X and Y separately turns that ray,
 * which is how a wall aimed along a line was stored off it.
 *
 * `latch` is the jump state from the previous move. The returned point
 * carries the next `latch`, `jump` (`"corner"`, `"straight"`, or null), and
 * `angle`, the plan angle in degrees it was caught on, or null. `ortho`
 * (Shift) overrides all of this; see `orthoEnd`.
 */
export function snapLinearEnd(wx, wy, opts = {}) {
  const join = opts.join || { snapped: false, x: wx, y: wy, guideX: null, guideY: null };
  const from = opts.from || null;
  if (from && opts.ortho) return orthoEnd(wx, wy, { ...opts, join });
  if (!from || isExactPointSnap(join) || (join.snapped && (join.guideX != null || join.guideY != null))) {
    const point = applyNicePoint(wx, wy, opts);
    return { ...point, latch: null, jump: null, angle: null };
  }
  const tolWorld = opts.tolWorld ?? 0;
  const minStep = opts.minStep ?? NICE_MIN_STEP_M;
  const lines = opts.lines || [];
  const prev = opts.prev || null;
  const other = prev ? foreignLineAim(from, wx, wy, lines, prev, tolWorld) : null;
  if (other) {
    const point = snapLengthFrom(from, other, tolWorld, minStep);
    return { ...point, latch: null, jump: null, angle: null };
  }
  const chain = prev ? chainAngleJump(from, wx, wy, prev, opts.latch || null) : null;
  let aim;
  let latch = null;
  let jump = null;
  let angle = null;
  if (chain?.jumped && chain.point) {
    aim = chain.point;
    latch = chain.latch;
    jump = chain.kind;
  } else if (chain?.latch?.freed) {
    aim = { x: wx, y: wy };
    latch = chain.latch;
  } else {
    const locked = runDirection(from, wx, wy, lines, tolWorld);
    aim = locked || { x: wx, y: wy };
    angle = locked?.angle ?? null;
  }
  const point = snapLengthFrom(from, aim, tolWorld, minStep);
  return { ...point, latch, jump, angle };
}

/**
 * Absolute plan angles a run is caught on, as Revit's angular snap does.
 * The 45° family catches at the full tolerance, the other 15° steps at a
 * finer one, and each also stops past `maxDeg` so a run that is short on
 * screen is not caught on every step. The axes are handled separately.
 */
export const ANGLE_SNAP_STEPS = [
  { stepDeg: 45, tolScale: 1, maxDeg: 3 },
  { stepDeg: 15, tolScale: 0.5, maxDeg: 1.5 },
];

/**
 * Shift: the run stays horizontal or vertical, whichever is nearer the
 * pointer. A corner or alignment on the running axis still sets where it
 * ends; otherwise the length is pulled to a round millimetre.
 */
function orthoEnd(wx, wy, opts) {
  const from = opts.from;
  const join = opts.join || {};
  const tolWorld = opts.tolWorld ?? 0;
  const minStep = opts.minStep ?? NICE_MIN_STEP_M;
  const dx = wx - from.x;
  const dy = wy - from.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const x = join.snapped && join.guideX != null ? join.x : from.x + snapNiceDelta(dx, tolWorld, minStep);
    return { x, y: from.y, latch: null, jump: null, angle: null, ortho: "x" };
  }
  const y = join.snapped && join.guideY != null ? join.y : from.y + snapNiceDelta(dy, tolWorld, minStep);
  return { x: from.x, y, latch: null, jump: null, angle: null, ortho: "y" };
}

function runDirection(from, wx, wy, lines, tolWorld) {
  let best = null;
  const rank = { line: 2, axis: 1, angle: 0 };
  const offer = (dist, dirx, diry, kind, angle = null) => {
    if (!(dist <= tolWorld)) return;
    const closer = !best || dist < best.dist - 1e-9;
    const winsTie = best && Math.abs(dist - best.dist) <= 1e-9 && rank[kind] > rank[best.kind];
    if (closer || winsTie) best = { dist, dirx, diry, kind, angle };
  };

  const dx = wx - from.x;
  const dy = wy - from.y;
  offer(Math.abs(dy), dx >= 0 ? 1 : -1, 0, "axis");
  offer(Math.abs(dx), 0, dy >= 0 ? 1 : -1, "axis");

  const len = Math.hypot(dx, dy);
  if (len > 1e-9) {
    const heading = Math.atan2(dy, dx) / DEG;
    for (const { stepDeg, tolScale, maxDeg } of ANGLE_SNAP_STEPS) {
      const k = Math.round(heading / stepDeg);
      const target = k * stepDeg;
      if (Math.abs(((target % 90) + 90) % 90) < 1e-9) continue;
      const err = Math.abs(heading - target);
      if (err > maxDeg) continue;
      const dist = len * Math.sin(err * DEG);
      if (dist > tolWorld * tolScale) continue;
      const rad = target * DEG;
      offer(dist, Math.cos(rad), Math.sin(rad), "angle", ((target % 360) + 360) % 360);
    }
  }

  for (const edge of lines) {
    const ex = edge.x2 - edge.x1;
    const ey = edge.y2 - edge.y1;
    const len = Math.hypot(ex, ey);
    if (len < 1e-9) continue;
    const ux = ex / len;
    const uy = ey / len;
    const dFrom = Math.abs((from.x - edge.x1) * -uy + (from.y - edge.y1) * ux);
    if (dFrom > tolWorld) continue;
    const dPtr = Math.abs((wx - edge.x1) * -uy + (wy - edge.y1) * ux);
    const along = dx * ux + dy * uy;
    const sign = along >= 0 ? 1 : -1;
    offer(dPtr, ux * sign, uy * sign, "line");
  }

  if (!best) return null;
  const span = dx * best.dirx + dy * best.diry;
  if (Math.abs(span) < 1e-9) return { x: from.x, y: from.y, angle: best.angle };
  return { x: from.x + best.dirx * span, y: from.y + best.diry * span, angle: best.angle };
}

/** Past this, a gap label would be measuring across empty site, not an eave. */
export const GAP_MAX_M = 4;

/**
 * Past this, an edge-alignment point (the perpendicular foot on some other
 * wall/foundation's run, not one of its endpoints) is too far away to be
 * trusted as the anchor for round-length snapping. Deliberately tighter than
 * `GAP_MAX_M`: that constant only gates the informational gap dimension
 * (fine to show "6000 mm to that wall" from well across the site), but
 * letting the same 4 m radius seed the "nice length" origin meant a wall's
 * own distant run could steal the rounding anchor away from the draw's own
 * start point - which reads as "snapped to the middle of that wall" even
 * though nothing was actually joined to it.
 */
export const ALIGN_ORIGIN_MAX_M = 1.5;

function snapIncluded(obj, opts) {
  return !opts.include || opts.include(obj);
}

/**
 * The corner currently being dragged on a room, slab, roof, or floor finish.
 * `{ kind, id, x, y }` — that one corner is not a join target (it would
 * exact-join to itself and draw both guides on every move), and none of
 * that shape's edges are face targets (the pointer is always on them, so
 * a face hit would also draw both guides whether or not another node
 * shares that X or Y). The shape's other corners stay, so a dragged floor
 * or finish corner can still line up with them. `also: { x, y }` drops a
 * second corner. A whole edge does not consult corners; it lines up with
 * other edges. A finish uses kind "finish".
 */
function activeShapeOf(opts) {
  const a = opts.activeShape;
  if (!a || a.id == null || a.kind == null) return null;
  return a;
}

function isActiveShape(opts, kind, id) {
  const a = activeShapeOf(opts);
  return Boolean(a && a.kind === kind && a.id === id);
}

function isActiveCorner(opts, kind, id, x, y) {
  const a = activeShapeOf(opts);
  if (!a || a.kind !== kind || a.id !== id) return false;
  // A whole shape being translated is not a target for itself.
  if (a.all) return true;
  if (Math.abs(x - a.x) < 1e-9 && Math.abs(y - a.y) < 1e-9) return true;
  const b = a.also;
  return Boolean(b && Math.abs(x - b.x) < 1e-9 && Math.abs(y - b.y) < 1e-9);
}

/**
 * The four corners of a segment's drawn thickness: each centreline end pushed
 * half a thickness out to either face.
 *
 * A wall/foundation is stored as a centreline and drawn as a stroke that wide,
 * so on a 600 mm strip footing the corner the user can see is 300 mm off the
 * only point that used to be collected. Nothing was snappable where they were
 * actually pointing, and the centreline end 300 mm away could only announce
 * itself as an unexplained "300 mm" gap label.
 *
 * Empty for a zero/unknown thickness or a zero-length run - neither has faces.
 */
export function faceCorners(seg, thickness, category = null) {
  if (!(thickness > 0)) return [];
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return [];
  // Unit normal scaled to the half-thickness, so the offset is half a wall
  // however long the run is.
  const nx = (-dy / len) * (thickness / 2);
  const ny = (dx / len) * (thickness / 2);
  const corners = [];
  for (const [x, y] of [[seg.x1, seg.y1], [seg.x2, seg.y2]]) {
    corners.push({ x: x + nx, y: y + ny, kind: "face", category });
    corners.push({ x: x - nx, y: y - ny, kind: "face", category });
  }
  return corners;
}

/**
 * Every point another wall, beam, room, slab or roof corner could be joined
 * to, minus whatever the caller is currently dragging (so an object never
 * "snaps" to its own other endpoint or its own corners).
 *
 * Each point carries a `kind`, and the distinction is not only cosmetic:
 *  - "endpoint": a wall/beam centreline end. This is the corner
 *    `joinWallCorners` merges on, so it is the structurally real join.
 *  - "face": a corner of a wall/foundation's drawn thickness. Visible, and
 *    what a person points at, but half a thickness off the centreline - so it
 *    is a drafting alignment, *not* something the corner-join pass will weld.
 *  - "corner": a room/slab/roof polygon corner, already a real outline point
 *    rather than a centreline abstraction.
 *
 * Wall/beam points also carry `category` (the SKU category - "wall",
 * "foundation", "boundarywall", "beam"...) when the caller supplies
 * `categoryOf`, so a caption can say *which* object a corner belongs to. That
 * matters because targets are collected across every level, not only the
 * active one (there is no level filter here) - a foundation-level user can
 * catch a corner belonging to an upper-floor wall they cannot currently see,
 * and without the category it looks like an unexplained foundation corner.
 *
 * Both `categoryOf` and `thicknessOf` read the SKU pack, which this module
 * deliberately has no access to, so it can be unit tested on its own; face
 * corners and categories simply don't appear until a caller supplies them.
 */
export function collectSnapTargets(doc, opts = {}) {
  const excludeSegmentIds = opts.excludeSegmentIds || new Set();
  const excludeBeamIds = opts.excludeBeamIds || new Set();
  const thicknessOf = opts.thicknessOf || null;
  const categoryOf = opts.categoryOf || null;
  const points = [];
  for (const seg of doc.segments || []) {
    if (excludeSegmentIds.has(seg.id) || !snapIncluded(seg, opts)) continue;
    const category = categoryOf ? categoryOf(seg) : null;
    points.push({ x: seg.x1, y: seg.y1, kind: "endpoint", category });
    points.push({ x: seg.x2, y: seg.y2, kind: "endpoint", category });
    if (thicknessOf) {
      for (const corner of faceCorners(seg, thicknessOf(seg), category)) points.push(corner);
    }
  }
  for (const beam of doc.beams || []) {
    if (excludeBeamIds.has(beam.id) || !snapIncluded(beam, opts)) continue;
    const category = categoryOf ? categoryOf(beam) : "beam";
    points.push({ x: beam.x1, y: beam.y1, kind: "endpoint", category });
    points.push({ x: beam.x2, y: beam.y2, kind: "endpoint", category });
  }
  for (const room of doc.rooms || []) {
    if (!snapIncluded(room, opts)) continue;
    for (const [x, y] of roomPolygon(room)) {
      if (isActiveCorner(opts, "room", room.id, x, y)) continue;
      points.push({ x, y, kind: "corner" });
    }
  }
  // Route points are snap targets only to the service tools (`opts.services`):
  // a wall should not be drawn onto a pipe. Routes snap to each other's points
  // through here, and to walls and corners through the passes above.
  if (opts.services) {
    for (const node of doc.serviceNodes || []) {
      if (!snapIncluded(node, opts)) continue;
      points.push({ x: node.x, y: node.y, kind: "endpoint", category: "service" });
    }
  }
  for (const slab of doc.slabs || []) {
    if (!snapIncluded(slab, opts)) continue;
    for (const [x, y] of shapePolygon(slab.shape)) {
      if (isActiveCorner(opts, "slab", slab.id, x, y)) continue;
      points.push({ x, y, kind: "corner" });
    }
  }
  for (const roof of doc.roofs || []) {
    if (!snapIncluded(roof, opts)) continue;
    for (const [x, y] of shapePolygon(roof.shape)) {
      if (isActiveCorner(opts, "roof", roof.id, x, y)) continue;
      points.push({ x, y, kind: "corner" });
    }
  }
  // Finish corners are drafting alignments, not places a wall should join,
  // so they are targets only while a finish is being drawn or edited
  // (`opts.finishes`). A whole-floor finish has no corners of its own.
  if (opts.finishes) {
    for (const region of doc.finishRegions || []) {
      if (region.whole || !snapIncluded(region, opts)) continue;
      for (const [x, y] of shapePolygon(region.shape)) {
        if (isActiveCorner(opts, "finish", region.id, x, y)) continue;
        points.push({ x, y, kind: "corner" });
      }
    }
  }
  return points;
}

function pushPolyEdges(edges, poly) {
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    edges.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
  }
}

/**
 * The outline of a segment's drawn thickness: both long faces and both end
 * faces, each tagged `kind: "face"`. Empty when there is no thickness.
 */
export function faceEdges(seg, thickness, category = null) {
  const [a, b, c, d] = faceCorners(seg, thickness, category);
  if (!a) return [];
  // faceCorners gives start(+n), start(-n), end(+n), end(-n).
  const edge = (p, q) => ({ x1: p.x, y1: p.y, x2: q.x, y2: q.y, kind: "face", category });
  return [edge(a, c), edge(b, d), edge(a, b), edge(c, d)];
}

/**
 * Wall/beam/room/slab/roof edges, so a gap label can measure to the face of
 * a wall rather than only to a corner that happens to share an X or Y. With
 * `thicknessOf`, a wall contributes the faces you can see rather than its
 * centreline.
 */
export function collectSnapEdges(doc, opts = {}) {
  const excludeSegmentIds = opts.excludeSegmentIds || new Set();
  const excludeBeamIds = opts.excludeBeamIds || new Set();
  const thicknessOf = opts.thicknessOf || null;
  const categoryOf = opts.categoryOf || null;
  const edges = [];
  for (const seg of doc.segments || []) {
    if (excludeSegmentIds.has(seg.id) || !snapIncluded(seg, opts)) continue;
    const faces = thicknessOf ? faceEdges(seg, thicknessOf(seg), categoryOf ? categoryOf(seg) : null) : [];
    if (faces.length) edges.push(...faces);
    else edges.push({ x1: seg.x1, y1: seg.y1, x2: seg.x2, y2: seg.y2 });
  }
  for (const beam of doc.beams || []) {
    if (excludeBeamIds.has(beam.id) || !snapIncluded(beam, opts)) continue;
    edges.push({ x1: beam.x1, y1: beam.y1, x2: beam.x2, y2: beam.y2 });
  }
  for (const room of doc.rooms || []) {
    if (isActiveShape(opts, "room", room.id) || !snapIncluded(room, opts)) continue;
    pushPolyEdges(edges, roomPolygon(room));
  }
  for (const slab of doc.slabs || []) {
    if (isActiveShape(opts, "slab", slab.id) || !snapIncluded(slab, opts)) continue;
    pushPolyEdges(edges, shapePolygon(slab.shape));
  }
  for (const roof of doc.roofs || []) {
    if (isActiveShape(opts, "roof", roof.id) || !snapIncluded(roof, opts)) continue;
    pushPolyEdges(edges, shapePolygon(roof.shape));
  }
  // Finish edges are line alignments while a finish is being edited, the
  // same way its corners are point alignments. A whole-floor finish has no
  // edge of its own.
  if (opts.finishes) {
    for (const region of doc.finishRegions || []) {
      if (region.whole || isActiveShape(opts, "finish", region.id) || !snapIncluded(region, opts)) continue;
      pushPolyEdges(edges, shapePolygon(region.shape));
    }
  }
  return edges;
}

function closestOnSeg(edge, x, y) {
  const t = Math.min(1, Math.max(0, paramOnSeg(edge.x1, edge.y1, edge.x2, edge.y2, x, y)));
  return {
    x: edge.x1 + (edge.x2 - edge.x1) * t,
    y: edge.y1 + (edge.y2 - edge.y1) * t,
  };
}

/**
 * Snap a candidate point against a list of targets.
 *
 * Priority is an exact point join (both axes within tolerance of the same
 * target) over a single-axis alignment guide (only X or only Y matches, the
 * other axis is left untouched). Returns `snapped: false` and the original
 * coordinates when nothing is close enough.
 *
 * Alongside `guideX`/`guideY` (the coordinate the guide line runs along),
 * `guideXPoint`/`guideYPoint` carry the full target point that produced
 * each guide, so a caller can measure *how far along that line* the target
 * actually sits (the guide itself is drawn edge-to-edge and says nothing
 * about distance on its own).
 */
export function snapPoint(x, y, targets, tolWorld) {
  let best = null;
  let bestD = tolWorld;
  for (const p of targets) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  if (best) {
    return {
      x: best.x,
      y: best.y,
      guideX: best.x,
      guideY: best.y,
      guideXPoint: best,
      guideYPoint: best,
      snapped: true,
    };
  }

  let guideX = null;
  let guideXPoint = null;
  let bestDx = tolWorld;
  let guideY = null;
  let guideYPoint = null;
  let bestDy = tolWorld;
  for (const p of targets) {
    const dx = Math.abs(p.x - x);
    if (dx < bestDx) {
      bestDx = dx;
      guideX = p.x;
      guideXPoint = p;
    }
    const dy = Math.abs(p.y - y);
    if (dy < bestDy) {
      bestDy = dy;
      guideY = p.y;
      guideYPoint = p;
    }
  }
  if (guideX !== null || guideY !== null) {
    return {
      x: guideX !== null ? guideX : x,
      y: guideY !== null ? guideY : y,
      guideX,
      guideY,
      guideXPoint,
      guideYPoint,
      snapped: true,
    };
  }
  return { x, y, guideX: null, guideY: null, guideXPoint: null, guideYPoint: null, snapped: false };
}

/**
 * Land on a wall face anywhere along it, not only at its corners: the nearest
 * point on any `kind: "face"` edge within `tolWorld`, shaped like an exact
 * point join so callers treat it the same way. Not snapped when none is close.
 */
export function snapToFace(x, y, edges, tolWorld) {
  let best = null;
  let bestD = tolWorld;
  for (const edge of edges) {
    if (edge.kind !== "face") continue;
    const p = closestOnSeg(edge, x, y);
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestD) {
      bestD = d;
      best = { x: p.x, y: p.y, kind: "face", category: edge.category ?? null };
    }
  }
  if (!best) return { x, y, guideX: null, guideY: null, guideXPoint: null, guideYPoint: null, snapped: false };
  return { x: best.x, y: best.y, guideX: best.x, guideY: best.y, guideXPoint: best, guideYPoint: best, snapped: true };
}

/**
 * Pull a moving edge onto the nearest parallel edge, so the two lines
 * coincide. Corners are ignored: a shared X or Y on one end of the edge is
 * not a line alignment. Returns the moved first endpoint. An axis-aligned
 * hit sets `guideX` or `guideY` (the line the guide runs along). A diagonal
 * hit sets `guideLine` instead, so the guide follows that line rather than
 * drawing a horizontal and a vertical through a corner.
 */
export function snapEdgeToLine(x1, y1, x2, y2, edges, tolWorld) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const miss = {
    x: x1, y: y1, snapped: false,
    guideX: null, guideY: null, guideXPoint: null, guideYPoint: null, guideLine: null,
  };
  if (len < 1e-9) return miss;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  let best = null;
  let bestD = tolWorld;
  for (const edge of edges) {
    const ex = edge.x2 - edge.x1;
    const ey = edge.y2 - edge.y1;
    const elen = Math.hypot(ex, ey);
    if (elen < 1e-9) continue;
    const cross = ux * (ey / elen) - uy * (ex / elen);
    if (Math.abs(cross) > 1e-4) continue;
    const dist = (edge.x1 - x1) * nx + (edge.y1 - y1) * ny;
    const ad = Math.abs(dist);
    if (ad <= bestD) {
      bestD = ad;
      best = { edge, dist };
    }
  }
  if (!best) return miss;
  const x = x1 + best.dist * nx;
  const y = y1 + best.dist * ny;
  const foot = closestOnSeg(best.edge, x, y);
  // The foot is what a gap string names. Without the edge's kind it reads as
  // a bare length, so a face alignment cannot say "face - wall".
  if (best.edge.kind) foot.kind = best.edge.kind;
  if (best.edge.category != null) foot.category = best.edge.category;
  const vertical = Math.abs(ux) < 1e-6;
  const horizontal = Math.abs(uy) < 1e-6;
  return {
    x,
    y,
    snapped: true,
    guideX: vertical ? x : null,
    guideY: horizontal ? y : null,
    guideXPoint: vertical ? foot : null,
    guideYPoint: horizontal ? foot : null,
    guideLine: vertical || horizontal ? null : {
      x1: best.edge.x1, y1: best.edge.y1, x2: best.edge.x2, y2: best.edge.y2, point: foot,
    },
  };
}

/**
 * The single nearest corner or edge point, and the signed offset from it.
 *
 * Both axes come from that one origin so the L-shaped gap cannot meet in
 * empty space (which happens if nearest-X and nearest-Y are different
 * objects). Empty `targets`/`edges` yields null guides.
 */
export function nearestAlignments(x, y, targets, edges = []) {
  let nearest = null;
  let bestD = Infinity;
  for (const p of targets) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestD) {
      bestD = d;
      nearest = p;
    }
  }
  for (const edge of edges) {
    const p = closestOnSeg(edge, x, y);
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestD) {
      bestD = d;
      nearest = p;
    }
  }
  if (!nearest) {
    return {
      nearest: null,
      dist: Infinity,
      guideX: null,
      guideY: null,
      dx: null,
      dy: null,
    };
  }
  return {
    nearest,
    dist: bestD,
    guideX: nearest.x,
    guideY: nearest.y,
    dx: x - nearest.x,
    dy: y - nearest.y,
  };
}

/**
 * The four directions a live measurement can be pinned to. `up` is -Y
 * because the canvas draws +Y down the screen, so "up" means what the user
 * sees, not what the axis sign says.
 */
export const PROBE_VECTORS = {
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
};

/**
 * Cast an axis-aligned ray from (x, y) towards `dir` and return the first
 * edge it crosses as `{ dist, hit, dir }`.
 *
 * This is what makes a measurement answer "how far to the object on *that*
 * side" rather than nearestAlignments' "how far to the closest object in any
 * direction": the nearest object can only ever be on one side of each axis,
 * so a gap below a point is invisible whenever something above it is closer.
 * Null means that side is empty - the caller draws a faded string for it
 * instead of silently dropping the dimension.
 */
export function probeDirection(x, y, dir, edges = []) {
  const v = PROBE_VECTORS[dir];
  if (!v) return null;
  const horizontal = v.dy === 0;
  let best = null;
  for (const edge of edges) {
    // Param along the edge where it crosses the ray's own line. An edge
    // parallel to the ray has no single crossing, so it is skipped.
    const from = horizontal ? edge.y1 : edge.x1;
    const to = horizontal ? edge.y2 : edge.x2;
    const span = to - from;
    if (Math.abs(span) < 1e-9) continue;
    const t = ((horizontal ? y : x) - from) / span;
    if (t < 0 || t > 1) continue;
    const hit = {
      x: edge.x1 + (edge.x2 - edge.x1) * t,
      y: edge.y1 + (edge.y2 - edge.y1) * t,
    };
    const dist = horizontal ? (hit.x - x) * v.dx : (hit.y - y) * v.dy;
    if (dist <= 1e-6) continue; // behind the ray, or the point is on the edge
    if (!best || dist < best.dist) best = { dist, hit, dir, edge };
  }
  return best;
}

/**
 * How far it is from (x, y) to where `edge` ends in direction `dir`.
 *
 * This is the other half of a pinned measurement: once the user has asked
 * for the wall on their left, "up" means how far up *that wall* they are,
 * the way you would dimension off it on paper. A plain ray upwards would
 * instead report whatever unrelated object happens to be overhead, or
 * nothing at all when the wall is the only thing on the sheet.
 *
 * Null when the edge only ends the other way (so the caller can fade).
 */
export function probeAlongEdge(x, y, dir, edge) {
  const v = PROBE_VECTORS[dir];
  if (!v || !edge) return null;
  const horizontal = v.dy === 0;
  const ends = horizontal
    ? [{ x: edge.x1, y }, { x: edge.x2, y }]
    : [{ x, y: edge.y1 }, { x, y: edge.y2 }];
  let best = null;
  for (const hit of ends) {
    const dist = horizontal ? (hit.x - x) * v.dx : (hit.y - y) * v.dy;
    if (dist <= 1e-6) continue;
    if (!best || dist < best.dist) best = { dist, hit, dir, edge, alongEdge: true };
  }
  return best;
}

const ON_EDGE_TOL = 1e-4;

/**
 * Measure along an edge the point is already sitting on - the wall a
 * foundation is being drawn under, for example. A ray in `dir` cannot
 * cross that edge (it is parallel, and the point is on it), so without
 * this a pinned up/down next to a vertical wall reports empty even though
 * the thing being dimensioned is under the cursor.
 */
export function probeAlongOccupiedEdge(x, y, dir, edges = []) {
  let best = null;
  for (const edge of edges) {
    const on = closestOnSeg(edge, x, y);
    if (Math.hypot(on.x - x, on.y - y) > ON_EDGE_TOL) continue;
    const along = probeAlongEdge(x, y, dir, edge);
    if (!along) continue;
    if (!best || along.dist < best.dist) best = along;
  }
  return best;
}

/**
 * Resolve pinned live measurements from (x, y). Direct rays first; a miss
 * then measures along the edge under the cursor; a miss after that uses
 * an edge another pinned axis already hit ("the wall on my left, and how
 * far up it I am"). `to: null` means that side is empty.
 */
export function resolveProbes(x, y, sides, edges = []) {
  if (!sides.length) return [];
  const direct = sides.map((side) => ({ side, found: probeDirection(x, y, side, edges) }));
  const reference = direct.find((d) => d.found)?.found ?? null;
  return direct.map(({ side, found }) => {
    if (found) return { side, from: { x, y }, to: found.hit, dist: found.dist };
    const alongHere = probeAlongOccupiedEdge(x, y, side, edges);
    if (alongHere) return { side, from: { x, y }, to: alongHere.hit, dist: alongHere.dist };
    const along = reference ? probeAlongEdge(reference.hit.x, reference.hit.y, side, reference.edge) : null;
    if (along) return { side, from: reference.hit, to: along.hit, dist: along.dist };
    return { side, from: { x, y }, to: null, dist: null };
  });
}

/**
 * Given the set of a linear object's own endpoints (already offset by a
 * candidate drag delta), find whichever one snaps with the smallest
 * correction, so a wall can be nudged onto a neighbour without the drag
 * feeling like it fights the mouse.
 */
export function bestEndpointSnap(points, targets, tolWorld) {
  let best = null;
  for (const p of points) {
    const s = snapPoint(p.x, p.y, targets, tolWorld);
    if (!s.snapped) continue;
    const dx = s.x - p.x;
    const dy = s.y - p.y;
    const mag = Math.hypot(dx, dy);
    if (!best || mag < best.mag) best = { dx, dy, mag, guide: s };
  }
  return best;
}

/**
 * Snap a wall or beam that is being translated as a whole.
 *
 * Centreline ends still join other centreline ends and corners. Each face of
 * the moving wall — both long faces and both end faces — also pulls onto a
 * parallel face, so a side can sit flush on another wall's end and an end can
 * sit flush on another wall's side. The two axes are chosen separately: the
 * nearer correction wins, which keeps the centreline when that is the closer
 * one and still lets the other axis land on a face.
 *
 * `seg` is the centreline already shifted by the raw drag. `thickness` is the
 * drawn thickness (0 for a beam, which then has no faces). Returns the same
 * `{ dx, dy, mag, guide }` shape as `bestEndpointSnap`, or null when nothing
 * is within reach. `dx`/`dy` are the further correction to add to the drag.
 */
export function bestLinearMoveSnap(seg, thickness, targets, edges, tolWorld) {
  let bestX = null;
  let bestY = null;
  let full = null;

  const consider = (dx, dy, guide) => {
    // A diagonal line cannot be split into X and Y without sliding along it.
    if (guide.guideLine) {
      const mag = Math.hypot(dx, dy);
      if (!full || mag < full.mag) full = { dx, dy, mag, guide };
      return;
    }
    if (guide.guideX != null) {
      const mag = Math.abs(dx);
      if (!bestX || mag < bestX.mag) bestX = { dx, dy: 0, mag, guide };
    }
    if (guide.guideY != null) {
      const mag = Math.abs(dy);
      if (!bestY || mag < bestY.mag) bestY = { dx: 0, dy, mag, guide };
    }
  };

  const ends = bestEndpointSnap(
    [{ x: seg.x1, y: seg.y1 }, { x: seg.x2, y: seg.y2 }],
    targets,
    tolWorld,
  );
  if (ends) consider(ends.dx, ends.dy, ends.guide);

  for (const face of faceEdges(seg, thickness)) {
    const hit = snapEdgeToLine(face.x1, face.y1, face.x2, face.y2, edges, tolWorld);
    if (!hit.snapped) continue;
    consider(hit.x - face.x1, hit.y - face.y1, hit);
  }

  if (full) {
    const xMag = bestX ? bestX.mag : Infinity;
    const yMag = bestY ? bestY.mag : Infinity;
    if (full.mag <= xMag && full.mag <= yMag) return full;
  }
  if (!bestX && !bestY) return null;

  const dx = bestX ? bestX.dx : 0;
  const dy = bestY ? bestY.dy : 0;
  const guideX = bestX ? bestX.guide.guideX : null;
  const guideY = bestY ? bestY.guide.guideY : null;
  const guideXPoint = bestX ? bestX.guide.guideXPoint : null;
  const guideYPoint = bestY ? bestY.guide.guideYPoint : null;
  return {
    dx,
    dy,
    mag: Math.hypot(dx, dy),
    guide: {
      x: guideX != null ? guideX : (guideYPoint ? guideYPoint.x : seg.x1),
      y: guideY != null ? guideY : (guideXPoint ? guideXPoint.y : seg.y1),
      guideX,
      guideY,
      guideXPoint,
      guideYPoint,
      guideLine: null,
      snapped: true,
    },
  };
}

/** The nearer world axis, as a unit direction. Used when a floor has no previous edge yet. */
function nearerAxis(dx, dy) {
  if (Math.abs(dx) >= Math.abs(dy)) return { x: dx >= 0 ? 1 : -1, y: 0 };
  return { x: 0, y: dy >= 0 ? 1 : -1 };
}

/** Degrees from the nearest axis, and whether that axis is horizontal. */
function axisMiss(corner, x, y) {
  const dx = x - corner.x;
  const dy = y - corner.y;
  if (Math.hypot(dx, dy) < 1e-9) return null;
  const deg = Math.abs(Math.atan2(dy, dx) / DEG);
  const toHoriz = Math.min(deg, Math.abs(180 - deg));
  const toVert = Math.abs(90 - deg);
  return { horizontal: toHoriz <= toVert, deg: toHoriz <= toVert ? toHoriz : toVert };
}

function cornerKey(corner) {
  return `${Math.round(corner.x * 1e6)},${Math.round(corner.y * 1e6)}`;
}

/**
 * Pull one axis onto `corners` when the edge to that corner is within the
 * chain-jump catch of horizontal or vertical. `horizontal` chooses which
 * axis. The latch is the chain jump's, so a slope still places once the
 * pointer leaves it.
 */
function axisLock(x, y, corners, horizontal, latch) {
  const prev = horizontal ? { x: 1, y: 0 } : { x: 0, y: 1 };
  let best = null;
  for (const corner of corners || []) {
    if (![corner?.x, corner?.y].every(Number.isFinite)) continue;
    const miss = axisMiss(corner, x, y);
    if (!miss || miss.horizontal !== horizontal) continue;
    if (!best || miss.deg < best.deg) best = { corner, deg: miss.deg };
  }
  if (!best) return { apply: false, latch: null };
  const key = cornerKey(best.corner);
  const state = latch && latch.key === key ? latch.state : null;
  const hit = chainAngleJump(best.corner, x, y, prev, state);
  return {
    apply: Boolean(hit.jumped && hit.kind === "straight"),
    coord: horizontal ? best.corner.y : best.corner.x,
    latch: hit.latch ? { key, state: hit.latch } : null,
  };
}

/** Axes a linear snap has already fixed, so a later corner lock does not pull the edge off that ray. */
function outlineHeldAxes(from, linear) {
  if (linear?.ortho === "x") return { x: false, y: true };
  if (linear?.ortho === "y") return { x: true, y: false };
  if (!from || linear?.latch?.freed) return { x: false, y: false };
  const sameX = Math.abs(linear.x - from.x) < 1e-7;
  const sameY = Math.abs(linear.y - from.y) < 1e-7;
  if (sameX || sameY) return { x: sameX, y: sameY };
  if (linear?.jump) return { x: true, y: true };
  return { x: false, y: false };
}

/**
 * Where the next corner of a floor, room, or roof sketch lands.
 *
 * The same rules as a wall end. With no previous edge, the nearer axis
 * stands in, so the first side snaps straight the way the next side snaps
 * square. `corners` are the earlier corners of this outline. A free axis
 * locks to one of them when the edge between them is within the chain-jump
 * catch of horizontal or vertical — the third corner of a rectangle then
 * meets the first, and closing does not leave the far side slanted.
 * An exact join, or an alignment already on an axis, is kept.
 */
export function snapOutlineCorner(wx, wy, opts = {}) {
  const join = opts.join || { snapped: false, x: wx, y: wy, guideX: null, guideY: null };
  const from = opts.from || null;
  let prev = opts.prev;
  if (from && Math.hypot(prev?.x || 0, prev?.y || 0) < 1e-9) {
    prev = nearerAxis(wx - from.x, wy - from.y);
  }
  const linear = snapLinearEnd(wx, wy, { ...opts, from, prev, join });
  if (!from) return { ...linear, cornerLatch: null };
  let held = outlineHeldAxes(from, linear);
  if (isExactPointSnap(join) || (join.snapped && join.guideX != null)) held = { ...held, x: true };
  if (isExactPointSnap(join) || (join.snapped && join.guideY != null)) held = { ...held, y: true };
  let x = linear.x;
  let y = linear.y;
  let cornerLatch = { h: null, v: null };
  if (!held.y) {
    const lock = axisLock(x, y, opts.corners, true, opts.cornerLatch?.h);
    if (lock.apply) y = lock.coord;
    cornerLatch.h = lock.latch;
  }
  if (!held.x) {
    const lock = axisLock(x, y, opts.corners, false, opts.cornerLatch?.v);
    if (lock.apply) x = lock.coord;
    cornerLatch.v = lock.latch;
  }
  return { ...linear, x, y, cornerLatch };
}

/**
 * Where a dragged corner of a floor, room, or roof lands.
 *
 * `neighbors` are the two corners joined to this one. `{ x, y, prev, latch }`
 * — `prev` is the edge beyond that neighbour, so this edge can square to it.
 * Each neighbour is snapped as a wall end would be, and a horizontal lock
 * from one combines with a vertical lock from the other. A far corner in
 * `corners` can still take a free axis. Shift (`ortho`) keeps the nearer
 * axis from each neighbour.
 */
export function snapDraggedOutlineCorner(wx, wy, opts = {}) {
  const join = opts.join || { snapped: false, x: wx, y: wy, guideX: null, guideY: null };
  const neighbors = opts.neighbors || [];
  const blank = { snapped: false, x: wx, y: wy, guideX: null, guideY: null };
  if (isExactPointSnap(join) || (join.snapped && (join.guideX != null || join.guideY != null))) {
    const point = applyNicePoint(wx, wy, { ...opts, join });
    return { ...point, latches: neighbors.map(() => null), cornerLatch: null, latch: null, jump: null, angle: null };
  }
  if (!neighbors.length) {
    const point = applyNicePoint(wx, wy, { ...opts, join });
    return { ...point, latches: [], cornerLatch: null, latch: null, jump: null, angle: null };
  }

  let axisX = null;
  let axisY = null;
  let diagonal = null;
  const latches = [];
  for (const neighbor of neighbors) {
    const prev = Math.hypot(neighbor.prev?.x || 0, neighbor.prev?.y || 0) > 1e-9
      ? neighbor.prev
      : nearerAxis(wx - neighbor.x, wy - neighbor.y);
    const end = snapLinearEnd(wx, wy, {
      ...opts,
      from: { x: neighbor.x, y: neighbor.y },
      prev,
      latch: neighbor.latch || null,
      join: blank,
      ortho: Boolean(opts.ortho),
    });
    latches.push(end.latch || null);
    if (opts.ortho) {
      if (end.ortho === "x") {
        const mag = Math.abs(wy - neighbor.y);
        if (!axisY || mag < axisY.mag) axisY = { y: neighbor.y, mag };
      } else if (end.ortho === "y") {
        const mag = Math.abs(wx - neighbor.x);
        if (!axisX || mag < axisX.mag) axisX = { x: neighbor.x, mag };
      }
      continue;
    }
    if (end.latch?.freed) continue;
    const onX = Math.abs(end.x - neighbor.x) < 1e-7;
    const onY = Math.abs(end.y - neighbor.y) < 1e-7;
    if (onX) {
      const mag = Math.abs(neighbor.x - wx);
      if (!axisX || mag < axisX.mag) axisX = { x: neighbor.x, mag };
    }
    if (onY) {
      const mag = Math.abs(neighbor.y - wy);
      if (!axisY || mag < axisY.mag) axisY = { y: neighbor.y, mag };
    }
    if (!onX && !onY && end.jump) {
      const mag = Math.hypot(end.x - wx, end.y - wy);
      if (!diagonal || mag < diagonal.mag) diagonal = { x: end.x, y: end.y, mag };
    }
  }

  let x = wx;
  let y = wy;
  let held = { x: false, y: false };
  if (axisX || axisY) {
    const tolWorld = opts.tolWorld ?? 0;
    const minStep = opts.minStep ?? NICE_MIN_STEP_M;
    x = axisX ? axisX.x : snapCoord(wx, opts.originsX || [0], tolWorld, minStep);
    y = axisY ? axisY.y : snapCoord(wy, opts.originsY || [0], tolWorld, minStep);
    held = { x: Boolean(axisX), y: Boolean(axisY) };
  } else if (diagonal) {
    x = diagonal.x;
    y = diagonal.y;
    held = { x: true, y: true };
  } else {
    const point = applyNicePoint(wx, wy, { ...opts, join: blank });
    x = point.x;
    y = point.y;
  }

  const neighborKeys = new Set(neighbors.map((neighbor) => cornerKey(neighbor)));
  const far = (opts.corners || []).filter((corner) => corner && !neighborKeys.has(cornerKey(corner)));
  let cornerLatch = { h: null, v: null };
  if (!held.y) {
    const lock = axisLock(x, y, far, true, opts.cornerLatch?.h);
    if (lock.apply) y = lock.coord;
    cornerLatch.h = lock.latch;
  }
  if (!held.x) {
    const lock = axisLock(x, y, far, false, opts.cornerLatch?.v);
    if (lock.apply) x = lock.coord;
    cornerLatch.v = lock.latch;
  }
  return { x, y, latches, cornerLatch, latch: null, jump: null, angle: null };
}
