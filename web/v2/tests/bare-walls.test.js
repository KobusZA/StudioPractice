import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { BARE_WALL_IDS, bareWallId, bareWallSku, takesDefaultPlaster } from "../bare-walls.js";
import { compile } from "../compile.js";
import { normalizeDoc } from "../model.js";
import { normalizePackUnits } from "../schema.js";

const pack = normalizePackUnits(
  JSON.parse(readFileSync(new URL("../../samples/tsp-pack.json", import.meta.url))),
);

const plasteredWall = {
  id: "TSP_WAL_MASONARY_WALL_220MM_PLASTER",
  name: "Masonary wall 220mm (plaster)",
  category: "wall",
  geometry: { thickness: 240, height: 3000, coreThickness: 220 },
  compliance: { plastered: true, loadBearing: null },
  revit: { type: "Masonary wall 220mm (plaster)" },
};

test("a plastered template wall becomes the bare core, and keeps its Revit type", () => {
  const bare = bareWallSku(plasteredWall);
  assert.equal(bare.id, "TSP_WAL_MASONARY_WALL_220MM");
  assert.equal(bare.name, "Masonary wall 220mm");
  assert.equal(bare.geometry.thickness, 220);
  assert.equal(bare.geometry.height, 3000);
  assert.equal(bare.compliance.plastered, false);
  assert.equal(bare.compliance.loadBearing, null);
  assert.equal(bare.revit.type, "Masonary wall 220mm (plaster)");
  assert.equal(plasteredWall.geometry.thickness, 240, "the input is not changed");
});

test("making a type bare twice changes nothing more", () => {
  const once = bareWallSku(plasteredWall);
  assert.deepEqual(bareWallSku(once), once);
});

test("a type that is not plastered masonry comes back as it is", () => {
  const precast = { id: "P", name: "Precast", category: "boundarywall", geometry: { thickness: 50 }, compliance: { plastered: false } };
  assert.equal(bareWallSku(precast), precast);
  const noPlasterFoundation = { id: "F", name: "Wall 220mm Foundation (No-plaster)", category: "foundation", geometry: { thickness: 240, width: 240 } };
  assert.equal(bareWallSku(noPlasterFoundation), noPlasterFoundation);
  assert.equal(bareWallSku(null), null);
});

test("a foundation wall named (plaster) takes the core its name states, and no more", () => {
  const bare = bareWallSku({
    id: "FND_2",
    name: "Masonary wall 220mm Foundation Perimeter (plaster)",
    category: "foundation",
    geometry: { thickness: 240, width: 240, depth: 200 },
  });
  assert.equal(bare.id, "FND_2");
  assert.equal(bare.name, "Masonary wall 220mm Foundation Perimeter");
  assert.deepEqual(bare.geometry, { thickness: 220, width: 220, depth: 200 });
  const noCore = { id: "X", name: "Foundation (plaster)", category: "foundation", geometry: { thickness: 240 } };
  assert.equal(bareWallSku(noCore), noCore, "no stated core, so nothing is guessed");
});

test("only the renamed types move; every other id stays", () => {
  assert.equal(bareWallId("TSP_WAL_MASONARY_WALL_220MM_PLASTER"), "TSP_WAL_MASONARY_WALL_220MM");
  assert.equal(bareWallId("TSP_BND_BRICK_220_PLASTER_1800"), "TSP_BND_BRICK_220_1800");
  assert.equal(bareWallId("TSP_WAL_MASONARY_WALL_220MM"), "TSP_WAL_MASONARY_WALL_220MM");
  assert.equal(bareWallId("toString"), "toString");
  assert.equal(bareWallId(null), null);
  assert.equal(bareWallId(undefined), undefined);
  assert.ok(Object.values(BARE_WALL_IDS).every((id) => pack.skus.some((s) => s.id === id)), "every target is in the pack");
});

test("masonry that states a core takes the default plaster; precast and face brick do not", () => {
  assert.equal(takesDefaultPlaster(pack.skus.find((s) => s.id === "TSP_WAL_MASONARY_WALL_220MM")), true);
  assert.equal(takesDefaultPlaster(pack.skus.find((s) => s.id === "TSP_BND_BRICK_220_1800")), true);
  assert.equal(takesDefaultPlaster(pack.skus.find((s) => s.id === "TSP_BND_FACE_220_1800")), false);
  assert.equal(takesDefaultPlaster(pack.skus.find((s) => s.id === "TSP_BND_PRECAST_1800")), false);
  assert.equal(takesDefaultPlaster({ compliance: { plastered: true }, geometry: { thickness: 0.2 } }), true);
  assert.equal(takesDefaultPlaster(null), false);
});

test("a new boundary wall gets plaster on both faces, and a precast panel gets none", () => {
  const coat = (skuId) => {
    const doc = normalizeDoc({
      segments: [{ id: "b1", sku: skuId, level: "01 GFL", x1: 0, y1: 0, x2: 10, y2: 0 }],
    });
    return compile(doc, pack).instances
      .filter((r) => r.finishCategory === "plaster" || r.finishCategory === "render")
      .reduce((sum, r) => sum + (r.area || 0), 0);
  };
  const height = pack.skus.find((s) => s.id === "TSP_BND_BRICK_220_1800").geometry.height;
  assert.ok(Math.abs(coat("TSP_BND_BRICK_220_1800") - 2 * 10 * height) < 1e-6);
  assert.equal(coat("TSP_BND_PRECAST_1800"), 0);
});
