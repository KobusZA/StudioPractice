// Level lines in a section or an elevation. Every level is a horizontal line
// at its height, with a head at the right-hand end carrying the level's name
// and its height from L0, the way Revit draws them. Clicking a head edits that
// level; Insert level turns a click at a height into a new level. This file is
// the pure part: which lines, their words, where the heads go, and screen to
// height. massing.js paints them and ui.js does the editing.

import { isReferenceLevel, levelDisplayName, railLabelYs, sectionMm } from "./level-view.js";

/** Heads closer than this, in pixels, are spread apart with a leader. */
export const LEVEL_HEAD_GAP_PX = 30;

/** Heights an inserted level snaps to while it is placed, metres. */
export const LEVEL_INSERT_STEP_M = 0.05;

/**
 * The lines a section draws, lowest first: `{ id, elevation, name, height,
 * kind }`. `kind` is "storey", "split" or "reference", so a reference level
 * (NGL) can be drawn lighter. A level without a height is left out.
 */
export function sectionLevelLines(levels) {
  return (levels || [])
    .filter((l) => Number.isFinite(l?.elevation))
    .map((l) => {
      const d = levelDisplayName(l);
      return {
        id: l.id,
        elevation: l.elevation,
        name: d.code ? `${d.code} ${d.name}` : d.name,
        height: sectionMm(l.elevation, true),
        kind: isReferenceLevel(l) ? "reference" : l.parentId ? "split" : "storey",
      };
    })
    .sort((a, b) => a.elevation - b.elevation);
}

/** Screen y of a height in a section view. `frame` is `{ cy, originV, scale }`. */
export function levelScreenY(elevation, frame) {
  return frame.cy - (elevation - frame.originV) * frame.scale;
}

/** The height at screen y in a section view: the inverse of `levelScreenY`. */
export function screenYToElevation(sy, frame) {
  return frame.originV + (frame.cy - sy) / frame.scale;
}

/**
 * Where each head's words sit, in screen y, the same order as `lines`. A head
 * stays on its line unless it would crowd the one next to it.
 */
export function levelHeadYs(lines, frame, height) {
  const ideal = lines.map((l) => levelScreenY(l.elevation, frame));
  return railLabelYs(ideal, LEVEL_HEAD_GAP_PX, 14, Math.max(14, height - 14));
}

/** The id of the level whose head box contains (sx, sy), or null. `heads` are `{ id, x0, x1, y0, y1 }`. */
export function hitLevelHead(heads, sx, sy) {
  for (let i = (heads || []).length - 1; i >= 0; i -= 1) {
    const h = heads[i];
    if (sx >= h.x0 && sx <= h.x1 && sy >= h.y0 && sy <= h.y1) return h.id;
  }
  return null;
}

/** A clicked height as a level height: snapped to 50 mm, in metres. */
export function snapInsertElevation(elevation, step = LEVEL_INSERT_STEP_M) {
  if (!Number.isFinite(elevation)) return null;
  return Math.round(Math.round(elevation / step) * step * 1000) / 1000;
}

/**
 * A name to start an inserted level with: "L<n>" for the storey count above
 * L0 at that height, else "Level <n>". Never one the job already uses. The
 * person can type over it; it is a label, not a fact about the building.
 */
export function suggestLevelName(levels, elevation) {
  const taken = new Set((levels || []).flatMap((l) => [String(l.id).toLowerCase(), String(l.name ?? "").toLowerCase()]));
  const storeysBelow = (levels || []).filter(
    (l) => Number.isFinite(l.elevation) && !isReferenceLevel(l) && !l.parentId && l.elevation >= 0 && l.elevation < elevation - 1e-6
  ).length;
  const first = elevation >= 0 ? `L${storeysBelow}` : null;
  if (first && !taken.has(first.toLowerCase())) return first;
  for (let n = 1; n < 1000; n += 1) {
    const name = `Level ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
  return "";
}
