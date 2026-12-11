import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { compile } from "../compile.js";
import { normalizeDoc } from "../model.js";
import { normalizePackUnits } from "../schema.js";
import { bomRows, boqRows, findRate, qtyForUnit, scheduleLineKey, scheduleTotal, untypedFittingLines } from "../schedule.js";

const pack = normalizePackUnits(
  JSON.parse(readFileSync(new URL("../../samples/planner-pack-v2.json", import.meta.url))),
);
const rateBook = JSON.parse(
  readFileSync(new URL("../../samples/tsp-rates.json", import.meta.url)),
);

// Two rooms sharing part of one edge - the same fixture core.test.js uses.
function twoRoomDoc() {
  return normalizeDoc({
    rooms: [
      {
        id: "a", name: "Bathroom", use: "bathroom",
        rect: { x: 0, y: 0, w: 4, h: 3 },
        wallSku: "TSP_MAS009", floorSku: "TSP_RB016", status: "existing",
      },
      {
        id: "b", name: "Bedroom", use: "bedroom",
        rect: { x: 4, y: 0, w: 4, h: 4 },
        wallSku: "TSP_MAS009", floorSku: "TSP_RB016", status: "existing",
      },
    ],
  });
}

test("a window line is the type and the drawn size; a door line also carries hand and swing", () => {
  const windowA = { kind: "opening", markKind: "window", model: "TYPE_A", mark: "W1", hostWallId: "w1", openingSize: { width: 0.6, height: 0.9 } };
  const windowAOtherWall = { ...windowA, mark: "W9", hostWallId: "w2" };
  const windowATaller = { ...windowA, openingSize: { width: 0.7, height: 0.9 } };
  const windowB = { ...windowA, model: "TYPE_B" };
  assert.equal(scheduleLineKey(windowA), scheduleLineKey(windowAOtherWall));
  assert.notEqual(scheduleLineKey(windowA), scheduleLineKey(windowATaller));
  assert.notEqual(scheduleLineKey(windowA), scheduleLineKey(windowB));

  const door = { kind: "opening", markKind: "door", model: "DOOR", mark: "D1", openingSize: { width: 0.9, height: 2.1 }, hand: 1, swing: 1 };
  assert.equal(scheduleLineKey(door), scheduleLineKey({ ...door, mark: "D2", hostWallId: "w2" }));
  assert.notEqual(scheduleLineKey(door), scheduleLineKey({ ...door, hand: -1 }));
  assert.notEqual(scheduleLineKey(door), scheduleLineKey({ ...door, swing: -1 }));
  assert.notEqual(scheduleLineKey(door), scheduleLineKey({ ...door, openingSize: { width: 1, height: 2.1 } }));
});

test("qtyForUnit reads the measure that matches the unit, never a different one", () => {
  const row = { length: 10, area: 20, volume: 3, count: 4 };
  assert.equal(qtyForUnit(row, "m"), 10);
  assert.equal(qtyForUnit(row, "m2"), 20);
  assert.equal(qtyForUnit(row, "m3"), 3);
  assert.equal(qtyForUnit(row, "ea"), 4);
});

test("findRate matches by SKU id before falling back to a category rate", () => {
  const hit = findRate(rateBook, { rateRef: "TSP_MAS009", category: "Walls" });
  assert.equal(hit.model, "TSP_MAS009");

  const fallback = findRate(rateBook, { rateRef: "NOT_A_REAL_SKU", category: "Doors" });
  assert.equal(fallback.category, "Doors");

  assert.equal(findRate(rateBook, { rateRef: "NOT_A_REAL_SKU", category: "Nothing" }), null);
});

test("bomRows rolls per-element instances up into one line per SKU, unpriced", () => {
  const out = compile(twoRoomDoc(), pack);
  const rows = bomRows(out);

  // Every drawn wall segment shares one SKU, so it is one BOM line, not one
  // per element - that is the entire point of a rollup.
  const wallLines = rows.filter((r) => r.model === "TSP_MAS009");
  assert.equal(wallLines.length, 1);
  assert.equal(wallLines[0].unit, "m3");
  assert.ok(wallLines[0].qty > 0);
  assert.equal(wallLines[0].elements.length, out.instances.filter((r) => r.model === "TSP_MAS009").length);

  // No money anywhere in a BOM row.
  for (const row of rows) {
    assert.equal("rate" in row, false);
    assert.equal("amount" in row, false);
  }
});

test("each element in a rollup carries a selection kind for locating it on the plan", () => {
  const out = compile(twoRoomDoc(), pack);
  const rows = bomRows(out);

  // Room-derived shared walls have no doc entity of their own to select -
  // only a directly drawn segment does (see compile.js's wall.drawn note).
  const wallLine = rows.find((r) => r.model === "TSP_MAS009");
  assert.ok(wallLine.elements.every((e) => e.kind === null));

  const floorLine = rows.find((r) => r.model === "TSP_RB016");
  assert.ok(floorLine.elements.every((e) => e.kind === "room"));
  assert.ok(floorLine.elements.every((e) => e.level));

  // The implied foundation is a recipe row: nobody drew it, nothing to select.
  const foundationLine = rows.find((r) => r.model === "TSP_CON052");
  assert.ok(foundationLine.elements.every((e) => e.kind === null));
});

