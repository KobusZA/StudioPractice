// Which storey a plan cut should ghost. The canvas still edits only the
// active level; this answers "what sits immediately below" so walls on an
// upper floor can be aligned to the footprint they sit on, and "what sits
// immediately above" so a foundation plan can see the walls it carries.

import { unplacePage } from "./sheet-set.js";

function orderedLevels(levels) {
  const list = Array.isArray(levels) ? levels : [];
  if (!list.every((l) => Number.isFinite(l.elevation))) return list;
  return [...list].sort((a, b) => a.elevation - b.elevation);
}

/** A reference level (e.g. NGL) is drawn in elevations and checks, but it is
 * not a storey and not a cut, so it never counts as a neighbour. */
export function isReferenceLevel(level) {
  return level?.kind === "reference";
}

function cutLevels(levels) {
  return orderedLevels(levels).filter((l) => !isReferenceLevel(l));
}

/** The storey immediately below `activeId`, or null at the bottom of the stack. */
export function lookDownLevelId(levels, activeId) {
  const ordered = cutLevels(levels);
  const i = ordered.findIndex((l) => l.id === activeId);
  if (i <= 0) return null;
  return ordered[i - 1].id;
}

/** The storey immediately above `activeId`, or null at the top of the stack. */
export function lookUpLevelId(levels, activeId) {
  const ordered = cutLevels(levels);
  const i = ordered.findIndex((l) => l.id === activeId);
  if (i < 0 || i >= ordered.length - 1) return null;
  return ordered[i + 1].id;
}

/**
 * Which neighbouring storey the plan should ghost, and which way we are
 * looking. Look-down wins: that is the Revit default and the usual case
 * (align this floor to the one it sits on). Look-up is only the fallback
 * when nothing sits below — a foundation cut, whose walls live on the
 * ground floor above it.
 */
export function ghostContext(levels, activeId) {
  const down = lookDownLevelId(levels, activeId);
  if (down) return { levelId: down, look: "down" };
  const up = lookUpLevelId(levels, activeId);
  if (up) return { levelId: up, look: "up" };
  return null;
}

/**
 * Storeys the "Levels on the plan" list offers, top to bottom: every cut
 * level except split levels, which draw with their parent storey.
 */
export function planShowableLevels(levels) {
  return cutLevels(levels).filter((l) => !l.parentId).reverse();
}

/**
 * Other levels the plan draws faded under the active one. `shown` is the
 * user's pick of level ids; null means they have not picked, and the plan
 * ghosts the neighbour as `ghostContext` says. An empty pick shows the
 * active level alone. Isolating the cut shows nothing else either way.
 */
export function fadedPlanLevels(levels, activeId, { isolate = false, shown = null } = {}) {
  if (isolate) return [];
  if (!Array.isArray(shown)) {
    const ghost = ghostContext(levels, activeId);
    return ghost ? [ghost] : [];
  }
  const picked = new Set(shown);
  return planShowableLevels(levels)
    .filter((l) => l.id !== activeId && picked.has(l.id))
    .reverse()
    .map((l) => ({ levelId: l.id, look: "down" }));
}

/** The user's pick after ticking or unticking `levelId`. Starting from no
 * pick, the faded levels on screen are the starting point. */
export function togglePlanLevel(levels, activeId, shown, levelId, on) {
  const current = Array.isArray(shown)
    ? shown.filter((id) => id !== activeId)
    : fadedPlanLevels(levels, activeId).map((f) => f.levelId);
  const next = current.filter((id) => id !== levelId);
  if (on && levelId !== activeId) next.push(levelId);
  return next;
}

// What "Show only this level" keeps. The neighbour ghost is never part of
// this cut. The tracing sheet stays: Hide sheet is how it leaves the plan.
// A floor or foundation plan keeps the whole storey. A ceiling plan keeps
// the ceiling and the walls it sits in. A roof plan keeps the roof: the
// walls and floors of that storey are the floor plan, and leaving them up
// is what reads as another level.

const CEILING_CUT_ROLES = new Set(["ceiling", "wall", "opening", "beam", "line"]);
const ROOF_CUT_ROLES = new Set(["roof"]);

/**
 * Whether `role` is drawn while "Show only this level" is on.
 * `stationKind` is the house-rail cut: "floor", "foundation", "ceiling", "roof".
 * Roles: floor, ceiling, roof, room, wall, beam, line, opening, item,
 * ghost, underlay, site.
 */
export function isolateShows(stationKind, role) {
  if (role === "ghost") return false;
  if (role === "site" || role === "underlay") return true;
  if (stationKind === "roof") return ROOF_CUT_ROLES.has(role);
  if (stationKind === "ceiling") return CEILING_CUT_ROLES.has(role);
  return true;
}

// --- How many template storeys the level switcher shows -------------------
//
// A job shows the ground floor, its foundation, and as many of the
// template's storeys above as `floorsRevealed` says. Add level (add-level.js)
// offers the next template storey as its suggestion and counts it here when
// the user takes it; any other level they add lives on `doc.levels`.

/** Non-foundation storeys, bottom to top - the ones Add level reveals
 * one at a time. A foundation (elevation < 0) is never counted as a
 * "floor" here; it is always part of the level switcher regardless of how
 * many storeys are revealed. */
export function storeyLevels(levels) {
  return cutLevels(levels).filter((l) => l.elevation >= 0 && !l.parentId);
}

/** The subset of `storeyLevels` that Add level is about: storeys the
 * template itself defines. A level the user inserted is never something to
 * reveal - it exists because they asked for it - so it neither consumes a
 * reveal slot nor raises the count of storeys still on offer. */
export function templateStoreyLevels(levels) {
  return storeyLevels(levels).filter((l) => !l.userSupplied);
}

/** How many storeys the template actually offers beyond the ground floor. */
export function floorsAvailableToAdd(levels) {
  return Math.max(0, templateStoreyLevels(levels).length - 1);
}

/**
 * Levels the switcher actually offers for a given `floorsRevealed`: every
 * foundation-kind level (always shown), the ground floor, one more template
 * storey per `floorsRevealed` on top of that, and every level the job added
 * itself. A job that has revealed nothing never sees every storey a shared
 * multi-storey template happens to define.
 */
export function visibleLevels(levels, floorsRevealed) {
  const all = orderedLevels(levels);
  const storeys = templateStoreyLevels(all);
  if (!storeys.length) return all;
  const revealed = floorsShown(levels, floorsRevealed);
  const shown = new Set(storeys.slice(0, 1 + revealed).map((l) => l.id));
  return all.filter((l) => l.elevation < 0 || l.userSupplied || shown.has(l.id));
}

