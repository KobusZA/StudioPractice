// A wall's base and top, as Revit's four properties: base level and offset,
// top "Up to [a level]" with an offset, or a fixed height. One wall or many:
// a field the selection disagrees on reads VARIES, and a change sets it on
// every wall. Pure - ui.js pushes undo and persists.
//
// The top choice is "next" (up to the next storey, whichever that is - it
// follows a level inserted in between), a level id, or "fixed".

import { isReferenceLevel, levelDisplayName, sectionMm, wallTopLevel, wallTopRise } from "./level-view.js";
import { groundStorey } from "./floor-levels.js";

/** A field the selected walls do not agree on. */
export const VARIES = "varies";

const EPS = 1e-6;

function ordered(levels) {
  return [...(levels || [])].filter((l) => Number.isFinite(l?.elevation)).sort((a, b) => a.elevation - b.elevation);
}

/** "L1" for a user-named level, "02 First floor" for a template one. */
export function levelLabel(level) {
  if (!level) return "";
  const d = levelDisplayName(level);
  return d.code ? `${d.code} ${d.name}` : d.name;
}

/** Levels a wall may stand on: every level that is not a reference, bottom first. */
export function wallBaseChoices(levels) {
  return ordered(levels).filter((l) => !isReferenceLevel(l));
}

/** Levels a wall on `levelId` may run up to: every level above its base, bottom first. */
export function wallTopChoices(levels, levelId) {
  const base = (levels || []).find((l) => l.id === levelId);
  if (!Number.isFinite(base?.elevation)) return [];
  return ordered(levels).filter((l) => !isReferenceLevel(l) && l.elevation > base.elevation + EPS);
}

/**
 * One wall's base and top as the fields show them. `drawnHeight` is the wall
 * as built (walls.js), so a fixed top reads what it builds. `topLevel` is the
 * level the top resolves to, whichever the choice.
 */
export function wallBaseTop(levels, seg, levelId, drawnHeight = null) {
  const tied = seg?.top === "level-above" && !Number.isFinite(seg?.height);
  const resolved = tied ? wallTopLevel(levels, levelId, seg.topLevel ?? null) : null;
  const base = (levels || []).find((l) => l.id === levelId);
  const baseOffset = Number(seg?.baseOffset) || 0;
  const height = tied && resolved ? wallTopRise(levels, levelId, seg) : (Number.isFinite(drawnHeight) ? drawnHeight : null);
  let topChoice = "fixed";
  if (tied && resolved) topChoice = seg.topLevel && seg.topLevel === resolved.id ? seg.topLevel : "next";
  return {
    baseLevel: levelId ?? null,
    baseOffset,
    topChoice,
    topLevel: resolved?.id ?? null,
    topOffset: topChoice === "fixed" ? 0 : Number(seg.topOffset) || 0,
    height,
    baseElevation: Number.isFinite(base?.elevation) ? base.elevation + baseOffset : null,
  };
}

/** The fields for several walls: each one's common value, or VARIES. */
export function summariseBaseTop(rows) {
  if (!rows?.length) return null;
  const near = (a, b) => (a === null && b === null) || (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 5e-4);
  const pick = (key, same = (a, b) => a === b) => (rows.every((r) => same(r[key], rows[0][key])) ? rows[0][key] : VARIES);
  return {
    baseLevel: pick("baseLevel"),
    baseOffset: pick("baseOffset", near),
    topChoice: pick("topChoice"),
    topLevel: pick("topLevel"),
    topOffset: pick("topOffset", near),
    height: pick("height", near),
    count: rows.length,
  };
}

/**
 * Ids of the walls standing on `levelId`, for "Select all walls on this
 * level". `levelOf(seg)` is the wall's effective level; `eligible(seg)` says
 * whether a base and top apply (a strip footing has a depth instead).
 */
export function wallsOnLevel(segments, levelId, { levelOf = (s) => s.level, eligible = () => true } = {}) {
  if (!levelId) return [];
  return (segments || []).filter((seg) => seg && levelOf(seg) === levelId && eligible(seg)).map((seg) => seg.id);
}

// --- See where walls end ---------------------------------------------------

/** Fixed-height walls stand out in orange; level tops take these in stack order. */
export const WALL_TOP_FIXED_COLOUR = "#e07b00";
const WALL_TOP_PALETTE = ["#2f6fd0", "#2e9a4f", "#8a4fc7", "#1f9aa8", "#c23b6b"];

/** The colour for walls ending at `levelId`: L1 blue, L2 green, and so on up the stack. */
export function wallTopColour(levels, levelId) {
  if (!levelId) return WALL_TOP_FIXED_COLOUR;
  const stack = wallBaseChoices(levels);
  if (!stack.some((l) => l.id === levelId)) return WALL_TOP_FIXED_COLOUR;
  const n = WALL_TOP_PALETTE.length;
  // Counted up from the ground storey, so L1 is blue whatever lies below it;
  // the ground storey and anything lower take the palette from its far end.
  const ground = groundStorey(levels)?.elevation ?? 0;
  const above = stack.filter((l) => l.elevation > ground + EPS);
  const i = above.findIndex((l) => l.id === levelId);
  if (i >= 0) return WALL_TOP_PALETTE[i % n];
  const below = stack.filter((l) => l.elevation <= ground + EPS).reverse();
  return WALL_TOP_PALETTE[n - 1 - (below.findIndex((l) => l.id === levelId) % n)];
}

/**
 * The legend for "Colour walls by top": one row per top among `rows`
 * (`{ topChoice, topLevel }` from `wallBaseTop`), levels bottom first and
 * fixed heights last, each `{ key, label, colour, count }`.
 */
