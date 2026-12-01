// BOS-03: a wall type is the bare masonry, 110 or 220 mm, drawn and measured at
// that thickness. Plaster is a finish on both faces, counted once. A type that
// still carries plaster (an older pack) keeps its overall width and its label.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { compile } from "../compile.js";
import { normalizeDoc } from "../model.js";
import { normalizePackUnits } from "../schema.js";
import { drawnWallThickness, wallThicknessLabel } from "../walls.js";

const pack = normalizePackUnits(
  JSON.parse(readFileSync(new URL("../../samples/tsp-pack.json", import.meta.url))),
);

const sku = (id) => pack.skus.find((s) => s.id === id);

test("the 220 mm wall is bare: drawn at 220 mm and named without plaster", () => {
  const wall = sku("TSP_WAL_MASONARY_WALL_220MM");
  assert.equal(wall.geometry.thickness, 0.22);
  assert.equal(wall.geometry.coreThickness, 0.22);
  assert.equal(drawnWallThickness(wall), 0.22);
  assert.equal(wall.name, "Masonary wall 220mm");
  assert.equal(wallThicknessLabel(wall), "220 mm");
  assert.equal(wall.compliance.plastered, false);
});

test("the 110 mm and pool walls are bare too", () => {
  const partition = sku("TSP_WAL_MASONARY_WALL_110MM");
  assert.equal(partition.geometry.thickness, 0.11);
  assert.equal(wallThicknessLabel(partition), "110 mm");
  const pool = sku("TSP_WAL_POOL_MASONRY_WALL_220MM");
  assert.equal(pool.geometry.thickness, 0.22);
  assert.equal(pool.name, "Pool Masonry wall 220mm");
  assert.equal(pack.skus.some((s) => s.category === "wall" && /plaster/i.test(`${s.id} ${s.name}`)), false);
});

test("the foundation perimeter wall is bare at 220 mm, and the no-plaster foundation is untouched", () => {
  const perimeter = sku("TSP_FND_MASONARY_WALL_220MM_FOUNDATI_2");
  assert.equal(perimeter.name, "Masonary wall 220mm Foundation Perimeter");
  assert.equal(perimeter.geometry.thickness, 0.22);
  assert.equal(perimeter.geometry.width, 0.22);
  const plain = sku("TSP_FND_MASONARY_WALL_220MM_FOUNDATI");
  assert.equal(plain.geometry.thickness, 0.24);
  assert.equal(wallThicknessLabel(plain).includes("plaster"), false);
});

test("boundary masonry is the bare leaf, and precast and face brick are as they were", () => {
  const boundary = pack.skus.filter((s) => s.category === "boundarywall");
  assert.equal(boundary.length, 13);
  assert.equal(sku("TSP_BND_BRICK_220_1800").geometry.thickness, 0.22);
  assert.equal(sku("TSP_BND_BRICK_110_PIERS_1800").geometry.thickness, 0.11);
  assert.equal(sku("TSP_BND_BLOCK_140_PIERS_1800").geometry.thickness, 0.14);
  assert.equal(sku("TSP_BND_BLOCK_190_PIERS_1800").geometry.thickness, 0.19);
  assert.equal(sku("TSP_BND_FACE_220_1800").geometry.thickness, 0.22);
  assert.equal(sku("TSP_BND_PRECAST_1800").geometry.thickness, 0.05);
  assert.equal(boundary.some((s) => /plaster/i.test(`${s.id} ${s.name}`)), false);
});

test("an older type that still carries plaster keeps its overall width and its label", () => {
  const old = {
    category: "wall",
    geometry: { thickness: 0.24, coreThickness: 0.22 },
    compliance: { plastered: true },
  };
  assert.equal(drawnWallThickness(old), 0.24);
  assert.match(wallThicknessLabel(old), /220 mm masonry \+ plaster \(240 mm overall\)/);
});

test("masonry volume is on the bare thickness, and the plaster coat is billed once on top", () => {
  const doc = normalizeDoc({
    segments: [{
      id: "w1",
      sku: "TSP_WAL_MASONARY_WALL_220MM",
      level: "01 GFL",
      x1: 0, y1: 0, x2: 4, y2: 0,
    }],
  });
  const compiled = compile(doc, pack);
  const wall = compiled.instances.find((r) => r.model === "TSP_WAL_MASONARY_WALL_220MM");
  assert.ok(Math.abs(wall.volume - 4 * 3 * 0.22) < 1e-6);
  const coats = compiled.instances.filter((r) => r.finishCategory === "plaster" || r.finishCategory === "render");
  assert.equal(coats.length > 0, true);
  const area = coats.reduce((sum, r) => sum + (r.area || 0), 0);
  assert.ok(Math.abs(area - 2 * 4 * 3) < 1e-6, "one coat on each face, no more");
});

test("a job saved on a (plaster) type moves to the bare type with its centreline untouched", () => {
  const doc = normalizeDoc({
    segments: [{
      id: "w1",
      sku: "TSP_WAL_MASONARY_WALL_220MM_PLASTER",
      level: "01 GFL",
      x1: 1, y1: 2, x2: 5, y2: 2,
      location: "exterior",
    }, {
      id: "w2",
      sku: "TSP_WAL_MASONARY_WALL_110MM_PLASTER",
      level: "01 GFL",
      x1: 1, y1: 2, x2: 1, y2: 6,
    }, {
      id: "w3",
      sku: "TSP_BND_BRICK_220_PLASTER_1800",
      level: "01 GFL",
      x1: 0, y1: 0, x2: 9, y2: 0,
    }],
    rooms: [{ id: "r1", wallSku: "TSP_WAL_POOL_MASONRY_WALL_220MM_PLAS", level: "01 GFL" }],
  });
  assert.deepEqual(doc.segments.map((s) => s.sku), [
    "TSP_WAL_MASONARY_WALL_220MM",
    "TSP_WAL_MASONARY_WALL_110MM",
    "TSP_BND_BRICK_220_1800",
  ]);
  assert.deepEqual([doc.segments[0].x1, doc.segments[0].y1, doc.segments[0].x2, doc.segments[0].y2], [1, 2, 5, 2]);
  assert.equal(doc.segments[0].location, "exterior");
  assert.equal(doc.rooms[0].wallSku, "TSP_WAL_POOL_MASONRY_WALL_220MM");
  for (const seg of doc.segments) assert.ok(sku(seg.sku), `${seg.sku} is in the pack`);
});

test("a job already on the bare types, or on any other type, is left alone", () => {
  const doc = normalizeDoc({
    segments: [
      { id: "a", sku: "TSP_WAL_MASONARY_WALL_220MM", level: "01 GFL", x1: 0, y1: 0, x2: 1, y2: 0 },
      { id: "b", sku: "TSP_FND_MASONARY_WALL_220MM_FOUNDATI_2", level: "01 GFL", x1: 0, y1: 0, x2: 1, y2: 0 },
      { id: "c", sku: "SOMETHING_ELSE", level: "01 GFL", x1: 0, y1: 0, x2: 1, y2: 0 },
    ],
    rooms: [{ id: "r1", level: "01 GFL" }],
  });
  assert.deepEqual(doc.segments.map((s) => s.sku), [
    "TSP_WAL_MASONARY_WALL_220MM",
    "TSP_FND_MASONARY_WALL_220MM_FOUNDATI_2",
    "SOMETHING_ELSE",
  ]);
  assert.equal(doc.rooms[0].wallSku, null);
});
