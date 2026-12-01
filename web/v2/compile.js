// Compile a v2 document into the extract payload the rest of the app consumes.
//
// The payload shape is the contract with web/app.js and with the TSP schedules in
// calculators/, so it is additive-only: v2 adds fields (rateRef, colourClass,
// use, measures, kind) but never renames or removes one. The seven columns the
// QS workbook reads - Model, Family, Type, Length, Area, Volume, Count - all
// still come off these rows unchanged.
//
// `row.kind` (added for schedule.js's BOQ/BOM "locate on plan") is the
// selection kind model.js's `collectionFor`/`objectByRef` expect - "room",
// "slab", "roof", "segment", "opening", "item", "beam" or "stair" - or `null`
// for a row with no selectable doc entity behind it: a room-derived shared
// wall (only the drawn segment is a real entity) and every recipe-implied row
// from `explodeRecipes` below (a foundation nobody drew has nothing to click).

import { area as polyArea, perimeter as polyPerimeter, pointInPoly } from "./geom.js";
import { roofEaveDropM, roofOffsetMm, roofOverhangMm, roofPitch2Deg, roofPlanAreas, roofRidgeOffsetMm } from "./roof.js";
import { roofEavesElevation } from "./level-view.js";
import { syncRoomBounds } from "./room-bound.js";
import { levelAboveRise, lookDownLevelId, wallTopRise } from "./level-view.js";
import {
  ATTACHABLE_KINDS,
  attachChainReaches,
  collectionFor,
  effectiveLevel,
  objectByRef,
  resolveBaseAttach,
  roomArea,
  roomCentroid,
  roomMinDimension,
  roomMinDimensionIsExact,
  roomPerimeter,
  roomPolygon,
  roomUse,
  shapePolygon,
} from "./model.js";
import {
  beamHostsOk,
  hostOk,
  doorSwing,
  doorSwings,
  isArchHead,
  openingOnWall,
  openingSize,
  openingVoidArea,
  skuById,
  wallForOpening,
} from "./openings.js";
import { deriveDrawnWalls, deriveWalls, isExternalWall, isStripFooting, skuDrawnHeight } from "./walls.js";
import {
  ceilingElevation,
  finishedFloorLevel,
  finishedLevel,
  floorLevel,
  groundWallBase,
  roomCeilingHeight,
  spotLevelLabel,
} from "./floor-levels.js?v=20261201-slab-datum";
import { arcPoints } from "./click-draw.js";
import { edgeHomeLevel, runGradient, serviceTakeoff } from "./services.js";
import { finishRegionAreas, resolveFinishes, wallFaceFills } from "./finish-model.js?v=20261201-bare-walls";
import { joineryAlong, joineryHeights, joineryIsRun, joineryPolygon } from "./joinery.js";
import { markKind, markSide, sizedTypeName } from "./marks.js";

const CATEGORY_TO_SCHEDULE = {
  wall: "Walls",
  foundation: "Walls",
  floor: "Floors",
  ceiling: "Ceilings",
  roof: "Roofs",
  door: "Doors",
  window: "Windows",
  opening: "Openings",
  beam: "Beams",
  column: "Columns",
  stair: "Stairs",
  sanitary: "Plumbing",
  waterheater: "Plumbing",
  drainage: "Drainage",
  electrical: "Electrical",
  furniture: "Furniture",
  casework: "Casework",
  boundarywall: "Walls",
  fence: "Fences",
  pool: "Floors",
  carport: "Roofs",
};

export function instanceCategory(category) {
  return CATEGORY_TO_SCHEDULE[category] || category;
}

function skuFamily(sku) {
  if (!sku) return "";
  if (sku.family) return sku.family;
  if (sku.category === "door") return "Single-Flush";
  if (sku.category === "window") return "Fixed";
  return "";
}

function objectStatus(obj) {
  return obj?.status === "existing" ? "existing" : "planned";
}

export function levelElevation(pack, levelId) {
  const hit = (pack.levels || []).find((l) => l.id === levelId || l.name === levelId);
  return hit?.elevation ?? 0;
}

function levelName(pack, levelId) {
  return (pack?.levels || []).find((l) => l.id === levelId)?.name || levelId;
}

// --- base attach: elevation and height resolution -------------------------
//
// Without attach, every level-bound object's base is exactly its level's flat
// datum. With it, a wall that sits on a foundation resolves its base from that
// foundation's top instead, so the wall keeps a correct base elevation when the
// thing under it changes height. This is the numeric relationship only - it
// says nothing about how anything is drawn or how solids join.

// A degenerate attach (the target's top already at or above this object's own
// top) is a gap, not a number to emit anyway, so anything at or under this is
// warned about rather than scheduled.
const MIN_ATTACH_HEIGHT = 1e-6;

const BEAM_CATEGORIES = new Set(["beam", "column"]);
const BEAM_DEPTH = 0.22;

/** The label the Check panel, the inspector and the attach picker all print. */
export function objectLabel(pack, obj) {
  return skuById(pack, obj?.sku)?.name || obj?.id || "object";
}

/**
 * The height the document actually states for an object: the per-object
 * override Detach writes, else the SKU's. `null` where neither exists - which
 * is the real case for a masonry foundation that carries a thickness and a
 * depth but no height. A strip footing (600X200) states its height as depth.
 */
export function statedHeight(pack, obj) {
  if (Number.isFinite(obj?.height)) return obj.height;
  if (obj?.top === "level-above") {
    const rise = wallTopRise(pack?.levels, effectiveLevel(obj, pack), obj);
    if (rise !== null) return rise;
  }
  return skuDrawnHeight(skuById(pack, obj?.sku));
}

/**
 * A drawn object's own height, before any attach eats into it. Falls back to
 * the document default the way `walls.js` and the beam extrusion already do, so
 * attach computes an object's height exactly as the rest of the app does.
 */
export function drawnObjectHeight(pack, obj) {
  const stated = statedHeight(pack, obj);
  if (stated !== null) return stated;
  if (BEAM_CATEGORIES.has(skuById(pack, obj?.sku)?.category)) return BEAM_DEPTH;
  return pack?.system?.wallHeight ?? 0;
}

