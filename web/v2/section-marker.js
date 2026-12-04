// Saved sections drawn on the plan. A section is a vertical cut through the
// whole building, so every floor plan it crosses carries the same marker: a
// numbered head at the start of the line, the line itself, and a tick at the
// far end. This file is the pure part: where the marker sits, what a click
// hits, and the edits (rename, depth, cut only). ui.js draws it and wires the clicks.
//
// Only the head is clickable until the section is selected. The cut line often
// runs over walls, and a click there has to keep selecting the wall. Once the
// head is selected, the dashed far edge can be dragged to change the depth.

import { parseLevelMm } from "./level-view.js";
import { sectionById } from "./section.js";

/** Shallowest and deepest a section may look, metres. */
export const SECTION_DEPTH_MIN_M = 0.1;
export const SECTION_DEPTH_MAX_M = 200;

/**
 * Where a section's marker sits in plan, metres. `headR` is the head's radius
 * in metres, which depends on the zoom, so the caller passes it. The head
 * centre is pushed back off the line's start so the line meets its edge.
 */
export function sectionMarkerGeometry(section, headR = 0.3) {
  const cut = section?.cut;
  if (!cut || cut.mode !== "section") return null;
  const [ox, oy] = cut.origin;
  const [tx, ty] = cut.along;
  const [lx, ly] = cut.look;
  const end = [ox + tx * cut.length, oy + ty * cut.length];
  return {
    a: [ox, oy],
    b: end,
    look: [lx, ly],
    head: [ox - tx * headR, oy - ty * headR],
    headR,
    // The far clip: how deep the section looks, drawn only when it is selected.
    far: [
      [ox + lx * cut.far, oy + ly * cut.far],
      [end[0] + lx * cut.far, end[1] + ly * cut.far],
    ],
  };
}

/** The number a head prints: the section's own, else the one in a "Section N" name, else null. */
export function sectionHeadLabel(section) {
  if (Number.isInteger(section?.number) && section.number > 0) return String(section.number);
  const m = /^Section (\d+)$/.exec(section?.name || "");
  return m ? m[1] : null;
}

/** The id of the section whose head is under (x, y), the newest first; null for none. */
export function hitSectionHead(sections, x, y, headR) {
  const list = Array.isArray(sections) ? sections : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const g = sectionMarkerGeometry(list[i], headR);
    if (!g) continue;
    if (Math.hypot(x - g.head[0], y - g.head[1]) <= headR * 1.25) return list[i].id;
  }
  return null;
}

/** A name typed for a section, or the one reason it cannot be used. */
export function validateSectionName(doc, sectionId, text) {
  const name = String(text ?? "").trim();
  if (!name) return { ok: false, message: "A section needs a name." };
  if (name.length > 40) return { ok: false, message: "Keep the section name to 40 characters or fewer." };
  const clash = (doc?.sections || []).find((s) => s.id !== sectionId && s.name.toLowerCase() === name.toLowerCase());
  if (clash) return { ok: false, message: `Another section is already called "${clash.name}".` };
  return { ok: true, name };
}

/** A depth typed in millimetres, as metres, or the one reason it cannot be used. */
export function validateSectionDepth(text) {
  const mm = parseLevelMm(text);
  if (mm === null) return { ok: false, message: "Enter the depth in millimetres, e.g. 20000." };
  const far = mm / 1000;
  if (far < SECTION_DEPTH_MIN_M) {
    return { ok: false, message: `A section must look at least ${SECTION_DEPTH_MIN_M * 1000} mm deep.` };
  }
  if (far > SECTION_DEPTH_MAX_M) {
    return { ok: false, message: `A section cannot look more than ${SECTION_DEPTH_MAX_M * 1000} mm deep.` };
  }
  return { ok: true, far };
}

/** Rename a section in place. The number never changes. Returns `{ ok, section }` or `{ ok: false, message }`. */
export function renameSection(doc, sectionId, text) {
  const section = sectionById(doc, sectionId);
  if (!section) return { ok: false, message: "That section no longer exists." };
  const checked = validateSectionName(doc, sectionId, text);
  if (!checked.ok) return checked;
  section.name = checked.name;
  return { ok: true, section };
}

/** Set how deep a section looks, in place. Returns `{ ok, section }` or `{ ok: false, message }`. */
export function setSectionDepth(doc, sectionId, text) {
  const section = sectionById(doc, sectionId);
  if (!section) return { ok: false, message: "That section no longer exists." };
  const checked = validateSectionDepth(text);
  if (!checked.ok) return checked;
  section.cut = { ...section.cut, far: checked.far };
  return { ok: true, section };
}

/** Metres along the look direction, clamped to the depths a section may use. */
export function sectionDepthAt(section, x, y) {
  const cut = section?.cut;
  if (!cut || cut.mode !== "section") return null;
  const [ox, oy] = cut.origin;
  const [lx, ly] = cut.look;
  const d = (x - ox) * lx + (y - oy) * ly;
  return Math.min(SECTION_DEPTH_MAX_M, Math.max(SECTION_DEPTH_MIN_M, d));
}

/**
 * The section id when (x, y) is on its dashed far edge, within tolM.
 * Cut only has no edge to drag. The cut line itself is never a hit.
 */
export function sectionDepthHit(section, x, y, tolM) {
  const cut = section?.cut;
  if (!cut || cut.mode !== "section" || cut.cutOnly) return null;
  const far = Number(cut.far);
  if (!(far > 0)) return null;
  const [ox, oy] = cut.origin;
  const [tx, ty] = cut.along;
  const [lx, ly] = cut.look;
  const u = (x - ox) * tx + (y - oy) * ty;
  const d = (x - ox) * lx + (y - oy) * ly;
  const tol = Math.max(0, Number(tolM) || 0);
  if (u < -tol || u > cut.length + tol) return null;
  if (Math.abs(d - far) > tol) return null;
  return section.id;
}

/**
 * Replace the cut line and the side it looks toward.
 * The depth and the cut-only choice stay as they were.
 */
export function setSectionLine(doc, sectionId, cut) {
  const section = sectionById(doc, sectionId);
  if (!section) return { ok: false, message: "That section no longer exists." };
  if (!cut || cut.mode !== "section") return { ok: false, message: "That is not a section line." };
  const next = { ...cut, far: section.cut.far };
  if (section.cut.cutOnly) next.cutOnly = true;
  else delete next.cutOnly;
  section.cut = next;
  return { ok: true, section };
}

/** Show the slice only, or bring the stored depth back. The typed depth is kept either way. */
export function setSectionCutOnly(doc, sectionId, on) {
  const section = sectionById(doc, sectionId);
  if (!section) return { ok: false, message: "That section no longer exists." };
  if (on) section.cut = { ...section.cut, cutOnly: true };
  else {
    const next = { ...section.cut };
    delete next.cutOnly;
    section.cut = next;
  }
  return { ok: true, section };
}