/** How many template storeys above the ground floor are actually on screen.
 * A counter past what the template defines still only shows the storeys
 * `visibleLevels` would. */
export function floorsShown(levels, floorsRevealed) {
  return Math.max(0, Math.min(floorsRevealed || 0, floorsAvailableToAdd(levels)));
}

/** The template storey Add level most recently put on screen, or null
 * when the switcher is still ground floor and foundation only. */
export function topRevealedStorey(levels, floorsRevealed) {
  const n = floorsShown(levels, floorsRevealed);
  if (n < 1) return null;
  return templateStoreyLevels(levels)[n] || null;
}

/** True while Remove floor has a template storey it can hide. The ground
 * floor and the foundation are never one of those. */
export function canRemoveFloor(levels, floorsRevealed) {
  return topRevealedStorey(levels, floorsRevealed) != null;
}

/** `floorsRevealed` after one Remove floor. A counter past what the
 * template defines drops to the storey actually on screen, then hides it. */
export function floorsRevealedAfterRemove(levels, floorsRevealed) {
  return Math.max(0, floorsShown(levels, floorsRevealed) - 1);
}

/** The storey Remove floor would take, plus any split level hanging off it.
 * An inserted level you are standing on wins: that is the one you can see.
 * Otherwise it is the top storey Add level revealed. Null when neither
 * exists — the ground floor and the foundation are not removable. */
export function floorRemovalTarget(levels, floorsRevealed, { activeLevelId } = {}) {
  const active = (levels || []).find((l) => l.id === activeLevelId);
  if (active?.userSupplied) {
    return {
      kind: "inserted",
      level: active,
      levelIds: levelAndSplits(levels, active.id),
      nextRevealed: floorsRevealed || 0,
    };
  }
  const level = topRevealedStorey(levels, floorsRevealed);
  if (!level) return null;
  return {
    kind: "revealed",
    level,
    levelIds: levelAndSplits(levels, level.id),
    nextRevealed: floorsRevealedAfterRemove(levels, floorsRevealed),
  };
}

function levelAndSplits(levels, id) {
  const ids = [id];
  for (const level of levels || []) {
    if (level.parentId === id && level.id !== id) ids.push(level.id);
  }
  return ids;
}

const FLOOR_OWNED = [
  ["segments", "wall", "walls"],
  ["rooms", "room", "rooms"],
  ["slabs", "floor slab", "floor slabs"],
  ["roofs", "roof", "roofs"],
  ["openings", "opening", "openings"],
  ["beams", "beam", "beams"],
  ["stairs", "staircase", "staircases"],
  ["lines", "line", "lines"],
  ["separations", "room separation", "room separations"],
  ["regions", "region", "regions"],
  ["finishRegions", "floor finish", "floor finishes"],
  ["finishRuns", "wall finish", "wall finishes"],
  ["items", "placed item", "placed items"],
  ["dimensions", "dimension", "dimensions"],
  ["notes", "note", "notes"],
  ["revisionClouds", "revision cloud", "revision clouds"],
  ["serviceNodes", "service point", "service points"],
];

