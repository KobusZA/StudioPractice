import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { compile, resolvedBase } from "../compile.js";
import { normalizeDoc } from "../model.js";
import { normalizePackUnits } from "../schema.js";
import { deriveWalls, skuDrawnHeight } from "../walls.js";
import { applyLevelElevations, mergedLevels } from "../level-view.js";
import { migrateToSlabDatum } from "../slab-datum.js";

const pack = normalizePackUnits(
  JSON.parse(readFileSync(new URL("../../samples/tsp-pack.json", import.meta.url))),
);

const WALL = "TSP_WAL_MASONARY_WALL_220MM";
const PARTITION = "TSP_WAL_MASONARY_WALL_110MM";
const GFL = "01 GFL";
const FND = "00 FOUNDATION";
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg || ""} expected ${b}, got ${a}`);

/** The pack a job sees: the template with the job's own levels laid over it. */
const packFor = (doc) => ({
  ...pack,
  levels: applyLevelElevations(mergedLevels(pack.levels, doc.levels), doc.levelElevations),
});

/** A job as an old file holds it: no marker, a stated build-up. */
function oldJob(extra = {}) {
  return normalizeDoc({
    rooms: [{ id: "r1", name: "r1", use: "living", level: GFL, wallSku: WALL, rect: { x: 0, y: 0, w: 5, h: 4 } }],
    segments: [
      { id: "fixed", sku: PARTITION, level: GFL, x1: 8, y1: 0, x2: 12, y2: 0 },
      { id: "up", sku: WALL, level: GFL, top: "level-above", x1: 8, y1: 2, x2: 12, y2: 2 },
      { id: "off", sku: WALL, level: GFL, baseOffset: 0.1, x1: 8, y1: 4, x2: 12, y2: 4 },
    ],
    beams: [],
    floorBuildUp: 30,
    ...extra,
  });
}

test("an old file reads as unmarked, a new job as slab-top", () => {
  assert.equal(oldJob().levelDatum, null);
  assert.equal(normalizeDoc({}).levelDatum, null);
});

test("a job with a 30 mm build-up keeps every wall's top and height when its level line moves to the slab top", () => {
  const doc = oldJob();
  const partitionH = skuDrawnHeight(pack.skus.find((s) => s.id === PARTITION)) ?? pack.system.wallHeight;
  const moved = migrateToSlabDatum(doc, pack);
  assert.equal(moved.shiftMm, 30);
  assert.equal(doc.levelDatum, "slab");

  // Everything but the ground storey reads 30 mm higher.
  const p = packFor(doc);
  const at = (id) => p.levels.find((l) => l.id === id).elevation;
  near(at(GFL), 0);
  near(at("02 L1"), 3.03);
  near(at(FND), -0.57);

  const out = compile(doc, p);
  const wall = (id) => out.walls.find((w) => w.id === id);
  // Old: the base was 30 mm below the line and the top at 3.000. Now the base
  // is the line and the top 30 mm higher, so the height is the same 3.030.
  const roomWalls = out.walls.filter((w) => w.level === GFL && w.roomIds?.includes("r1"));
  assert.ok(roomWalls.length);
  for (const w of roomWalls) {
    near(w.baseElevation, 0);
    near(w.height, 3.03);
  }
  near(wall("up").baseElevation, 0);
  near(wall("up").height, 3.03);
  // A fixed height stays what it was, plus the drop it used to add: top 30 mm up.
  near(wall("fixed").height, partitionH + 0.03);
  // A wall that already sat on an offset moves with it.
  near(wall("off").baseElevation, 0.13);
  near(wall("off").height, 3);

  // Foundation walls still run from the foundation level to the wall base.
  const found = deriveWalls(doc, p).filter((w) => w.derived);
  assert.ok(found.length);
  for (const f of found) {
    const base = resolvedBase(doc, p, f, f.height);
    near(base.elevation, -0.57);
    near(base.elevation + base.height, f.hostWallId === "off" ? 0.13 : 0, `under ${f.hostWallId}`);
  }
});

test("a ground roof and a beam get the same lift, and an upper roof moves with its level", () => {
  const doc = oldJob({
    roofs: [{ id: "g", level: GFL, shape: { kind: "rect", x: 0, y: 0, w: 5, h: 4 }, offset: 100 }],
    beams: [{ id: "b1", sku: "TSP_BEAM_TEST", level: GFL, x1: 0, y1: 0, x2: 1, y2: 0 }],
  });
  migrateToSlabDatum(doc, pack);
  near(doc.roofs[0].offset, 130);
  near(doc.beams[0].baseOffset, 0.03);
});

test("a job with no build-up has nothing to move: only the marker is set", () => {
  const doc = oldJob({ floorBuildUp: null });
  const before = JSON.stringify({ ...doc, levelDatum: null });
  assert.equal(migrateToSlabDatum(doc, pack), null);
  assert.equal(doc.levelDatum, "slab");
  assert.equal(JSON.stringify({ ...doc, levelDatum: null }), before);
});

test("it runs once: the marker survives a save and reload, and a second pass changes nothing", () => {
  const doc = oldJob();
  migrateToSlabDatum(doc, pack);
  const reloaded = normalizeDoc(JSON.parse(JSON.stringify(doc)));
  assert.equal(reloaded.levelDatum, "slab");
  const before = JSON.stringify(reloaded);
  assert.equal(migrateToSlabDatum(reloaded, pack), null);
  assert.equal(JSON.stringify(reloaded), before);
});

test("a level the job inserted moves too, and an elevation the user already overrode moves from that value", () => {
  const doc = oldJob({
    levels: [{ id: "Mezz", name: "Mezz", elevation: 4.2, floorToFloor: null, floorToCeiling: null }],
    levelElevations: { "02 L1": 3.1 },
  });
  migrateToSlabDatum(doc, pack);
  near(doc.levels[0].elevation, 4.23);
  near(doc.levelElevations["02 L1"], 3.13);
});