export function wallTopLegend(levels, rows) {
  const counts = new Map();
  for (const row of rows || []) {
    const key = row?.topChoice === "fixed" || !row?.topLevel ? "fixed" : row.topLevel;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const out = [];
  for (const level of wallBaseChoices(levels)) {
    if (!counts.has(level.id)) continue;
    out.push({ key: level.id, label: `Up to ${levelLabel(level)}`, colour: wallTopColour(levels, level.id), count: counts.get(level.id) });
  }
  if (counts.has("fixed")) out.push({ key: "fixed", label: "Fixed height", colour: WALL_TOP_FIXED_COLOUR, count: counts.get("fixed") });
  return out;
}

/**
 * Walls on a fixed height that have a level above them they could run to -
 * usually a mistake once the levels are set. `rows` are `{ id, levelId,
 * fields }` where `fields` is that wall's `wallBaseTop`.
 */
export function fixedHeightWalls(levels, rows) {
  return (rows || []).filter((row) => row.fields?.topChoice === "fixed" && wallTopChoices(levels, row.levelId).length > 0);
}

/** The Check line for those walls, or null when there are none. */
export function fixedHeightMessage(count) {
  if (!count) return null;
  return count === 1
    ? "1 wall ends at a fixed height, not a level. If the level above moves, it will not follow."
    : `${count} walls end at a fixed height, not a level. If the levels above move, they will not follow.`;
}

/** `L0 → L1 · 3 000`, or `L0 · 2 700 fixed` - the label a wall shows on hover. */
export function wallTopLabel(levels, seg, levelId, drawnHeight = null) {
  const f = wallBaseTop(levels, seg, levelId, drawnHeight);
  const byId = (id) => (levels || []).find((l) => l.id === id);
  const off = (m) => (Math.abs(m) < 5e-4 ? "" : ` ${m > 0 ? "+" : "\u2212"} ${sectionMm(Math.abs(m))}`);
  const base = `${levelLabel(byId(f.baseLevel)) || f.baseLevel || "?"}${off(f.baseOffset)}`;
  const h = Number.isFinite(f.height) ? sectionMm(f.height) : "?";
  if (f.topChoice !== "fixed") return `${base} \u2192 ${levelLabel(byId(f.topLevel))}${off(f.topOffset)} \u00b7 ${h}`;
  return `${base} \u00b7 ${h} fixed`;
}

/**
 * Whether `patch` can be set on a wall, one message per cause. `patch` holds
 * any of `baseLevel`, `baseOffset`, `topChoice`, `topOffset`, `height`
 * (metres). `current` is that wall's `wallBaseTop`.
 */
export function validateBaseTop(levels, current, patch) {
  const next = { ...current, ...patch };
  const byId = (id) => (levels || []).find((l) => l.id === id);
  const base = byId(next.baseLevel);
  if (!base || isReferenceLevel(base)) return { ok: false, message: "That base level no longer exists." };
  if (!Number.isFinite(Number(next.baseOffset)) || Math.abs(Number(next.baseOffset)) > 20) {
    return { ok: false, message: "A base offset can be at most 20 000 mm either way." };
  }
  if (next.topChoice === "fixed") {
    if (!(Number(next.height) > 0)) return { ok: false, message: "Type the wall height in millimetres, more than 0." };
    if (next.height > 20) return { ok: false, message: "A wall can be at most 20 000 mm high." };
    return { ok: true };
  }
  let top;
  if (next.topChoice === "next") {
    top = wallTopLevel(levels, next.baseLevel, null);
    if (!top) return { ok: false, message: `There is no level above ${levelLabel(base)} to run up to. Use a fixed height.` };
  } else {
    top = byId(next.topChoice);
    if (!top) return { ok: false, message: "That top level no longer exists." };
    if (!(top.elevation > base.elevation + EPS)) {
      return { ok: false, message: `${levelLabel(top)} is not above ${levelLabel(base)}. Pick a top above the base.` };
    }
  }
  if (!Number.isFinite(Number(next.topOffset)) || Math.abs(Number(next.topOffset)) > 20) {
    return { ok: false, message: "A top offset can be at most 20 000 mm either way." };
  }
  const height = top.elevation + (Number(next.topOffset) || 0) - (base.elevation + (Number(next.baseOffset) || 0));
  if (!(height > EPS)) return { ok: false, message: "With those offsets the top of the wall is not above its base." };
  return { ok: true };
}

/**
 * Write `patch` onto `seg` (mutates). Call `validateBaseTop` first. A level
 * top clears the fixed height; a fixed top clears the level and its offset.
 */
export function applyBaseTop(seg, current, patch) {
  const next = { ...current, ...patch };
  const round = (m) => Math.round(m * 1e6) / 1e6;
  if ("baseLevel" in patch) seg.level = next.baseLevel;
  if (Math.abs(Number(next.baseOffset) || 0) < EPS) delete seg.baseOffset;
  else seg.baseOffset = round(Number(next.baseOffset));
  if (next.topChoice === "fixed") {
    seg.top = null;
    seg.height = round(Number(next.height));
    delete seg.topLevel;
    delete seg.topOffset;
    return seg;
  }
  seg.top = "level-above";
  seg.height = null;
  if (next.topChoice === "next") delete seg.topLevel;
  else seg.topLevel = next.topChoice;
  if (Math.abs(Number(next.topOffset) || 0) < EPS) delete seg.topOffset;
  else seg.topOffset = round(Number(next.topOffset));
  return seg;
}