/**
 * The top surface something attaches to, or `null` when the pack does not state
 * the target's height.
 *
 * Deliberately stricter than `drawnObjectHeight`: falling back to
 * `system.wallHeight` here would put an invented elevation under a real wall,
 * which is the "unknown is null, never a plausible default" rule the pack
 * schema already applies to a missing compliance fact. Reads the target's own
 * datum and offset rather than its attach, since Phase 1 refuses a target that
 * is itself attached.
 */
function topElevation(pack, obj) {
  const height = statedHeight(pack, obj);
  if (height === null) return null;
  return levelElevation(pack, effectiveLevel(obj, pack)) + (obj.baseOffset || 0) + height;
}

/**
 * Levels a Phase-1 attach target may sit on: the object's own, or the storey
 * immediately below it. You attach to what is under you or beside you, never
 * to something two storeys down and never upwards - there is no Top attach to
 * make "upwards" mean anything yet.
 */
export function attachTargetLevels(pack, obj) {
  const own = effectiveLevel(obj, pack);
  const below = lookDownLevelId(pack?.levels, own);
  return below ? [own, below] : [own];
}

/**
 * What attaching `obj` to `targetRef` would do, changing nothing. The picker's
 * hover preview, `attachSelection`'s validity pass and the Check panel's
 * warning text all read this one function, so what the UI promises before a
 * click and what compile() reports after it cannot disagree.
 *
 * `reason` on a refusal is the cause, one per distinct thing that can be
 * wrong, so every caller can say which it was instead of "cannot attach".
 */
export function attachPreview(doc, pack, obj, targetRef) {
  if (!obj || !targetRef?.kind || targetRef.id == null) {
    return { ok: false, reason: "missing-target", target: null };
  }
  if (!ATTACHABLE_KINDS.has(targetRef.kind)) return { ok: false, reason: "not-attachable", target: null };
  const target = objectByRef(doc, targetRef);
  if (!target) return { ok: false, reason: "missing-target", target: null };
  if (target.id === obj.id) return { ok: false, reason: "self", target };
  if (target.baseAttach) {
    return { ok: false, reason: attachChainReaches(doc, target, obj) ? "cycle" : "target-attached", target };
  }
  if (!attachTargetLevels(pack, obj).includes(effectiveLevel(target, pack))) {
    return { ok: false, reason: "level-too-far", target };
  }
  const base = levelElevation(pack, effectiveLevel(obj, pack)) + (obj.baseOffset || 0);
  const elevation = topElevation(pack, target);
  if (elevation === null) return { ok: false, reason: "target-height-unknown", target };
  const height = (base + drawnObjectHeight(pack, obj)) - elevation;
  if (height <= MIN_ATTACH_HEIGHT) return { ok: false, reason: "no-height", target, elevation };
  return { ok: true, reason: null, target, elevation, height, rise: elevation - base };
}

/**
 * Where a drawn wall's or beam's base sits, and how tall it is once its attach
 * is resolved. `height` in is the object's pre-attach height, which is what
 * keeps its **top** elevation fixed: attach raises the base and eats into the
 * height from the bottom, so the takeoff row shrinks with the wall instead of
 * the wall silently growing taller than it was drawn.
 *
 * A gap - dead target, cycle, second hop, or a chain with no height left in it
 * - falls back to the level datum and returns a warning. It never guesses a
 * number, the same rule the pack schema follows for a missing compliance fact.
 */
export function resolvedBase(doc, pack, obj, height) {
  const datum = levelElevation(pack, effectiveLevel(obj, pack));
  // A ground-storey wall starts at the slab top beside it. Its top stays put,
  // so the drop is added to its height.
  const ground = groundWallBase(doc, pack, obj);
  const flat = ground === null
    ? { elevation: datum + (obj?.baseOffset || 0), height, attachedTo: null, warning: null }
    : { elevation: ground, height: height + (datum - ground), attachedTo: null, warning: null };
  const link = resolveBaseAttach(doc, obj);
  if (link.reason === "none") return flat;

  const preview = attachPreview(doc, pack, obj, obj.baseAttach);
  if (!preview.ok) return { ...flat, warning: attachWarning(pack, obj, preview) };

  // Re-checked against the caller's height rather than trusting the preview's:
  // the derived wall row is what the schedule is built from, so it is the
  // number that has to come out positive.
  const resolvedHeight = (flat.elevation + height) - preview.elevation;
  if (resolvedHeight <= MIN_ATTACH_HEIGHT) {
    return { ...flat, warning: attachWarning(pack, obj, { ...preview, ok: false, reason: "no-height" }) };
  }
  return {
    elevation: preview.elevation,
    height: resolvedHeight,
    attachedTo: { ref: obj.baseAttach, label: objectLabel(pack, preview.target) },
    warning: null,
  };
}

function attachWarning(pack, obj, preview) {
  const name = objectLabel(pack, obj);
  const where = levelName(pack, effectiveLevel(obj, pack));
  const target = preview.target ? `"${objectLabel(pack, preview.target)}"` : null;
  switch (preview.reason) {
    case "cycle":
      return `"${name}" and ${target || "its target"} are attached to each other, so neither base can be resolved. "${name}" falls back to ${where}.`;
    case "target-attached":
      return `"${name}" is attached to ${target}, which is itself attached to something else. Attach chains are one level deep for now, so "${name}" falls back to ${where}.`;
    case "level-too-far":
      return `"${name}" is attached to ${target}, which is more than one level below it, so "${name}" falls back to ${where}.`;
    case "no-height":
      return `"${name}" is attached to ${target}, whose top is already at or above "${name}"'s own top, so the attach would leave no height. "${name}" falls back to ${where}.`;
    case "target-height-unknown":
      return `"${name}" is attached to ${target}, and the template does not state a height for it, so where its top is is unknown. "${name}" falls back to ${where} rather than a guessed elevation.`;
    default:
      return `"${name}" is attached to an object that no longer exists, so its base falls back to ${where}. Re-attach it or detach it.`;
  }
}

