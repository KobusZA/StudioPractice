// Moving a saved job from "the level line is the finished floor" to "the level
// line is the top of the structural slab" (LEVELS-SECTIONS-REVIEW.md, decision
// A), without moving anything in the bill.
//
// Before: on the ground storey the slab top sat `floorBuildUp` below the level
// line, so ground walls started below it and ran up to the same top.
// After: the line is the slab top and the build-up is the finish above it.
//
// A job with a stated build-up b is lifted as a whole by b. Everything keeps
// its length, area, volume and height; only its elevation reads b higher:
//   - every level except the ground storey (and its split levels) moves up b,
//     so the foundation level, NGL and the floors above all keep their place
//     relative to the slab;
//   - ground ceilings, doors, windows and stairs follow on their own, because
//     they are measured from the finished floor, which is now b above the line;
//   - ground roofs, beams and columns get a base offset of +b;
//   - ground walls on a fixed height get a stored height of +b, since their
//     top used to stay put while the base dropped. A wall that runs up to the
//     level above follows that level and needs nothing.
// A job with no build-up has nothing to move: only the marker is set.
//
// Idempotent: it runs once, guarded by `doc.levelDatum`, which the saved file
// keeps. Pure logic, no DOM; ui.js calls it after the template loads.

import { applyLevelElevations, defaultWallTop, levelAboveRise, mergedLevels } from "./level-view.js";
import { floorBuildUpM, groundStorey, storeyOf } from "./floor-levels.js?v=20261201-slab-datum";
import { drawnObjectHeight } from "./compile.js?v=20261201-slab-datum";
import { effectiveLevel } from "./model.js?v=20261201-slab-datum";
import { pickWallSku } from "./walls.js?v=20261201-slab-datum";
import { roofOffsetMm } from "./roof.js";

const round6 = (n) => Math.round(n * 1e6) / 1e6;

function skuById(pack, id) {
  return pack?.skus?.find((s) => s.id === id) || null;
}

/**
 * Convert `doc` in place if it was saved before the slab-top datum. `templatePack`
 * is the template as loaded (never a job's merged pack). Returns what moved, or
 * null when nothing was converted.
 */
export function migrateToSlabDatum(doc, templatePack) {
  if (!doc || doc.levelDatum === "slab") return null;
  doc.levelDatum = "slab";
  const b = floorBuildUpM(doc);
  if (!(b > 0)) return null;

  const own = doc.levels || [];
  const elevations = doc.levelElevations || {};
  // The stack as the job saw it, so every height below is the old one.
  const levels = applyLevelElevations(mergedLevels(templatePack?.levels, own), elevations);
  const ground = groundStorey(levels);
  if (!ground) return null;
  const pack = { ...templatePack, levels };
  const onGround = (obj) => storeyOf(levels, effectiveLevel(obj, pack)) === ground.id;

  const nextElevations = { ...elevations };
  let levelsMoved = 0;
  for (const level of levels) {
    if (!Number.isFinite(level.elevation) || storeyOf(levels, level.id) === ground.id) continue;
    const to = round6(level.elevation + b);
    const ownLevel = own.find((o) => o.id === level.id);
    // A level the job inserted holds its elevation itself unless an override
    // already covers it; a template level is moved by an override.
    if (ownLevel && !Number.isFinite(elevations[level.id])) ownLevel.elevation = to;
    else nextElevations[level.id] = to;
    levelsMoved += 1;
  }
  if (Object.keys(nextElevations).length) doc.levelElevations = nextElevations;

  let objects = 0;
  for (const roof of doc.roofs || []) {
    if (!onGround(roof)) continue;
    roof.offset = roofOffsetMm(roof) + Math.round(b * 1000);
    objects += 1;
  }
  for (const beam of doc.beams || []) {
    if (!onGround(beam)) continue;
    beam.baseOffset = round6((beam.baseOffset || 0) + b);
    objects += 1;
  }
  for (const seg of doc.segments || []) {
    if (!onGround(seg)) continue;
    const category = skuById(pack, seg.sku)?.category;
    if (seg.baseAttach || seg.baseOffset || category !== "wall") {
      seg.baseOffset = round6((seg.baseOffset || 0) + b);
    } else {
      const followsLevel = !Number.isFinite(seg.height)
        && seg.top === "level-above"
        && levelAboveRise(levels, effectiveLevel(seg, pack)) !== null;
      if (followsLevel) continue;
      seg.height = round6(drawnObjectHeight(pack, seg) + b);
    }
    objects += 1;
  }
  for (const room of doc.rooms || []) {
    if (!onGround(room)) continue;
    if (Number.isFinite(room.wallHeight) && room.wallHeight > 0) {
      room.wallHeight = round6(room.wallHeight + b);
      objects += 1;
      continue;
    }
    // The room's own walls take the type's height, or the storey's rise when
    // the type is a full storey. Only a fixed type height needs stating.
    const sku = skuById(pack, pickWallSku(pack, [room]));
    const typeHeight = sku?.geometry?.height;
    if (defaultWallTop(levels, effectiveLevel(room, pack), typeHeight)) continue;
    const known = typeHeight ?? pack.system?.wallHeight;
    if (!Number.isFinite(known)) continue; // unknown stays unknown
    room.wallHeight = round6(known + b);
    objects += 1;
  }
  return { shiftMm: Math.round(b * 1000), levelsMoved, objects };
}