function tally(n, one, many) {
  if (!n) return null;
  return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

function belongsTo(ids, obj) {
  return ids.has(obj?.level);
}

/**
 * Work that would disappear with these levels. Openings, finishes and
 * fittings count with the wall or slab they sit on, even when their own
 * level says something else. A sheet is counted apart from `gone`: it
 * leaves the plan and stays in the sheet list.
 */
export function floorWork(doc, levels, levelIds) {
  const ids = new Set(levelIds || []);
  const primary = levelIds?.[0];
  const walls = new Set((doc?.segments || []).filter((row) => belongsTo(ids, row)).map((row) => row.id));
  const slabs = new Set((doc?.slabs || []).filter((row) => belongsTo(ids, row)).map((row) => row.id));
  const gone = [];
  const countOf = (key) => {
    const rows = doc?.[key] || [];
    if (key === "openings") return rows.filter((row) => walls.has(row.wallId) || belongsTo(ids, row)).length;
    if (key === "finishRuns") return rows.filter((row) => walls.has(row.wallId) || belongsTo(ids, row)).length;
    if (key === "items") return rows.filter((row) => walls.has(row.wallId) || slabs.has(row.slabId) || belongsTo(ids, row)).length;
    if (key === "finishRegions") return rows.filter((row) => slabs.has(row.slabId) || belongsTo(ids, row)).length;
    if (key === "serviceNodes") return rows.filter((row) => belongsTo(ids, row)).length;
    return rows.filter((row) => belongsTo(ids, row)).length;
  };
  for (const [key, one, many] of FLOOR_OWNED) {
    const phrase = tally(countOf(key), one, many);
    if (phrase) gone.push(phrase);
  }
  const sheets = (doc?.sheetSet?.pages || []).filter((page) => ids.has(page.levelId)).length;
  const splits = (levels || [])
    .filter((level) => ids.has(level.id) && level.id !== primary)
    .map((level) => level.name || level.id);
  const ceiling = (levelIds || []).some((id) => Number.isFinite(doc?.sheetSet?.ceilingHeights?.[id]));
  const elevation = (levelIds || []).some((id) => Number.isFinite(doc?.levelElevations?.[id]));
  return {
    empty: gone.length === 0 && sheets === 0 && splits.length === 0 && !ceiling && !elevation,
    gone,
    sheets,
    splits,
    ceiling,
    elevation,
  };
}

function removalJoin(parts) {
  if (parts.length <= 1) return parts[0] || "";
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** The question Remove floor asks when the storey is not empty. */
export function floorRemovalMessage(name, work) {
  const sentences = [];
  if (work?.gone?.length) sentences.push(`${removalJoin(work.gone)} on it will be deleted.`);
  if (work?.sheets) {
    sentences.push(work.sheets === 1
      ? "1 sheet comes off this floor and stays in the sheet list."
      : `${work.sheets} sheets come off this floor and stay in the sheet list.`);
  }
  if (work?.splits?.length) {
    sentences.push(work.splits.length === 1
      ? `${work.splits[0]} is a split of this floor and is removed with it.`
      : `${removalJoin(work.splits)} are splits of this floor and are removed with it.`);
  }
  if (work?.ceiling) sentences.push("The ceiling height you typed for it is cleared.");
  if (work?.elevation) sentences.push("The elevation you typed for it is cleared.");
  sentences.push("The ground floor stays.");
  return sentences.join(" ");
}

/**
 * Hide the top added floor, or delete an inserted level, and take the work
 * on it with it. Mutates `doc`. A revealed template storey is not deleted
 * from the pack — `floorsRevealed` drops so the switcher stops offering it.
 * An inserted level is removed from `doc.levels`. Sheets are unplaced, not
 * thrown out of the file.
 */
export function applyFloorRemoval(doc, target) {
  if (!doc || !target?.levelIds?.length) return doc;
  const ids = new Set(target.levelIds);
  const walls = new Set((doc.segments || []).filter((row) => belongsTo(ids, row)).map((row) => row.id));
  const slabs = new Set((doc.slabs || []).filter((row) => belongsTo(ids, row)).map((row) => row.id));
  const removedIds = new Set([...walls, ...slabs]);
  const take = (key, extra = () => false) => {
    if (!Array.isArray(doc[key])) return;
    const stay = [];
    for (const row of doc[key]) {
      if (!belongsTo(ids, row) && !extra(row)) stay.push(row);
      else if (row?.id) removedIds.add(row.id);
    }
    doc[key] = stay;
  };
  for (const key of ["rooms", "segments", "slabs", "roofs", "beams", "stairs", "lines", "separations", "regions", "dimensions", "notes", "revisionClouds"]) {
    take(key);
  }
  // A wall that ran up to a removed level runs to the next storey up instead.
  for (const seg of doc.segments || []) {
    if (ids.has(seg.topLevel)) delete seg.topLevel;
  }
  take("openings", (row) => walls.has(row.wallId));
  take("finishRuns", (row) => walls.has(row.wallId));
  take("finishRegions", (row) => slabs.has(row.slabId));
  take("items", (row) => walls.has(row.wallId) || slabs.has(row.slabId));
  const nodeIds = new Set((doc.serviceNodes || []).filter((row) => belongsTo(ids, row)).map((row) => row.id));
  for (const id of nodeIds) removedIds.add(id);
  if (nodeIds.size) {
    doc.serviceEdges = (doc.serviceEdges || []).filter((edge) => !nodeIds.has(edge.fromNode) && !nodeIds.has(edge.toNode));
    doc.serviceNodes = doc.serviceNodes.filter((row) => !nodeIds.has(row.id));
    const live = new Set(doc.serviceNodes.map((row) => row.networkId));
    doc.serviceNetworks = (doc.serviceNetworks || []).filter((row) => live.has(row.id));
  }
  if (Array.isArray(doc.groups)) {
    doc.groups = doc.groups
      .map((group) => ({ ...group, members: (group.members || []).filter((member) => !removedIds.has(member.id)) }))
      .filter((group) => group.members.length >= 2);
  }
  if (Array.isArray(doc.levels)) doc.levels = doc.levels.filter((level) => !ids.has(level.id));
  if (doc.levelElevations) {
    for (const id of ids) delete doc.levelElevations[id];
  }
  if (doc.levelNames) {
    for (const id of ids) delete doc.levelNames[id];
  }
  const set = doc.sheetSet;
  if (set) {
    for (const page of set.pages || []) {
      if (!ids.has(page.levelId)) continue;
      if (page.placement) unplacePage(set, page.index);
      else page.levelId = null;
    }
    if (set.ceilingHeights) {
      for (const id of ids) delete set.ceilingHeights[id];
    }
    if (set.activeByLevel) {
      for (const id of ids) delete set.activeByLevel[id];
    }
  }
  if (target.kind === "revealed") doc.floorsRevealed = target.nextRevealed;
  return doc;
}

// --- Levels the user supplies --------------------------------------------
//
// PHILOSOPHY.md's second principle: the template defines the defaults, not
// the limits. Add level suggests the template's next storey; a builder doing
// a third storey, a split level or a different floor-to-floor supplies their
// own instead. An elevation the
// user types is a supplied fact, not a guess, so nothing here conflicts with
// "unknown is null" - and `floorToFloor`/`floorToCeiling` stay null on an
// inserted level precisely because the user was not asked for them.
//
// A user level lives on the document (`doc.levels`), never on the pack: the
// pack is regenerated from the template by build-pack.js, so writing into it
// would be overwritten on the next export and would also mean one firm's job
// could edit the shared catalog. The two stacks are merged for reading only.

/** The full level stack a document sees: the template's levels plus the ones
 * this document inserted, bottom to top. */
export function mergedLevels(packLevels, docLevels) {
  return orderedLevels([...(packLevels || []), ...(docLevels || [])]);
}

/**
 * Millimetres from what a person typed into a level height field, or null
 * when it is not a number. Heights are written the way South African drawings
 * write them, so a comma followed by exactly three digits is a thousands
 * separator ("3,000" is 3000, "-1,250" is -1250) and any other comma is a
 * decimal point ("3,5" is 3.5). Spaces ("3 000") and a trailing "mm" are
 * ignored. Never returns a guess: unreadable text is null.
 */
export function parseLevelMm(text) {
  const cleaned = String(text ?? "").replace(/[\s\u00a0]+/g, "").replace(/mm$/i, "");
  if (cleaned === "") return null;
  const grouped = /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned);
  const n = Number(grouped ? cleaned.replace(/,/g, "") : cleaned.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/**
 * Whether `spec` may be inserted into `levels`, with one distinct message per
 * cause (this codebase's convention - see modify.js). Deliberately absent: any
 * cap on how many levels a document may have. The template's count is a
 * default, and a storey limit would be exactly the kind of invented constraint
 * PHILOSOPHY.md exists to prevent.
 */
export function validateLevelInsert(levels, spec) {
  const name = String(spec?.name ?? "").trim();
  if (!name) return { ok: false, message: "Name the level, e.g. 03 L2." };

  const key = name.toLowerCase();
  const clash = (levels || []).find(
    (l) => String(l.id).toLowerCase() === key || String(l.name ?? "").toLowerCase() === key
  );
  if (clash) return { ok: false, message: `A level called "${clash.name || clash.id}" already exists.` };

  // `Number("")` is 0, so a blank field would otherwise read as ground level.
  const elevation = String(spec?.elevation ?? "").trim() === "" ? NaN : Number(spec.elevation);
  if (!Number.isFinite(elevation)) {
    return { ok: false, message: "Enter the level's elevation in millimetres above the ground floor, e.g. 6000." };
  }

  // Two levels at one elevation is the same problem compile.js's floor/ceiling
  // split already solves by offsetting a ceiling: two elements on one level
  // cannot share an elevation, so two levels cannot either.
  const sameHeight = (levels || []).find((l) => Number.isFinite(l.elevation) && Math.abs(l.elevation - elevation) < 1e-6);
  if (sameHeight) {
    return {
      ok: false,
      message: `"${sameHeight.name || sameHeight.id}" is already at ${Math.round(elevation * 1000)} mm; two levels cannot share an elevation.`,
    };
  }

  const parentId = spec?.parentId || null;
  if (parentId) {
    if (spec?.kind === "reference") return { ok: false, message: "A reference level is not a storey, so it has no parent storey." };
    const parent = (levels || []).find((l) => l.id === parentId);
    if (!parent) return { ok: false, message: `The parent storey "${parentId}" does not exist.` };
    if (parent.parentId || isReferenceLevel(parent)) {
      return { ok: false, message: `"${parent.name || parent.id}" is itself a split or reference level; pick a full storey as the parent.` };
    }
  }

  return { ok: true, message: `${name} at ${Math.round(elevation * 1000)} mm.` };
}

// --- Split levels ---------------------------------------------------------

/** The level whose plan draws `levelId`'s objects: its parent storey if it
 * has one, else itself. */
export function planLevelOf(levels, levelId) {
  const level = (levels || []).find((l) => l.id === levelId);
  return level?.parentId || levelId;
}

/** True if an object on `objLevelId` appears on the plan of `planLevelId`
 * (its own level, or a split level that names it as parent). */
export function onPlanOf(levels, objLevelId, planLevelId) {
  return objLevelId === planLevelId || planLevelOf(levels, objLevelId) === planLevelId;
}

/** "FFL -0.150" for a split level, relative to its parent storey's floor; null otherwise. */
export function fflLabel(levels, levelId) {
  const level = (levels || []).find((l) => l.id === levelId);
  const parent = level?.parentId && (levels || []).find((l) => l.id === level.parentId);
  if (!parent || !Number.isFinite(level.elevation) || !Number.isFinite(parent.elevation)) return null;
  const rel = level.elevation - parent.elevation;
  const sign = rel < 0 ? "\u2212" : rel > 0 ? "+" : "";
  return `FFL ${sign}${Math.abs(rel).toFixed(3)}`;
}

// --- Wall tops follow the level above -------------------------------------

/**
 * Height from `levelId`'s floor to the next storey above it, or null when
 * there is none (top storey). Reference and split levels are not storeys, so
 * a wall never tops out against them. A split level looks above its parent
 * storey: a wall on a -170 step still runs up to the next floor.
 */
export function levelAboveRise(levels, levelId) {
  const ordered = orderedLevels(levels);
  const self = ordered.find((l) => l.id === levelId);
  if (!self || !Number.isFinite(self.elevation)) return null;
  const parent = self.parentId ? ordered.find((l) => l.id === self.parentId) : null;
  const floor = Number.isFinite(parent?.elevation) ? Math.max(parent.elevation, self.elevation) : self.elevation;
  const above = ordered.find(
    (l) => l.elevation > floor + 1e-6 && !isReferenceLevel(l) && !l.parentId
  );
  return above ? above.elevation - self.elevation : null;
}

/**
 * The level a wall tied to a level runs up to: its chosen `topLevel` when
 * that is still above its base, else the next storey up (what "Up to level
 * above" always meant). Null when there is neither.
 */
export function wallTopLevel(levels, levelId, topLevel = null) {
  const ordered = orderedLevels(levels);
  const self = ordered.find((l) => l.id === levelId);
  if (!self || !Number.isFinite(self.elevation)) return null;
  if (topLevel) {
    const chosen = ordered.find((l) => l.id === topLevel);
    if (chosen && !isReferenceLevel(chosen) && Number.isFinite(chosen.elevation) && chosen.elevation > self.elevation + 1e-6) {
      return chosen;
    }
  }
  const rise = levelAboveRise(levels, levelId);
  if (rise === null) return null;
  return ordered.find(
    (l) => !isReferenceLevel(l) && !l.parentId && Math.abs(l.elevation - (self.elevation + rise)) < 1e-6
  ) || null;
}

/**
 * Height of a wall whose top is tied to a level, as Revit reads it: from the
 * base (its level plus `baseOffset`) to the top level plus `topOffset`. The
 * top stays at the level whatever the base does. Null with no level to run
 * to, or when that is not above the base.
 */
export function wallTopRise(levels, levelId, { topLevel = null, topOffset = 0, baseOffset = 0 } = {}) {
  const self = (levels || []).find((l) => l.id === levelId);
  const top = wallTopLevel(levels, levelId, topLevel);
  if (!top || !Number.isFinite(self?.elevation)) return null;
  const height = top.elevation + (Number(topOffset) || 0) - (self.elevation + (Number(baseOffset) || 0));
  return height > 1e-6 ? Math.round(height * 1e6) / 1e6 : null;
}

/** "level-above" when a wall type of `height` is a full storey on `levelId`
 * (its height equals the level's floor-to-floor); otherwise null, meaning the
 * type's own height stands. */
export function defaultWallTop(levels, levelId, height) {
  const level = (levels || []).find((l) => l.id === levelId);
  if (!Number.isFinite(height) || !Number.isFinite(level?.floorToFloor)) return null;
  if (Math.abs(level.floorToFloor - height) > 1e-6) return null;
  return levelAboveRise(levels, levelId) === null ? null : "level-above";
}

/**
 * Append a user-supplied level to `docLevels` and return the new array. Pure -
 * the caller pushes undo and persists. `floorToFloor` and `floorToCeiling` are
 * null, not derived from the neighbouring storeys: a level's spacing is not the
 * same fact as its ceiling build-up, and guessing it would put an optimistic
 * number into the Part C height check (SCHEMA.md's open decision 1).
 */
export function insertLevel(docLevels, spec) {
  const name = String(spec.name).trim();
  return [
    ...(docLevels || []),
    {
      id: name,
      name,
      elevation: Number(spec.elevation),
      floorToFloor: null,
      floorToCeiling: null,
      userSupplied: true,
      ...(spec.kind === "reference" ? { kind: "reference" } : {}),
      ...(spec.parentId && spec.kind !== "reference" ? { parentId: spec.parentId } : {}),
    },
  ];
}

// --- Edit a level's elevation per job -----------------------------------
//
// `doc.levelElevations[levelId] = metres` lays over the template (or
// inserted) level, like `sheetSet.ceilingHeights`. The pack is never mutated.

/** Overlay per-job elevations on a level list (new objects, input untouched). */
export function applyLevelElevations(levels, overrides) {
  if (!overrides || !Object.keys(overrides).length) return levels;
  return levels.map((l) => (Number.isFinite(overrides[l.id]) ? { ...l, elevation: overrides[l.id] } : l));
}

/**
 * Whether `levelId` may move to `metres`, one message per cause. `levels` is
 * the stack as currently seen (overrides already applied).
 */
export function validateLevelEdit(levels, levelId, metres) {
  const ordered = orderedLevels(levels);
  const i = ordered.findIndex((l) => l.id === levelId);
  if (i < 0) return { ok: false, message: "That level no longer exists." };
  const raw = metres === null || metres === undefined || String(metres).trim() === "" ? NaN : Number(metres);
  if (!Number.isFinite(raw)) return { ok: false, message: "Enter the elevation in millimetres, e.g. 3000." };
  const label = (l) => l.name || l.id;
  const mm = Math.round(raw * 1000);
  const same = ordered.find((l) => l.id !== levelId && Math.abs(l.elevation - raw) < 1e-6);
  if (same) return { ok: false, message: `"${label(same)}" is already at ${mm} mm; two levels cannot share an elevation.` };
  const below = ordered[i - 1];
  if (below && raw < below.elevation) {
    return { ok: false, message: `${mm} mm is below "${label(below)}" (${Math.round(below.elevation * 1000)} mm); a level cannot pass the one under it.` };
  }
  const above = ordered[i + 1];
  if (above && raw > above.elevation) {
    return { ok: false, message: `${mm} mm is above "${label(above)}" (${Math.round(above.elevation * 1000)} mm); a level cannot pass the one over it.` };
  }
  return { ok: true, message: `${label(ordered[i])} at ${mm} mm.` };
}

/** Return the new `levelElevations` map with `levelId` set (or cleared on null). Pure. */
export function setLevelElevation(overrides, levelId, metres) {
  const next = { ...(overrides || {}) };
  if (metres === null) delete next[levelId];
  else next[levelId] = Number(metres);
  return next;
}

// --- Rename a level per job ------------------------------------------------
//
// `doc.levelNames[levelId] = name` lays over a template level, like
// `levelElevations`. A level the document inserted is renamed on its own
// entry instead; this map is only the template overlay. The id never changes,
// so every object that points at the level still does.

/** Overlay per-job names on a level list (new objects, input untouched).
 * A renamed level is marked `nameFromUser` so the rail shows the text as
 * typed, without the template's code split or spelling-out. */
export function applyLevelNames(levels, names) {
  if (!names || !Object.keys(names).length) return levels;
  return (levels || []).map((l) => {
    const name = names[l.id];
    if (typeof name !== "string" || !name.trim()) return l;
    return { ...l, name: name.trim(), nameFromUser: true };
  });
}

/**
 * Whether `levelId` may take `text` as its name, one message per cause.
 * `levels` is the stack as currently seen (overrides already applied).
 * A name equal to another level's id or name would make `id === x || name === x`
 * lookups point at the wrong level.
 */
export function validateLevelRename(levels, levelId, text) {
  const name = String(text ?? "").trim();
  if (!name) return { ok: false, message: "Name the level, e.g. Ground floor." };
  if (name.length > 40) return { ok: false, message: "A level name can be at most 40 characters." };
  const ordered = levels || [];
  if (!ordered.some((l) => l.id === levelId)) return { ok: false, message: "That level no longer exists." };
  const key = name.toLowerCase();
  const clash = ordered.find(
    (l) => l.id !== levelId && (String(l.id).toLowerCase() === key || String(l.name ?? "").toLowerCase() === key)
  );
  if (clash) return { ok: false, message: `A level called "${clash.name || clash.id}" already exists.` };
  return { ok: true, message: name };
}

/** Return the new `levelNames` map with `levelId` set (or cleared on a blank). Pure. */
export function setLevelName(names, levelId, text) {
  const next = { ...(names || {}) };
  const trimmed = text === null || text === undefined ? "" : String(text).trim();
  if (!trimmed) delete next[levelId];
  else next[levelId] = trimmed;
  return next;
}

// --- Active-cut stations (floor / ceiling / roof) ------------------------
//
// The house widget, keyboard paging and the inspector all have to name the
// same cuts. Building them here keeps the inspector from falling back to
// `pack.levels` (every template storey, no ceiling/roof) while the rail
// shows only the revealed stack.

/**
 * One floor station per level (foundation-kind below datum), plus a ceiling
 * station where the level states one, plus a synthetic roof station above
 * the top level. Each carries the id of the real level it belongs to:
 * editing is still per-level; ceiling/roof cuts are a richer read of where
 * that level's rail position falls physically.
 */
export function buildHouseStations(levels) {
  const list = (Array.isArray(levels) ? levels : []).filter((l) => !isReferenceLevel(l));
  const out = [];
  list.forEach((level, i) => {
    const isFoundation = Number.isFinite(level.elevation) && level.elevation < 0 && !level.parentId;
    const name = level.name || level.id;
    out.push({
      id: `${level.id}::floor`,
      levelId: level.id,
      levelIndex: i,
      kind: isFoundation ? "foundation" : "floor",
      elevation: level.elevation,
      label: isFoundation ? name : `${name} · floor`,
    });
    // A foundation storey's floorToCeiling is never a measurement of that
    // storey itself (see build-pack.js's ceilingOffsetsByLevel) - it is
    // either null or the offset borrowed from whichever storey actually has
    // ceilings placed, which reads back as a fabricated "foundation
    // ceiling" rather than a real station. Suppress it here instead of
    // teaching build-pack.js to lie about the fact being unmeasured.
    if (!isFoundation && Number.isFinite(level.floorToCeiling)) {
      out.push({
        id: `${level.id}::ceiling`,
        levelId: level.id,
        levelIndex: i,
        kind: "ceiling",
        elevation: level.elevation + level.floorToCeiling,
        label: `${name} · ceiling`,
      });
    }
  });
  // No "Roof · eaves" stop. A roof belongs to a level, or shows in a section;
  // it is not a plan to stand in. `roofEavesElevation` still places a floor
  // that was drawn on that cut before it went.
  return out;
}

/**
 * Whether the Ceiling plan switch is offered for `level`. A foundation and a
 * reference level have no ceiling. A storey does, unless the job has said it
 * does not (`optedOut`, the level ids).
 */
export function levelAllowsCeiling(level, optedOut) {
  if (!level || isReferenceLevel(level)) return false;
  if (Number.isFinite(level.elevation) && level.elevation < 0 && !level.parentId) return false;
  return !(optedOut || []).includes(level.id);
}

/** How far the roof-eaves cut sits above the top of the top storey, so the
 * tick is not on the same line as that storey's floor-to-floor. A floor the
 * user places on this cut uses the same height. */
export const ROOF_EAVES_LIFT_M = 0.12;

/** Absolute elevation of the "Roof · eaves" cut for `level`, in metres.
 * A storey with no floor-to-floor still gets the lift, so the cut stays a
 * selectable height instead of disappearing. */
export function roofEavesElevation(level) {
  if (!Number.isFinite(level?.elevation)) return null;
  const rise = Number.isFinite(level.floorToFloor) ? level.floorToFloor : 0;
  return level.elevation + rise + ROOF_EAVES_LIFT_M;
}

// --- Levels panel: names, heights and the stack drawing -------------------

const ORDINAL_FLOORS = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth"];

/** The Revit-style abbreviation spelled out; anything else stays as typed. */
function spelledLevelName(text) {
  if (/^(GFL|GF|GROUND(\s+FLOOR)?)$/i.test(text)) return "Ground floor";
  if (/^(FOUNDATIONS?|FDN|FND)$/i.test(text)) return "Foundation";
  const storey = /^L(\d+)$/i.exec(text);
  if (storey && ORDINAL_FLOORS[Number(storey[1]) - 1]) return `${ORDINAL_FLOORS[Number(storey[1]) - 1]} floor`;
  return text;
}

/**
 * A level's name for the Levels panel: the leading number as a muted
 * code, and the rest spelled out ("01 GFL" -> { code: "01", name: "Ground floor" }).
 * Display only: ids and the names used elsewhere are untouched.
 */
export function levelDisplayName(level) {
  const raw = String(level?.name || level?.id || "").trim();
  // A name the user typed, or a level they inserted, is shown as typed.
  // Spelling-out and the leading code belong to template names only.
  if (level?.userSupplied || level?.nameFromUser) return { code: "", name: raw };
  const m = /^(\d{1,3})\s+(.+)$/.exec(raw);
  return m ? { code: m[1], name: spelledLevelName(m[2]) } : { code: "", name: spelledLevelName(raw) };
}

/** `{ code, name }` for a station from `buildHouseStations`. */
export function stationDisplay(station, levels) {
  if (station?.kind === "roof") return { code: "", name: "Roof · eaves" };
  const level = (levels || []).find((l) => l.id === station?.levelId) || { id: station?.levelId };
  const { code, name } = levelDisplayName(level);
  if (station?.kind === "ceiling") return { code, name: `${name} · ceiling` };
  if (station?.kind === "floor") return { code, name: `${name} · floor` };
  return { code, name };
}

/** Metres as whole mm with a thin-space thousands separator and a true minus; `signed` adds "+". */
export function sectionMm(metres, signed = false) {
  if (!Number.isFinite(metres)) return "—";
  const mm = Math.round(metres * 1000);
  const abs = String(Math.abs(mm)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f");
  if (mm < 0) return `\u2212${abs}`;
  if (signed && mm > 0) return `+${abs}`;
  return abs;
}

/** Fewer than this many levels are drawn. At this many, and over, they are listed. */
export const LEVELS_LIST_FROM = 10;

const LEVELS_DRAW_W = 296;
const LEVELS_LIST_H = 420;

function stackNum(v) {
  return Math.round(v * 10) / 10;
}

function stackEsc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
  }[c]));
}