test("a directly-drawn wall segment is selectable, unlike a room-derived one", () => {
  const doc = twoRoomDoc();
  doc.segments.push({
    id: "drawn1", sku: "TSP_MAS009", x1: 0, y1: -0.4, x2: 4, y2: -0.4, status: "planned",
  });
  const out = compile(doc, pack);
  const drawnRow = out.instances.find((r) => r.elementId === "drawn1");
  assert.equal(drawnRow.kind, "segment");

  const roomDerivedRow = out.instances.find((r) => r.model === "TSP_MAS009" && r.elementId !== "drawn1");
  assert.equal(roomDerivedRow.kind, null);
  assert.equal(roomDerivedRow.pickKind, "derivedWall");
  const form = out.sketchForms.find((f) => f.elementId === roomDerivedRow.elementId);
  assert.equal(form.selectKind, "derivedWall");
});

test("boqRows prices what the rate book states, and leaves the rest as null, never 0", () => {
  const out = compile(twoRoomDoc(), pack);
  const rows = boqRows(out, rateBook);

  const wallLine = rows.find((r) => r.model === "TSP_MAS009");
  assert.equal(wallLine.priced, true);
  assert.equal(wallLine.rate, 4250);
  assert.equal(Math.round(wallLine.amount), Math.round(wallLine.qty * 4250));

  // The implied foundation (TSP_CON052) is also in the rate book.
  const foundationLine = rows.find((r) => r.model === "TSP_CON052");
  assert.ok(foundationLine, "expected an implied foundation line");
  assert.equal(foundationLine.priced, true);
});

test("boqRows never invents a rate for an unpriced SKU", () => {
  const out = compile(twoRoomDoc(), pack);
  const emptyRateBook = { currency: "ZAR", symbol: "R", rates: [] };
  const rows = boqRows(out, emptyRateBook);
  for (const row of rows) {
    assert.equal(row.priced, false);
    assert.equal(row.rate, null);
    assert.equal(row.amount, null);
  }
});

test("boqRows works with no rate book at all", () => {
  const out = compile(twoRoomDoc(), pack);
  const rows = boqRows(out, null);
  assert.ok(rows.length > 0);
  for (const row of rows) assert.equal(row.priced, false);
});

test("scheduleTotal sums only priced lines", () => {
  const out = compile(twoRoomDoc(), pack);
  const rows = boqRows(out, rateBook);
  const expected = rows.reduce((sum, row) => sum + (row.amount || 0), 0);
  assert.equal(scheduleTotal(rows), expected);
  assert.ok(scheduleTotal(rows) > 0);
});

test("a finish on the bill is a face the model can pick, not a plan entity", () => {
  const out = compile(twoRoomDoc(), pack);
  const plaster = out.instances.find((row) => row.finish && row.finishCategory === "plaster");
  assert.ok(plaster);
  assert.equal(plaster.kind, null);
  assert.equal(plaster.pickKind, "finish");
  const face = out.finishFaces.find((f) => f.id === plaster.elementId);
  assert.equal(face.selectKind, "finish");
  assert.ok(face.pts.length >= 3);
  const line = boqRows(out, null).find((row) => row.elements.some((el) => el.id === plaster.elementId));
  assert.equal(line.elements.find((el) => el.id === plaster.elementId).pickKind, "finish");
});

test("a placed stair is a solid with the stair's own id", () => {
  const priced = structuredClone(pack);
  priced.skus.push({
    id: "ST",
    name: "Stair",
    category: "stair",
    unit: "ea",
    geometry: { width: 0.9, going: 0.26, riser: 0.175 },
  });
  const doc = normalizeDoc({ stairs: [{ id: "st1", sku: "ST", x: 1, y: 2, level: "01 GFL" }] });
  const out = compile(doc, priced);
  const form = out.sketchForms.find((f) => f.elementId === "st1");
  assert.equal(form.selectKind, "stair");
  assert.ok(form.profileLoops[0].curves.length >= 4);
  assert.equal(out.instances.find((row) => row.elementId === "st1").kind, "stair");
});

test("a drawn 110 mm wall prices its own rate, and the foundation wall under it prices the foundation rate", () => {
  const template = normalizePackUnits(
    JSON.parse(readFileSync(new URL("../../samples/tsp-pack.json", import.meta.url))),
  );
  const doc = normalizeDoc({
    segments: [{
      id: "w1",
      sku: "TSP_WAL_MASONARY_WALL_110MM",
      level: "01 GFL",
      x1: 0, y1: 0, x2: 3, y2: 0,
    }],
  });
  const rows = boqRows(compile(doc, template), rateBook);

  const wall = rows.find((r) => r.model === "TSP_WAL_MASONARY_WALL_110MM");
  assert.equal(wall.rateRef, "TSP_MAS008");
  assert.equal(wall.rate, 3650);
  assert.equal(wall.description, "Masonry wall 110mm (plaster)");
  assert.ok(Math.abs(wall.qty - 0.99) < 1e-9);

  const foundation = rows.find((r) => r.model === "TSP_FND_MASONARY_WALL_220MM_FOUNDATI");
  assert.equal(foundation.rateRef, "TSP_EW132");
  assert.equal(foundation.rate, 2740);
  assert.equal(foundation.description, "Masonry 220mm foundation (no plaster)");
  assert.ok(Math.abs(foundation.qty - 0.396) < 1e-9);
  assert.equal(foundation.derived, true);

  const plaster = rows.find((r) => r.model === "FINISH:plaster");
  assert.equal(plaster.priced, false);
  assert.ok(Math.abs(plaster.qty - 18) < 1e-9);

  assert.equal(untypedFittingLines(rows).length, 0);
  assert.equal(untypedFittingLines([
    { derived: true, category: "Service fittings" },
    { derived: true, category: "Walls" },
  ]).length, 1);
});