/**
 * Every base attach in the document, resolved. The Check panel and the
 * selection inspector read this so attach state is visible without running a
 * compile - attach that is only discoverable by opening a schedule is the
 * thing Revit users complain about most after the failure messages.
 */
export function attachReport(doc, pack) {
  const rows = [];
  for (const kind of ATTACHABLE_KINDS) {
    for (const obj of collectionFor(doc, kind) || []) {
      if (!obj.baseAttach) continue;
      const base = resolvedBase(doc, pack, obj, drawnObjectHeight(pack, obj));
      rows.push({
        ref: { kind, id: obj.id },
        label: objectLabel(pack, obj),
        level: effectiveLevel(obj, pack),
        attachedTo: base.attachedTo,
        elevation: base.elevation,
        height: base.height,
        warning: base.warning,
      });
    }
  }
  return rows;
}

function defaultLevelFor(pack, sku) {
  return sku?.defaultLevel || pack?.system?.defaultLevel || pack?.levels?.[0]?.id || "01 GFL";
}

function polyLoop(poly) {
  const curves = [];
  let length = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    length += segLen;
    curves.push({ kind: "Line", length: segLen, start: [a[0], a[1], 0], end: [b[0], b[1], 0] });
  }
  return { length, curves };
}

/** Centreline of a wall: one line, or short lines along a start-end-radius arc. */
function wallProfileCurves(wall) {
  const straight = [{
    kind: "Line",
    length: wall.length,
    start: [wall.x1, wall.y1, 0],
    end: [wall.x2, wall.y2, 0],
  }];
  if (!wall.arc) return straight;
  const pts = arcPoints(wall.x1, wall.y1, wall.x2, wall.y2, wall.arc.radius, wall.arc.side, Math.PI / 18, wall.arc.major === true);
  if (!pts || pts.length < 2) return straight;
  return pts.slice(0, -1).map((p, i) => {
    const q = pts[i + 1];
    return {
      kind: "Line",
      length: Math.hypot(q[0] - p[0], q[1] - p[1]),
      start: [p[0], p[1], 0],
      end: [q[0], q[1], 0],
    };
  });
}

function segLoop(x1, y1, x2, y2, width) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * (width / 2);
  const ny = (dx / len) * (width / 2);
  return polyLoop([
    [x1 + nx, y1 + ny],
    [x2 + nx, y2 + ny],
    [x2 - nx, y2 - ny],
    [x1 - nx, y1 - ny],
  ]);
}

function itemRect(item, sku) {
  const g = sku.geometry || {};
  const w = g.width || 0.4;
  const d = g.depth || g.width || 0.4;
  const rot = Math.abs(((item.rotation || 0) / 90) % 2);
  return rot ? { x: item.x, y: item.y, w: d, h: w } : { x: item.x, y: item.y, w, h: d };
}

/** Attach only the measures this SKU's schedule block declares. */
function applyMeasures(row, sku, measures) {
  const report = sku.schedule?.report || [];
  for (const key of report) {
    if (measures[key] !== undefined) row[key] = measures[key];
  }
  return row;
}

function baseRow(pack, sku, elementId, status) {
  return {
    category: instanceCategory(sku.category),
    model: sku.id,
    family: skuFamily(sku),
    type: sku.name,
    elementId,
    count: 1,
    unit: sku.unit,
    rateRef: sku.cost?.rateRef ?? null,
    colourClass: sku.drawing?.colourClass ?? "other",
    status,
  };
}