function stackClass(...parts) {
  return parts.filter(Boolean).join(" ");
}

/**
 * Where each level sits along the building, and whether a floor is drawn there.
 * `slabs` are `{ levelId, points }` with `points` as `[x, y]` pairs, in plan
 * metres. The long direction is the axis the slabs cover most. A floor's run
 * is the middle of its slab on that axis, 0 at the low end and 1 at the high
 * end, flipped so a floor higher up the slope sits further right. A level
 * with no slab keeps the run of the level below it until one has a floor.
 * Returns `{ id, floor, run }` in the same order as `levels`.
 */
export function slabRuns(levels, slabs) {
  const rows = (levels || []).filter((l) => l && Number.isFinite(l.elevation));
  const pointsByLevel = new Map();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let any = false;
  for (const slab of slabs || []) {
    const pts = (slab?.points || []).filter((p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]));
    if (!slab?.levelId || pts.length < 3) continue;
    any = true;
    const bag = pointsByLevel.get(slab.levelId) || [];
    for (const p of pts) {
      bag.push(p);
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
    pointsByLevel.set(slab.levelId, bag);
  }
  const alongX = !any || (maxX - minX) >= (maxY - minY);
  const lo = alongX ? minX : minY;
  const hi = alongX ? maxX : maxY;
  const span = hi - lo;
  const order = [...rows].sort((a, b) => a.elevation - b.elevation || String(a.id).localeCompare(String(b.id)));
  const placed = order.map((level) => {
    const pts = pointsByLevel.get(level.id);
    const floor = Boolean(pts && pts.length >= 3);
    let t = null;
    if (floor && span > 1e-6) {
      let a = Infinity;
      let b = -Infinity;
      for (const p of pts) {
        const c = alongX ? p[0] : p[1];
        if (c < a) a = c;
        if (c > b) b = c;
      }
      t = (((a + b) / 2) - lo) / span;
    } else if (floor) {
      t = 0;
    }
    return { id: level.id, floor, t };
  });
  const floored = placed.filter((p) => p.floor && p.t != null);
  if (floored.length >= 2 && floored[floored.length - 1].t < floored[0].t - 1e-6) {
    for (const p of placed) if (p.t != null) p.t = 1 - p.t;
  }
  let carry = 0;
  const byId = new Map();
  for (const p of placed) {
    if (p.floor && p.t != null) carry = p.t;
    byId.set(p.id, { floor: p.floor, run: carry });
  }
  return rows.map((level) => ({ id: level.id, ...(byId.get(level.id) || { floor: false, run: 0 }) }));
}

