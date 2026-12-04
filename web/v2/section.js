// Section view: a vertical cut through compile()'s massing faces.
//
// Same extrusion Camera and 3D already use - not a second model. Every cut
// is also saved as a named view (below), so `sheets.js` can draft it onto a
// sheet's viewport later (Output > Print > Sheets) without re-deriving it. The
// cut itself is a viewing plane the user placed. The line is the cut; a third
// click says which side to look toward. Left of the stroke is the default
// when that click lands on the line.

import { nid } from "./model.js";

export const SECTION_FAR_M = 20;
export const SECTION_U_PAD = 0.4;
/** How far a "cut only" section still looks, so the sliced faces remain and everything behind them drops out. */
export const SECTION_CUT_ONLY_M = 0.02;

/** The depth a section actually shows. Cut only keeps a sliver on the line; a missing depth is the 20 m default. */
export function sectionViewFar(cut) {
  if (cut?.cutOnly) return SECTION_CUT_ONLY_M;
  const far = Number(cut?.far);
  return far > 0 ? far : SECTION_FAR_M;
}

function xy(p) {
  if (Array.isArray(p)) return [Number(p[0]), Number(p[1])];
  return [Number(p?.x), Number(p?.y)];
}

/**
 * Two plan clicks become a vertical cut. Look is 90° CCW from A→B, so the
 * view looks to the left of the stroke. Returns null when the clicks are
 * the same point.
 */
export function sectionFromClicks(a, b, far = SECTION_FAR_M) {
  const [ax, ay] = xy(a);
  const [bx, by] = xy(b);
  if (![ax, ay, bx, by].every(Number.isFinite)) return null;
  const dx = bx - ax;
  const dy = by - ay;
  const length = Math.hypot(dx, dy);
  if (length < 0.2) return null;
  const tx = dx / length;
  const ty = dy / length;
  return {
    mode: "section",
    origin: [ax, ay],
    along: [tx, ty],
    look: [-ty, tx],
    length,
    far: Number(far) > 0 ? Number(far) : SECTION_FAR_M,
  };
}

/** Signed side of `p` against the stroke A→B. Positive is the default look. */
export function sectionSide(a, b, p) {
  const [ax, ay] = xy(a);
  const [bx, by] = xy(b);
  const [px, py] = xy(p);
  if (![ax, ay, bx, by, px, py].every(Number.isFinite)) return 0;
  return (bx - ax) * (py - ay) - (by - ay) * (px - ax);
}

/**
 * The cut along A→B that looks toward `side`. A point on the left, or on the
 * line itself, keeps A→B. A point on the right is the same line drawn B→A.
 */
export function sectionFacing(a, b, side) {
  if (sectionSide(a, b, side) < 0) return sectionFromClicks(b, a);
  return sectionFromClicks(a, b);
}

/** The same line, looking the other way. */
export function flipSectionCut(cut) {
  if (!cut || cut.mode !== "section") return null;
  const [ox, oy] = cut.origin;
  const along = cut.along;
  if (!along || along.length < 2) return null;
  const end = [ox + along[0] * cut.length, oy + along[1] * cut.length];
  const flipped = sectionFromClicks(end, [ox, oy], cut.far);
  if (flipped && cut.cutOnly) flipped.cutOnly = true;
  return flipped;
}

export function sectionDot(p, origin, n) {
  return (p[0] - origin[0]) * n[0] + (p[1] - origin[1]) * n[1];
}

function lerp3(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

/** Keep vertices with n · (p − origin) ≥ keepMin. One plane per call. */
export function clipPolyHalfspace(pts, origin, n, keepMin = 0) {
  if (!pts?.length) return [];
  const out = [];
  const count = pts.length;
  for (let i = 0; i < count; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % count];
    const da = sectionDot(a, origin, n);
    const db = sectionDot(b, origin, n);
    const ain = da >= keepMin - 1e-6;
    const bin = db >= keepMin - 1e-6;
    if (ain && bin) out.push(b);
    else if (ain && !bin) {
      out.push(lerp3(a, b, (keepMin - da) / (db - da)));
    } else if (!ain && bin) {
      out.push(lerp3(a, b, (keepMin - da) / (db - da)));
      out.push(b);
    }
  }
  return out;
}

function clipBetween(pts, origin, n, min, max) {
  let next = clipPolyHalfspace(pts, origin, n, min);
  next = clipPolyHalfspace(next, origin, [-n[0], -n[1]], -max);
  return next;
}

// A poche hatch is the solid the plane slices, not every face that merely
// touches the plane on its way into the look volume. Receding wall sides and
// roof slopes do touch the cut, then run metres beyond it; flattening them
// (dropping depth) makes a sliver, and hatching that sliver sprays 45° lines
// across the elevation.
const CUT_BAND_M = 0.45;

function faceOnCut(pts, origin, look) {
  let minD = Infinity;
  let maxD = -Infinity;
  for (const p of pts) {
    const d = sectionDot(p, origin, look);
    minD = Math.min(minD, d);
    maxD = Math.max(maxD, d);
  }
  return minD < 0.02 && maxD > -0.02 && (maxD - minD) < CUT_BAND_M;
}

/**
 * Clip massing faces to the finite section volume: on the look side of the
 * cut, within the drawn length, and no deeper than `far`.
 */