export function compile(doc, pack, { phase = "Day 1" } = {}) {
  if (!pack) return null;

  // Bound rooms take their outline from the walls around them before any
  // quantity is read, so a wall move is in the bill and the compliance check
  // without a separate refresh step.
  syncRoomBounds(doc, pack);
  const walls = deriveWalls(doc, pack);
  const wallHeight = pack.system.wallHeight;
  const instances = [];
  const sketchForms = [];
  const rooms = [];
  // Document-structure nudges: things that are not wrong enough to refuse
  // (the pack's "warn, don't guess" rule applies to compliance facts, not to
  // drawing mistakes), but are worth a flag before they reach the QS or a
  // compliance check. Kept separate from compliance's complianceGaps(), which
  // is about the pack's SKUs, not what the firm actually drew.
  const warnings = [];
  let floorSeq = 1;
  // Floor finish regions inside a room are measured out of that room's floor.
  const regionAreas = finishRegionAreas(doc, pack).byRoom;
  const coreBasis = doc.finishSettings?.volumeBasis === "core";

  // --- rooms: floor finish plus the room record the compliance engine reads --
  for (const room of doc.rooms || []) {
    const poly = roomPolygon(room);
    if (poly.length < 3) continue;
    const a = roomArea(room);
    const p = roomPerimeter(room);
    const floor = skuById(pack, room.floorSku) || skuById(pack, pack.system.defaultFloorSku);
    const level = room.level || defaultLevelFor(pack, floor);
    const use = roomUse(room.use);
    const ffl = finishedFloorLevel(doc, pack, room, level);
    const spot = spotLevelLabel(pack, room, level);

    sketchForms.push({
      kind: "Room",
      selectKind: "room",
      elementId: room.id,
      name: room.name,
      isSolid: false,
      depth: 0.18,
      elevation: ffl,
      ...(spot ? { spotLevel: spot } : {}),
      profileLoops: [polyLoop(poly)],
      status: objectStatus(room),
    });

    rooms.push({
      id: room.id,
      name: room.name,
      use: use.id,
      sansClass: use.sansClass,
      level,
      area: a,
      perimeter: p,
      minDimension: roomMinDimension(room),
      minDimensionExact: roomMinDimensionIsExact(room),
      centroid: roomCentroid(room),
      floorLevel: ffl,
      ceilingHeight: roomCeilingHeight(doc, pack, room, level, roomCentroid(room)),
      status: objectStatus(room),
    });

    // A floor slab already drawn under this room is the floor; a second finish
    // row from the room would price the same floor twice.
    const [rcx, rcy] = roomCentroid(room);
    const slabUnder = (doc.slabs || []).some((s) => {
      if (effectiveLevel(s, pack) !== effectiveLevel(room, pack)) return false;
      if (skuById(pack, s.sku)?.category !== "floor") return false;
      const sp = shapePolygon(s.shape);
      return sp.length >= 3 && pointInPoly(rcx, rcy, sp);
    });

    if (floor && !slabUnder) {
      const row = baseRow(pack, floor, `F${floorSeq}`, objectStatus(room));
      const net = Math.max(0, a - (regionAreas.get(room.id) || 0));
      applyMeasures(row, floor, {
        area: net,
        perimeter: p,
        volume: net * (floor.geometry?.thickness || 0.085),
        count: 1,
      });
      if (net < a) row.areaGross = a;
      row.level = level;
      row.kind = "room";
      row.phaseCreated = phase;
      instances.push(row);
      floorSeq += 1;
    }
  }

  // --- slabs ---------------------------------------------------------------
  // Levels that have a drawn room, so a ceiling can be flagged when it lands
  // on a level with nothing underneath it - almost always because the level
  // switcher was left on the wrong storey before drawing (see the Ceilings
  // ribbon group's hint).
  const levelsWithRooms = new Set(rooms.map((r) => r.level));
  for (const slab of doc.slabs || []) {
    const sku = skuById(pack, slab.sku) || skuById(pack, pack.system.defaultFloorSku);
    if (!sku) continue;
    const poly = shapePolygon(slab.shape);
    if (poly.length < 3) continue;
    const a = polyArea(poly);
    const p = polyPerimeter(poly);
    const level = slab.level || defaultLevelFor(pack, sku);
    // A ceiling is not a floor: it sits at floor-to-ceiling height above its
    // level's datum, not flush with it. Without this offset a ceiling and a
    // floor on the same level land at the identical elevation - the exact
    // "ceiling drawn at floor height" bug this fixes. The Part C height reads
    // the same `ceilingElevation`, so the two never disagree.
    const isCeiling = sku.category === "ceiling";
    // A floor drawn on the roof-eaves cut is still owned by the top storey,
    // but it sits at that cut, not on the storey floor. A ceiling never does.
    const levelRec = (pack.levels || []).find((l) => l.id === level || l.name === level);
    const eavesZ = !isCeiling && slab.atEaves === true ? roofEavesElevation(levelRec) : null;
    const elevation = eavesZ != null
      ? eavesZ
      : isCeiling
        ? ceilingElevation(pack, slab, level, doc)
        : floorLevel(pack, slab, level);
    const slabDepth = sku.geometry?.thickness || 0.085;
    const spot = !isCeiling && eavesZ == null ? spotLevelLabel(pack, slab, level) : null;
    if (isCeiling && !levelsWithRooms.has(level)) {
      const levelName = (pack.levels || []).find((l) => l.id === level)?.name || level;
      warnings.push(`Ceiling "${sku.name}" is on ${levelName}, which has no rooms drawn yet - check the level switcher before drawing ceilings.`);
    }

    sketchForms.push({
      kind: "Floor",
      selectKind: "slab",
      elementId: slab.id,
      name: sku.name,
      isSolid: true,
      depth: slabDepth,
      // A floor or eaves slab hangs below its level line (the slab top); a
      // ceiling hangs from its line. `elevation` is the underside either way.
      elevation: isCeiling ? elevation : elevation - slabDepth,
      ...(spot ? { spotLevel: spot } : {}),
      profileLoops: [polyLoop(poly)],
      status: objectStatus(slab),
    });

    const row = baseRow(pack, sku, slab.id, objectStatus(slab));
    applyMeasures(row, sku, {
      area: a,
      perimeter: p,
      volume: a * (sku.geometry?.thickness || 0.085),
      count: 1,
    });
    row.level = level;
    row.kind = "slab";
    row.phaseCreated = phase;
    instances.push(row);
  }

  // --- roofs ---------------------------------------------------------------
  for (const roof of doc.roofs || []) {
    const sku = skuById(pack, roof.sku) || skuById(pack, pack.system.defaultRoofSku);
    if (!sku) continue;
    const poly = shapePolygon(roof.shape);
    if (poly.length < 3) continue;
    const areas = roofPlanAreas(poly, (roof.cuts || []).map((cut) => ({
      kind: cut.kind,
      poly: shapePolygon(cut.shape),
    })));
    const a = areas.retained;
    const form = roof.form || "flat";
    const levelZ = levelElevation(pack, roof.level);
    // The plate is where the roof meets the wall. The number handed to the
    // shell is the eave, which sits lower by the overhang times the slope.
    const plate = (levelZ < 0.05 ? (pack.system.wallHeight || 2.8) : levelZ) + roofOffsetMm(roof) / 1000;
    const elevation = plate - roofEaveDropM(roof);

    sketchForms.push({
      kind: "Roof",
      selectKind: "roof",
      elementId: roof.id,
      name: sku.name,
      isSolid: true,
      depth: sku.geometry?.thickness || 0.125,
      elevation,
      plate,
      roofForm: form,
      roofPitch: form === "flat" ? 0 : Math.min(60, Math.max(5, roof.pitch ?? 30)),
      roofRidge: roof.ridge === "short" ? "short" : "long",
      // Gable only: the overhang (metres) the shell works its eaves from, the
      // ridge off the middle (mm from the low wall), and the second slope.
      roofOverhang: roofOverhangMm(roof) / 1000,
      ...(form === "gable" && roofRidgeOffsetMm(roof) != null ? { roofRidgeOffset: roofRidgeOffsetMm(roof) } : {}),
      ...(form === "gable" && roofPitch2Deg(roof) != null ? { roofPitch2: roofPitch2Deg(roof) } : {}),
      // Plan cuts, in metres. The 3D roof stops at these. A hole and a
      // remove are the same absence of roof; the plan still tells them apart.
      roofCuts: (roof.cuts || [])
        .map((cut) => shapePolygon(cut.shape))
        .filter((ring) => ring.length >= 3),
      profileLoops: [polyLoop(poly)],
      status: objectStatus(roof),
    });

    const row = baseRow(pack, sku, roof.id, objectStatus(roof));
    row.family = form === "flat"
      ? "Basic Roof"
      : `${form.charAt(0).toUpperCase()}${form.slice(1)} Roof`;
    applyMeasures(row, sku, { area: a, count: 1 });
    row.level = roof.level || defaultLevelFor(pack, sku);
    row.kind = "roof";
    row.phaseCreated = phase;
    row.phaseDemolished = "None";
    instances.push(row);
  }

  // --- walls ---------------------------------------------------------------
  // Resolved base per wall id, so an opening in an attached wall reads the
  // same elevation the wall itself got rather than resolving it a second time
  // (and warning about the same broken attach twice).
  const wallBases = new Map();
  // Wall rows by wall id, so the openings below can take their area off the
  // face the material takeoff counts bricks over (materials.js).
  const wallRows = new Map();
  // Full-storey walls whose top is fixed no longer reach the level above after
  // a level edit; they are listed once, never silently stretched.
  const shortWalls = [];
  for (const wall of walls) {
    const sku = skuById(pack, wall.sku);
    if (!sku) continue;
    if (wall.drawn && wall.top !== "level-above" && wall.category !== "foundation") {
      const level = (pack.levels || []).find((l) => l.id === wall.level);
      const rise = levelAboveRise(pack.levels, wall.level);
      if (
        rise !== null
        && Number.isFinite(level?.floorToFloor)
        && Math.abs(wall.height - level.floorToFloor) < 1e-6
        && Math.abs(rise - wall.height) > 1e-3
      ) {
        shortWalls.push(`${objectLabel(pack, { sku: wall.sku, id: wall.id })} on ${levelName(pack, wall.level)} (${Math.round(wall.height * 1000)} mm vs ${Math.round(rise * 1000)} mm to the level above)`);
      }
    }
    // A base attach raises this wall's base and takes the difference out of its
    // height, so `area`/`volume` below are the attached wall's, not the
    // as-drawn wall's. Room-derived walls carry no attach and resolve to the
    // level datum exactly as they always did.
    const base = resolvedBase(doc, pack, wall, wall.height || sku.geometry?.height || wallHeight);
    if (base.warning) warnings.push(base.warning);
    wallBases.set(wall.id, base);
    const height = base.height;
    const a = wall.length * height;

    const row = baseRow(pack, sku, wall.id, wall.status || "planned");
    applyMeasures(row, sku, {
      length: wall.length,
      area: a,
      // Core thickness only when the job asks for it and the type states one;
      // plaster is then its own quantity (finish-model.js).
      volume: a * (coreBasis && sku.geometry?.coreThickness > 0 ? sku.geometry.coreThickness : wall.thickness),
      count: 1,
    });
    // `area` stays gross because the QS workbook reads it; `faceArea` is net
    // of openings once they are placed below.
    row.faceArea = a;
    row.coreThickness = sku.geometry?.coreThickness > 0 ? sku.geometry.coreThickness : wall.thickness;
    wallRows.set(wall.id, row);
    row.external = isExternalWall(wall);
    row.level = wall.level;
    // Only a directly-drawn wall/foundation segment is a selectable doc
    // entity (kind "segment" - see model.js's KIND_TO_ARRAY). A room-derived
    // shared wall exists only for the duration of this compile and has
    // nothing on the plan a click could select, so it carries no kind.
    row.kind = wall.drawn ? "segment" : null;
    // A room-derived wall is drawn, and the bill can point at it, but it is
    // not a segment in the document, so the plan locator is not given one.
    if (!wall.drawn) row.pickKind = "derivedWall";
    if (wall.derived) {
      row.derived = true;
      row.hostWallId = wall.hostWallId;
    }
    instances.push(row);

    sketchForms.push({
      kind: "Wall",
      // A room-derived wall is not a document object. The bill's model still
      // picks it; the plan locator does not, because there is no segment to select.
      selectKind: wall.drawn ? "segment" : "derivedWall",
      elementId: wall.id,
      name: sku.name,
      thickness: wall.thickness,
      depth: height,
      elevation: base.elevation,
      status: wall.status || "planned",
      profileLoops: [{
        length: wall.length,
        curves: wallProfileCurves(wall),
      }],
    });
  }
  if (shortWalls.length) {
    warnings.push(`Fixed-height walls no longer meet the level above: ${shortWalls.join("; ")}. Set their top to "up to level above", or change their height.`);
  }

  const conflictWalls = walls.filter((w) => w.heightConflict);
  if (conflictWalls.length) {
    warnings.push(`${conflictWalls.length} shared wall${conflictWalls.length === 1 ? "" : "s"} sit between rooms with different wall heights; the taller height is used: ${conflictWalls.slice(0, 5).map((w) => `${levelName(pack, w.level)} ${Math.round(w.height * 1000)} mm`).join("; ")}${conflictWalls.length > 5 ? "; ..." : ""}.`);
  }

  // --- openings ------------------------------------------------------------
  const nonStandardOpenings = [];
  for (const opening of doc.openings || []) {
    const wall = wallForOpening(doc, pack, walls, opening);
    if (!wall || !hostOk(pack, opening.sku, wall)) continue;
    const placed = openingOnWall(doc, pack, opening, wall);
    const sku = placed.sku;
    if (!sku) continue;
    const size = openingSize(pack, opening);

    const row = baseRow(pack, sku, opening.id, objectStatus(opening));
    const voidArea = openingVoidArea(size.width, size.height, sku, size.rise);
    applyMeasures(row, sku, { count: 1, area: voidArea });
    row.type = sizedTypeName(sku, size);
    if (Number.isFinite(size.width) && Number.isFinite(size.height)) row.openingSize = { width: size.width, height: size.height };
    const kind = markKind(pack, opening);
    if (kind) {
      row.markKind = kind;
      if (opening.mark) row.mark = opening.mark;
    }
    const hostRow = wallRows.get(wall.id);
    if (hostRow) hostRow.faceArea = Math.max(0, hostRow.faceArea - voidArea);
    if (size.nonStandard) {
      row.nonStandardSize = true;
      nonStandardOpenings.push(`${opening.mark ? `${opening.mark} ` : ""}${row.type} on ${levelName(pack, wall.level)}`);
    }
    row.hostWallId = wall.id;
    row.external = isExternalWall(wall);
    row.level = wall.level;
    row.kind = "opening";
    instances.push(row);

    const tick = {
      kind: sku.category === "window" ? "Window" : "Opening",
      selectKind: "opening",
      elementId: opening.id,
      name: sku.name,
      hostWallId: wall.id,
      depth: size.height || (sku.category === "window" ? 1.2 : 2.1),
      sill: sku.category === "door" ? 0 : (size.sill ?? (sku.category === "window" ? 0.9 : 0)),
      // Follows its host wall's base, so a door in a wall attached to a
      // foundation is not left sitting at the level datum below it.
      elevation: wallBases.get(wall.id)?.elevation ?? levelElevation(pack, wall.level),
      status: objectStatus(opening),
      ...(kind && opening.mark ? { mark: opening.mark, markSide: markSide(doc, wall, placed, opening, kind) } : {}),
      profileLoops: [{
        length: placed.width,
        curves: [{
          kind: "Line",
          length: placed.width,
          start: [placed.a.x, placed.a.y, 0],
          end: [placed.b.x, placed.b.y, 0],
        }],
      }],
    };
    if (isArchHead(sku)) {
      tick.head = "arch";
      tick.rise = size.rise;
    }
    if (doorSwings(sku)) {
      const swing = doorSwing(wall, placed, opening);
      tick.profileLoops[0].curves.push({
        kind: "Arc",
        length: placed.width * 1.57,
        start: [swing.free.x, swing.free.y, 0],
        end: [swing.leaf.x, swing.leaf.y, 0],
      });
    }
    sketchForms.push(tick);
  }

  if (nonStandardOpenings.length) {
    warnings.push(`Non-standard window size, firm to confirm: ${nonStandardOpenings.join("; ")}.`);
  }

  // --- finishes ------------------------------------------------------------
  // After walls and openings, because a finish is measured net of the openings
  // on its face and up to the wall's resolved top.
  const finishes = resolveFinishes(doc, pack, walls, { wallBases });
  instances.push(...finishes.rows);
  warnings.push(...finishes.warnings);
  // The 3D view paints each side of a wall with the finish that covers it.
  const faceFills = wallFaceFills(doc, finishes.bands);
  for (const form of sketchForms) {
    if ((form.kind || "").toLowerCase() !== "wall") continue;
    const sides = faceFills.get(form.elementId);
    if (!sides || (!sides[1] && !sides[-1])) continue;
    form.faceFills = { 1: sides[1] || null, [-1]: sides[-1] || null };
  }

  // --- items ---------------------------------------------------------------
  for (const item of doc.items || []) {
    const sku = skuById(pack, item.sku);
    if (!sku) continue;
    const row = baseRow(pack, sku, item.id, objectStatus(item));
    const wall = item.host === "joinery"
      ? walls.find((w) => w.id === item.wallId)
      : null;
    const measures = { count: 1 };
    if (joineryIsRun(sku) && wall) measures.length = joineryAlong(item, wall);
    applyMeasures(row, sku, measures);
    row.level = effectiveLevel(item, pack);
    row.kind = "item";
    instances.push(row);

    const poly = item.host === "joinery" ? joineryPolygon(item, sku, wall) : null;
    const box = poly?.length >= 4 ? null : itemRect(item, sku);
    const heights = joineryHeights(item, sku, wall?.height);
    const depth = joineryIsRun(sku) ? (heights.top - heights.bottom) : (sku.geometry?.height || 0.4);
    // Doors, windows and furniture stand on the finished floor, not the slab.
    const elevation = finishedLevel(doc, pack, effectiveLevel(item, pack)) + (joineryIsRun(sku) ? heights.bottom : 0);
    sketchForms.push({
      kind: "Extrusion",
      selectKind: "item",
      elementId: item.id,
      name: sku.name,
      isSolid: true,
      depth,
      elevation,
      profileLoops: [polyLoop(poly?.length >= 4
        ? poly
        : [
          [box.x, box.y],
          [box.x + box.w, box.y],
          [box.x + box.w, box.y + box.h],
          [box.x, box.y + box.h],
        ])],
      status: objectStatus(item),
    });
  }

  // --- beams ---------------------------------------------------------------
  for (const beam of doc.beams || []) {
    const sku = skuById(pack, beam.sku);
    if (!sku) continue;
    const len = Math.hypot(beam.x2 - beam.x1, beam.y2 - beam.y1);
    const maxSpan = pack.recipes?.maxSpan?.[sku.id];
    const minLen = pack.recipes?.minLength?.[sku.id] || 0;
    if (len > (maxSpan ?? Infinity) + 1e-6 || len < minLen) continue;
    if (!beamHostsOk(walls, pack, beam, sku.id)) continue;

    const row = baseRow(pack, sku, beam.id, objectStatus(beam));
    applyMeasures(row, sku, { length: len, count: 1 });
    row.level = effectiveLevel(beam, pack);
    row.kind = "beam";
    instances.push(row);

    const base = resolvedBase(doc, pack, beam, drawnObjectHeight(pack, beam));
    if (base.warning) warnings.push(base.warning);

    sketchForms.push({
      kind: "Extrusion",
      selectKind: "beam",
      elementId: beam.id,
      name: sku.name,
      depth: base.height,
      elevation: base.elevation,
      profileLoops: [segLoop(beam.x1, beam.y1, beam.x2, beam.y2, sku.geometry?.width || 0.11)],
      status: objectStatus(beam),
    });
  }

  // --- stairs --------------------------------------------------------------
  for (const stair of doc.stairs || []) {
    const sku = skuById(pack, stair.sku);
    if (!sku) continue;
    const row = baseRow(pack, sku, stair.id, objectStatus(stair));
    applyMeasures(row, sku, { count: 1 });
    row.level = stair.level || defaultLevelFor(pack, sku);
    row.kind = "stair";
    instances.push(row);

    if (Number.isFinite(stair.x) && Number.isFinite(stair.y)) {
      const g = sku.geometry || {};
      const width = g.width > 0 ? g.width : 0.9;
      const going = g.going > 0 ? g.going : 0.25;
      const riser = g.riser > 0 ? g.riser : 0.175;
      const levelId = row.level;
      const levelRec = (pack.levels || []).find((l) => l.id === levelId);
      const rise = (Number(levelRec?.floorToFloor) > 0.2 ? levelRec.floorToFloor : null)
        ?? (pack.system?.wallHeight > 0.2 ? pack.system.wallHeight : 2.7);
      const steps = Math.max(2, Math.round(rise / riser));
      const length = going * steps;
      const rot = ((Number(stair.rotation) || 0) * Math.PI) / 180;
      const dx = Math.cos(rot);
      const dy = Math.sin(rot);
      const px = -dy * width;
      const py = dx * width;
      const x = stair.x;
      const y = stair.y;
      sketchForms.push({
        kind: "Extrusion",
        selectKind: "stair",
        elementId: stair.id,
        name: sku.name,
        isSolid: true,
        depth: riser * steps,
        elevation: finishedLevel(doc, pack, levelId),
        profileLoops: [polyLoop([
          [x, y],
          [x + dx * length, y + dy * length],
          [x + dx * length + px, y + dy * length + py],
          [x + px, y + py],
        ])],
        status: objectStatus(stair),
      });
    }
  }

  // --- services ------------------------------------------------------------
  // One row per counted run, carrying its true 3D length. Only explicit
  // fittings (placed components, counted as items above) are counted: no
  // fitting SKU or routing rule exists in the pack to derive elbows from.
  const takeoff = serviceTakeoff(doc, pack);
  for (const run of takeoff.runs) {
    if (!run.include) continue;
    const { edge, measure: m, sku, network } = run;
    const row = baseRow(pack, sku, edge.id, network.status);
    applyMeasures(row, sku, { length: m.length, count: 1 });
    row.level = edgeHomeLevel(doc, pack, edge);
    row.kind = "serviceEdge";
    row.networkId = network.id;
    row.system = network.system;
    row.mode = edge.mode;
    row.planLength = m.plan;
    row.verticalRise = Math.abs(m.dz);
    // Grade along the run's own direction; a riser has none (null, not 0).
    row.slope = m.slope;
    row.gradient = runGradient(m.slope);
    // Wastage on the material, after the measured length - null unless the SKU
    // states a wasteFactor. Never added to `length`.
    if (run.orderLength !== null) {
      row.wasteFactor = sku.cost.wasteFactor;
      row.orderLength = run.orderLength;
    }
    row.phaseCreated = phase;
    instances.push(row);
  }
  // Bends. Where the pipe SKU names a fitting for the angle (`fittings`, e.g.
  // { "bend90": "SKU_ID" }) the row is that fitting, so it prices from its own
  // rate. Where it names none, the bend is still counted - the quantity is
  // known - under a derived line the QS can price, and flagged as derived.
  const nodeById = new Map((doc.serviceNodes || []).map((n) => [n.id, n]));
  for (const bend of takeoff.bends) {
    if (bend.mixed) continue;
    const pipe = skuById(pack, bend.skuId);
    const network = (doc.serviceNetworks || []).find((n) => n.id === bend.networkId);
    if (!pipe || !network) continue;
    const key = bend.standard === null ? "other" : String(bend.standard).replace(".", "_");
    const fitting = skuById(pack, pipe.fittings?.[`bend${key}`]);
    const status = network.status;
    let row;
    if (fitting) {
      row = baseRow(pack, fitting, bend.nodeId, status);
    } else {
      const label = bend.standard === null ? "Non-standard bend" : `${bend.standard}° bend`;
      row = {
        category: "Service fittings",
        model: `BEND-${bend.standard === null ? "OTHER" : bend.standard}:${pipe.id}`,
        family: "",
        type: `${label}, ${pipe.name}`,
        elementId: bend.nodeId,
        count: 1,
        unit: "ea",
        rateRef: null,
        colourClass: pipe.drawing?.colourClass ?? "other",
        status,
        derived: true,
      };
    }
    row.count = 1;
    row.kind = nodeById.get(bend.nodeId) ? "serviceNode" : null;
    row.level = bend.level;
    row.networkId = bend.networkId;
    row.system = network.system;
    row.angle = bend.angle;
    row.phaseCreated = phase;
    instances.push(row);
  }
  warnings.push(...takeoff.warnings);

  explodeRecipes(doc, pack, instances, walls.filter((w) => !w.drawn && !w.derived));

  return {
    documentKind: "Planner",
    schema: "sp.extract/2",
    title: pack.name,
    path: "planner",
    activeView: "Planner",
    viewType: "FloorPlan",
    extractedAt: new Date().toISOString(),
    units: "meters / square meters / cubic meters",
    instances,
    sketchForms,
    rooms,
    warnings,
    // Faces the bill can click that are not building solids: each finish, proud
    // of the wall or floor it covers. The main 3D view does not draw these.
    finishFaces: finishes.faces,
    // Additive: per-network totals and the drainage findings. `schematicLength`
    // is shown for information and is in no instance row.
    services: {
      networks: takeoff.networks,
      drainage: takeoff.drainage,
    },
    walls: walls.map((w) => ({
      id: w.id,
      sku: w.sku,
      // The storey this wall belongs to. Additive (the payload is
      // additive-only), and the reason it is here is ifc.js: an exporter that
      // has to file every wall under a building storey would otherwise have to
      // re-derive walls just to learn which one.
      level: w.level,
      length: w.length,
      thickness: w.thickness,
      // The attached height and base, not the as-drawn ones, so a consumer of
      // this row and the schedule row above never disagree about a wall.
      height: wallBases.get(w.id)?.height ?? w.height,
      baseElevation: wallBases.get(w.id)?.elevation ?? levelElevation(pack, w.level),
      attachedTo: wallBases.get(w.id)?.attachedTo?.label ?? null,
      external: isExternalWall(w),
      roomIds: w.roomIds,
      status: w.status,
    })),
    plans: [{
      id: "planner",
      name: "Planner",
      viewType: "FloorPlan",
      discipline: "Floor Plans",
      level: pack.system.defaultLevel || pack.levels?.[0]?.id || "Level 1",
      elevation: 0,
      isActive: true,
      sketchForms,
    }],
  };
}