function finiteLevels(levels) {
  return (levels || []).filter((l) => l && Number.isFinite(l.elevation));
}

/**
 * The Levels drawing. Under ten levels, floors are lines to scale: `floor`
 * draws a bar, and a level with no floor is a dashed mark. `run` (0 to 1)
 * shifts a bar right when floors step up a slope. At ten levels and over,
 * the same heights become ticks on a strip beside a list. Null when there
 * is nothing to draw. No walls, roof or earth.
 */
export function levelsStack(levels, { selectedId = null } = {}) {
  const rows = finiteLevels(levels);
  if (!rows.length) return null;
  return rows.length >= LEVELS_LIST_FROM ? listStack(rows, selectedId) : drawStack(rows, selectedId);
}

function drawStack(levels, selectedId) {
  const zs = levels.map((l) => l.elevation);
  const zLo = Math.min(0, ...zs) - 0.4;
  const zHi = Math.max(0, ...zs) + 0.5;
  const span = zHi - zLo || 1;
  const px = Math.min(24, Math.max(16, 190 / span));
  const top = 16;
  const height = top + span * px + 20;
  const yOf = (z) => top + (zHi - z) * px;
  const runs = levels.map((l) => Number(l.run) || 0);
  const r0 = Math.min(...runs);
  const r1 = Math.max(...runs);
  const stepped = r1 - r0 > 0.04;
  // Bars sit left, and a little narrower, so the names beside them
  // are not clipped. Labels in v2.css start just past `lead` below.
  const barW = stepped ? 26 : 46;
  const xLeft = 4;
  const xRight = 68;
  const xOf = (run) => (stepped
    ? xLeft + ((run - r0) / (r1 - r0)) * (xRight - xLeft - barW)
    : (xLeft + xRight - barW) / 2);
  const items = levels.map((level) => {
    const run = Number(level.run) || 0;
    const floor = Boolean(level.floor);
    const x = xOf(run);
    const lineW = floor ? barW : Math.min(barW, 26);
    return {
      id: level.id,
      elevation: level.elevation,
      floor,
      ground: Math.abs(level.elevation) < 0.001,
      selected: level.id === selectedId,
      run,
      x,
      x2: x + lineW,
      y: yOf(level.elevation),
      barW,
    };
  });
  const labelYs = railLabelYs(items.map((it) => it.y), 22, 12, height - 14);
  items.forEach((it, i) => { it.labelY = labelYs[i]; });
  return {
    mode: "draw",
    width: LEVELS_DRAW_W,
    height,
    gradeY: yOf(0),
    xLeft,
    xRight,
    items,
    gaps: drawGaps(items, yOf),
  };
}