export function clipFacesForSection(faces, cut) {
  if (!cut || cut.mode !== "section") return [];
  const origin = cut.origin;
  const along = cut.along;
  const look = cut.look;
  const length = cut.length;
  const far = sectionViewFar(cut);
  const out = [];
  for (const face of faces || []) {
    const src = face.pts || [];
    if (src.length < 3) continue;
    const cutHit = faceOnCut(src, origin, look);
    let pts = clipBetween(src, origin, look, 0, far);
    pts = clipBetween(pts, origin, along, -SECTION_U_PAD, length + SECTION_U_PAD);
    if (pts.length < 3) continue;
    out.push({ ...face, pts, cut: cutHit });
  }
  return out;
}

export function sectionUV(p, cut) {
  const u = sectionDot(p, cut.origin, cut.along);
  const v = p[2];
  const depth = sectionDot(p, cut.origin, cut.look);
  return [u, v, depth];
}

export function projectSectionPoint(x, y, z, cut, originU, originV, scale, cx, cy) {
  const [u, v, depth] = sectionUV([x, y, z], cut);
  return [cx + (u - originU) * scale, cy - (v - originV) * scale, depth];
}

// --- persisted sections (Document > Views > Section) -----------------------
//
// The Section tool always makes a new one, the same as Revit: a cut is its
// own view from the moment it is drawn, not a scratch value the quick look
// discards on close. That permanence is what Sheets (Output > Print,
// "placing a section view on a sheet, once sheets exist") needed - sheets.js
// can now point a sheet's one viewport at a named section instead of only
// ever the plan.

export function ensureSections(doc) {
  if (!Array.isArray(doc.sections)) doc.sections = [];
  return doc.sections;
}

/** A section's number is fixed when it is made and never handed out again,
 * so deleting Section 5 of 124 does not renumber the rest or reuse 5.
 * `doc.sectionCount` is the highest number given so far; names and numbers
 * already in the file count too, for documents saved before it existed. */
export function nextSectionNumber(doc) {
  let top = Number.isInteger(doc?.sectionCount) && doc.sectionCount > 0 ? doc.sectionCount : 0;
  for (const s of doc?.sections || []) {
    if (Number.isInteger(s?.number)) top = Math.max(top, s.number);
    const m = /^Section (\d+)$/.exec(s?.name || "");
    if (m) top = Math.max(top, Number(m[1]));
  }
  return top + 1;
}

/** `cut` must be a `sectionFromClicks()` result; a malformed one is refused
 * rather than saved half-formed, the same rule `createSheet` applies to an
 * unknown paper size. */
export function createSection(doc, cut, { name } = {}) {
  if (!cut || cut.mode !== "section") return { ok: false, reason: "not a section cut" };
  const number = nextSectionNumber(doc);
  const sections = ensureSections(doc);
  const section = { id: nid("sec"), number, name: name || `Section ${number}`, cut };
  sections.push(section);
  doc.sectionCount = number;
  return { ok: true, section };
}

export function removeSection(doc, sectionId) {
  const sections = ensureSections(doc);
  const idx = sections.findIndex((s) => s.id === sectionId);
  if (idx < 0) return false;
  sections.splice(idx, 1);
  return true;
}

export function sectionById(doc, sectionId) {
  return ensureSections(doc).find((s) => s.id === sectionId) || null;
}

/**
 * Spot levels a section prints: every room or floor compile() gave a
 * `spotLevel` ("FFL −0.170") that the cut line passes through. Each is
 * `{ id, text, u, v }`, placed over the widest stretch the cut crosses, at
 * the floor's elevation. A floor on its level has no `spotLevel`, so a plain
 * section prints nothing.
 */
export function sectionSpotLevels(payload, cut) {
  if (!cut || cut.mode !== "section") return [];
  const out = [];
  const [ox, oy] = cut.origin;
  const [ax, ay] = cut.along;
  for (const form of payload?.sketchForms || []) {
    if (!form.spotLevel || !Number.isFinite(form.elevation)) continue;
    const ring = (form.profileLoops?.[0]?.curves || []).map((c) => c.start).filter(Boolean);
    if (ring.length < 3) continue;
    const hits = [];
    for (let i = 0; i < ring.length; i += 1) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      // Signed distance of each end from the cut line; a sign change is a crossing.
      const dp = (p[0] - ox) * -ay + (p[1] - oy) * ax;
      const dq = (q[0] - ox) * -ay + (q[1] - oy) * ax;
      if ((dp > 0) === (dq > 0)) continue;
      const t = dp / (dp - dq);
      const x = p[0] + (q[0] - p[0]) * t;
      const y = p[1] + (q[1] - p[1]) * t;
      hits.push((x - ox) * ax + (y - oy) * ay);
    }
    hits.sort((a, b) => a - b);
    let best = null;
    for (let i = 0; i + 1 < hits.length; i += 2) {
      const lo = Math.max(hits[i], 0);
      const hi = Math.min(hits[i + 1], cut.length);
      if (hi - lo > 1e-3 && (!best || hi - lo > best.hi - best.lo)) best = { lo, hi };
    }
    if (best) out.push({ id: form.elementId, text: form.spotLevel, u: (best.lo + best.hi) / 2, v: form.elevation });
  }
  return out;
}

export function sectionFrame(faces, cut) {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const face of faces) {
    for (const p of face.pts) {
      const [u, v] = sectionUV(p, cut);
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
  }
  if (!Number.isFinite(minU)) {
    return { originU: cut.length / 2, originV: 1.4, span: Math.max(cut.length, 3) };
  }
  const span = Math.max(maxU - minU, maxV - minV, 1);
  return {
    originU: (minU + maxU) / 2,
    originV: (minV + maxV) / 2,
    span,
  };
}