/**
 * Metres of `wall` that one of `drawn` already runs under: parallel, within
 * reach of its line, overlapping along it. The same test the wall elevation
 * uses to show a footing under a wall. Overlapping footings count once.
 */
function coveredLength(wall, drawn) {
  const dx = wall.x2 - wall.x1;
  const dy = wall.y2 - wall.y1;
  const len = Math.hypot(dx, dy);
  if (!(len > 0)) return 0;
  const ux = dx / len;
  const uy = dy / len;
  const spans = [];
  for (const f of drawn) {
    const fdx = f.x2 - f.x1;
    const fdy = f.y2 - f.y1;
    const fl = Math.hypot(fdx, fdy) || 1;
    if (Math.abs((fdx * ux + fdy * uy) / fl) < 0.996) continue;
    const mx = (f.x1 + f.x2) / 2 - wall.x1;
    const my = (f.y1 + f.y2) / 2 - wall.y1;
    if (Math.abs(mx * uy - my * ux) > ((wall.thickness || 0) + (f.thickness || 0)) / 2 + 0.05) continue;
    const a = (f.x1 - wall.x1) * ux + (f.y1 - wall.y1) * uy;
    const b = (f.x2 - wall.x1) * ux + (f.y2 - wall.y1) * uy;
    const from = Math.max(0, Math.min(a, b));
    const to = Math.min(len, Math.max(a, b));
    if (to > from) spans.push([from, to]);
  }
  spans.sort((p, q) => p[0] - q[0]);
  let covered = 0;
  let end = -Infinity;
  for (const [from, to] of spans) {
    if (to <= end) continue;
    covered += to - Math.max(from, end);
    end = to;
  }
  return Math.min(covered, wall.length ?? len);
}