/** Spaces between neighbours tall enough to offer a new level, plus one above the top. */
function drawGaps(items, yOf) {
  const order = [...items].sort((a, b) => a.elevation - b.elevation);
  const gaps = [];
  for (let i = 0; i < order.length - 1; i += 1) {
    const lo = order[i];
    const hi = order[i + 1];
    if (Math.abs(hi.y - lo.y) < 24) continue;
    const z = (lo.elevation + hi.elevation) / 2;
    gaps.push({ z, y: yOf(z), y0: lo.y - 12, y1: hi.y + 12 });
  }
  const top = order[order.length - 1];
  if (top && top.y > 24) gaps.push({ z: top.elevation + 3, y: 14, y0: 4, y1: top.y - 12 });
  return gaps;
}

function listYScale(levels) {
  const zs = levels.map((l) => l.elevation);
  const zLo = Math.min(0, ...zs) - 0.45;
  const zHi = Math.max(0, ...zs) + 0.55;
  const span = zHi - zLo || 1;
  const pad = 14;
  const inner = LEVELS_LIST_H - pad * 2;
  return { y: (z) => pad + ((zHi - z) / span) * inner };
}

function listStack(levels, selectedId) {
  const scale = listYScale(levels);
  const order = [...levels].sort((a, b) => a.elevation - b.elevation);
  const ticks = order.map((level) => ({
    id: level.id,
    elevation: level.elevation,
    y: scale.y(level.elevation),
    floor: Boolean(level.floor),
    ground: Math.abs(level.elevation) < 0.001,
    selected: level.id === selectedId,
  }));
  const gaps = [];
  for (let i = 0; i < order.length - 1; i += 1) {
    const y0 = scale.y(order[i].elevation) - 6;
    const y1 = scale.y(order[i + 1].elevation) + 6;
    if (y0 - y1 < 8) continue;
    gaps.push({
      z: (order[i].elevation + order[i + 1].elevation) / 2,
      y: (y0 + y1) / 2,
      y0,
      y1,
    });
  }
  const top = order[order.length - 1];
  if (top) {
    const yTop = scale.y(top.elevation);
    const y0 = 4;
    const y1 = yTop - 6;
    if (y1 - y0 >= 8) gaps.push({ z: top.elevation + 3, y: (y0 + y1) / 2, y0, y1 });
  }
  return {
    mode: "list",
    width: 28,
    height: LEVELS_LIST_H,
    gradeY: scale.y(0),
    ticks,
    gaps,
    rowIds: [...levels].sort((a, b) => b.elevation - a.elevation || String(a.id).localeCompare(String(b.id))).map((l) => l.id),
  };
}

/**
 * The stack as SVG. Every hit rectangle is `fill="transparent"`: an SVG
 * rect defaults to black, and a hit with no fill paints as a solid block.
 */
export function levelsStackSvg(stack) {
  if (!stack) return "";
  return stack.mode === "list" ? listStackSvg(stack) : drawStackSvg(stack);
}

function drawStackSvg(stack) {
  const parts = [];
  const spineOrder = [...stack.items].sort((a, b) => a.y - b.y);
  if (spineOrder.length) {
    let spine = `M ${stackNum(spineOrder[0].x)} ${stackNum(spineOrder[0].y)}`;
    for (let i = 1; i < spineOrder.length; i += 1) {
      spine += ` V ${stackNum(spineOrder[i].y)} H ${stackNum(spineOrder[i].x)}`;
    }
    parts.push(`<path class="section-spine" fill="none" pointer-events="none" d="${spine}" />`);
  }
  parts.push(`<line class="grade" pointer-events="none" x1="4" y1="${stackNum(stack.gradeY)}" x2="${stack.xRight}" y2="${stackNum(stack.gradeY)}" />`);
  for (const it of stack.items) {
    const on = it.selected ? "on" : "";
    const ground = it.ground ? "ground" : "";
    const id = stackEsc(it.id);
    if (it.floor) {
      parts.push(`<line class="${stackClass("slab", ground, on)}" data-mark="${id}" fill="none" pointer-events="none" x1="${stackNum(it.x)}" y1="${stackNum(it.y)}" x2="${stackNum(it.x2)}" y2="${stackNum(it.y)}" />`);
    } else {
      parts.push(`<path class="${stackClass("ref", ground, on)}" data-mark="${id}" fill="none" pointer-events="none" d="M ${stackNum(it.x)} ${stackNum(it.y)} H ${stackNum(it.x2)}" />`);
      parts.push(`<circle class="${stackClass("head", ground, on)}" data-mark="${id}" fill="#fff" pointer-events="none" cx="${stackNum(it.x2 + 4)}" cy="${stackNum(it.y)}" r="2.6" />`);
    }
    const from = it.floor ? it.x2 + 2 : it.x2 + 8;
    const lead = 76;
    if (Math.abs(it.labelY - it.y) > 3) {
      parts.push(`<path class="leader" fill="none" pointer-events="none" d="M ${stackNum(from)} ${stackNum(it.y)} H ${stackNum(from + 6)} L ${lead} ${stackNum(it.labelY)}" />`);
    } else {
      parts.push(`<line class="leader" fill="none" pointer-events="none" x1="${stackNum(from)}" y1="${stackNum(it.y)}" x2="${lead}" y2="${stackNum(it.y)}" />`);
    }
  }
  for (const it of stack.items) {
    const id = stackEsc(it.id);
    parts.push(`<rect class="hit" fill="transparent" data-level="${id}" data-id="${id}" data-hot="${id}" x="${stackNum(it.x - 4)}" y="${stackNum(it.y - 7)}" width="${stackNum(it.barW + 14)}" height="14" />`);
  }
  stack.gaps.forEach((gap, i) => {
    const topY = Math.min(gap.y0, gap.y1);
    parts.push(`<rect class="hit" fill="transparent" data-gap="${i}" x="${stack.xLeft}" y="${stackNum(topY)}" width="${stack.xRight - stack.xLeft}" height="${stackNum(Math.abs(gap.y1 - gap.y0))}" />`);
  });
  return `<svg class="levels-svg" viewBox="0 0 ${stack.width} ${stackNum(stack.height)}" width="${stack.width}" height="${stackNum(stack.height)}" aria-label="Levels to scale">${parts.join("")}</svg>`;
}