/**
 * Implied quantities: things the contractor never draws but the QS must price.
 * A masonry wall implies a foundation under it; a room implies a floor.
 * A foundation drawn along part of a room wall takes that part out of the
 * implied length, and only that part. A footing does not cover a foundation
 * wall's length or the other way round.
 */
function explodeRecipes(doc, pack, instances, roomWalls) {
  const hasFloor = instances.some((row) => row.category === "Floors");
  const drawnFoundations = deriveDrawnWalls(doc, pack)
    .filter((w) => skuById(pack, w.sku)?.category === "foundation");

  const lengthBySku = new Map();
  for (const wall of roomWalls) {
    lengthBySku.set(wall.sku, (lengthBySku.get(wall.sku) || 0) + wall.length);
  }
  const uncoveredCache = new Map();
  const uncoveredLength = (wallSku, strip) => {
    const key = `${wallSku}|${strip}`;
    if (!uncoveredCache.has(key)) {
      const cover = drawnFoundations.filter((f) => isStripFooting(skuById(pack, f.sku)) === strip);
      let len = 0;
      for (const wall of roomWalls) {
        if (wall.sku === wallSku) len += wall.length - coveredLength(wall, cover);
      }
      uncoveredCache.set(key, len);
    }
    return uncoveredCache.get(key);
  };
  const areaByWallSku = new Map();
  const perimeterByWallSku = new Map();
  for (const room of doc.rooms || []) {
    areaByWallSku.set(room.wallSku, (areaByWallSku.get(room.wallSku) || 0) + roomArea(room));
    perimeterByWallSku.set(
      room.wallSku,
      (perimeterByWallSku.get(room.wallSku) || 0) + roomPerimeter(room),
    );
  }

  const implied = new Map();
  for (const rule of pack.recipes?.requires || []) {
    const add = skuById(pack, rule.addSku);
    if (!add) continue;
    const prev = implied.get(add.id) || { sku: add, length: 0, area: 0 };

    if (rule.per === "wallLength") {
      const foundation = add.category === "foundation";
      const len = foundation
        ? uncoveredLength(rule.whenSku, isStripFooting(add))
        : lengthBySku.get(rule.whenSku) || 0;
      if (len <= 1e-6) continue;
      prev.length += len;
      if (foundation) prev.perWall = true;
    } else if (rule.per === "roomPerimeter") {
      const len = perimeterByWallSku.get(rule.whenSku) || 0;
      if (len <= 0) continue;
      prev.length += len;
    } else if (rule.per === "roomArea") {
      if (hasFloor && add.category === "floor") continue;
      const a = areaByWallSku.get(rule.whenSku) || 0;
      if (a <= 0) continue;
      prev.area += a;
    } else {
      continue;
    }
    implied.set(add.id, prev);
  }

  let n = 1;
  for (const { sku, length, area, perWall } of implied.values()) {
    if (!perWall && instances.some((row) => row.model === sku.id)) continue;
    const g = sku.geometry || {};
    const row = baseRow(pack, sku, `impl${n}`, "planned");
    row.family = sku.family || sku.name;
    row.implied = true;
    const measures = { count: 1 };
    if (length) {
      measures.length = length;
      measures.volume = length * (g.width || 0.4) * (g.depth || g.thickness || 0.45);
    }
    if (area) {
      measures.area = area;
      measures.volume = area * (g.thickness || 0.085);
    }
    applyMeasures(row, sku, measures);
    instances.push(row);
    n += 1;
  }
}