function listStackSvg(stack) {
  const parts = [];
  parts.push(`<line class="grade" pointer-events="none" x1="3" y1="${stackNum(stack.gradeY)}" x2="25" y2="${stackNum(stack.gradeY)}" />`);
  parts.push(`<line pointer-events="none" x1="14" y1="12" x2="14" y2="${stack.height - 12}" stroke="#8C98A0" stroke-width="1" />`);
  for (const tick of stack.ticks) {
    const half = tick.selected ? 9 : tick.floor ? 6 : 4;
    const id = stackEsc(tick.id);
    const cls = stackClass("tick", tick.ground && "ground", tick.selected && "on", tick.floor ? "floor" : "datum");
    parts.push(`<line class="${cls}" data-mark="${id}" pointer-events="none" x1="${14 - half}" y1="${stackNum(tick.y)}" x2="${14 + half}" y2="${stackNum(tick.y)}" />`);
    parts.push(`<rect class="hit" fill="transparent" data-level="${id}" data-id="${id}" data-hot="${id}" x="0" y="${stackNum(tick.y - 5)}" width="28" height="10" />`);
  }
  stack.gaps.forEach((gap, i) => {
    const topY = Math.min(gap.y0, gap.y1);
    parts.push(`<rect class="hit" fill="transparent" data-gap="${i}" x="0" y="${stackNum(topY)}" width="28" height="${stackNum(Math.abs(gap.y0 - gap.y1))}" />`);
  });
  return `<svg class="levels-svg" viewBox="0 0 28 ${stack.height}" width="28" height="${stack.height}" aria-label="Whole building, to scale">${parts.join("")}</svg>`;
}

/**
 * Where each rail label sits. A label stays level with its tick unless that
 * would put it closer than `gap` to its neighbour; then the labels spread
 * out and a leader joins each one back to its tick. `ideal` is in drawing
 * order (any order); the result is in the same order.
 */
export function railLabelYs(ideal, gap, top, bottom) {
  const order = ideal.map((_, i) => i).sort((a, b) => ideal[a] - ideal[b]);
  const ys = new Array(ideal.length);
  order.forEach((i, k) => {
    ys[i] = k === 0 ? Math.max(top, ideal[i]) : Math.max(ideal[i], ys[order[k - 1]] + gap);
  });
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k];
    const limit = k === order.length - 1 ? bottom : ys[order[k + 1]] - gap;
    ys[i] = Math.min(ys[i], limit);
  }
  return ys;
}

/**
 * Whether a slice of the panel's section stays at full strength while "Show
 * only this cut" is on. Mirrors `isolateShows`: a roof cut keeps the roof, a
 * ceiling cut keeps that storey's ceiling and walls, a floor or foundation
 * cut keeps its storey but not the roof. `part` is `{ level, role }`, with
 * `level` the storey the slice belongs to and `planLevelId` the plan on screen.
 */
export function sectionPartShown(stationKind, planLevelId, part) {
  const role = part?.role;
  if (stationKind === "roof") return role === "roof";
  if (part?.level !== planLevelId) return false;
  if (stationKind === "ceiling") return role === "ceiling" || role === "wall";
  return role !== "roof";
}

/**
 * Stations the inspector lists for an object: the same cuts the switcher
 * offers, plus a floor station for the object's current storey if that
 * storey is not yet revealed. Without the extra row, an object on 02 L1
 * before Add level would have nowhere in the dropdown that matches
 * where it actually sits.
 */
export function inspectorStations(stations, levels, objectLevelId) {
  const list = Array.isArray(stations) ? stations : [];
  if (!objectLevelId || list.some((s) => s.levelId === objectLevelId)) return list;
  const extra = orderedLevels(levels).find((l) => l.id === objectLevelId);
  if (!extra) return list;
  const extraFloor = buildHouseStations([extra]).filter((s) => s.kind !== "roof");
  return [...list, ...extraFloor].sort((a, b) => (a.elevation ?? 0) - (b.elevation ?? 0));
}

/**
 * Which inspector option is selected. Prefer the active cut when it belongs
 * to the object's storey (so a ceiling plan does not read as "01 GFL · floor"
 * while the rail is on the ceiling); otherwise the storey's floor/foundation
 * station.
 */
export function selectedInspectorStationId(stations, objectLevelId, activeStationId) {
  const list = Array.isArray(stations) ? stations : [];
  const active = list.find((s) => s.id === activeStationId);
  if (active && active.levelId === objectLevelId) return active.id;
  const host = list.find((s) => s.levelId === objectLevelId && (s.kind === "floor" || s.kind === "foundation"));
  return host?.id || list.find((s) => s.levelId === objectLevelId)?.id || "";
}
