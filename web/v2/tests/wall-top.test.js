import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  VARIES,
  applyBaseTop,
  summariseBaseTop,
  validateBaseTop,
  WALL_TOP_FIXED_COLOUR,
  fixedHeightMessage,
  fixedHeightWalls,
  wallBaseTop,
  wallTopChoices,
  wallTopColour,
  wallTopLabel,
  wallTopLegend,
  wallsOnLevel,
} from "../wall-top.js";
import { applyFloorRemoval, wallTopLevel, wallTopRise } from "../level-view.js";
import { compile } from "../compile.js";
import { normalizeDoc } from "../model.js";
import { normalizePackUnits } from "../schema.js";
import { defaultSegmentTop } from "../walls.js";

const levels = [
  { id: "F", name: "00 FOUNDATION", elevation: -0.6 },
  { id: "L0", name: "L0", elevation: 0, nameFromUser: true },
  { id: "Step", name: "Step", elevation: -0.05, parentId: "L0", userSupplied: true },
  { id: "L1", name: "L1", elevation: 3, nameFromUser: true },
  { id: "NGL", name: "NGL", elevation: -0.3, kind: "reference" },
  { id: "L2", name: "L2", elevation: 6, nameFromUser: true },
];
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `expected ${b}, got ${a}`);

test("a wall can run up to any level above its base, not only the next one", () => {
  assert.deepEqual(wallTopChoices(levels, "L0").map((l) => l.id), ["L1", "L2"]);
  assert.equal(wallTopLevel(levels, "L0", null).id, "L1");
  assert.equal(wallTopLevel(levels, "L0", "L2").id, "L2");
  near(wallTopRise(levels, "L0", { topLevel: "L2" }), 6);
});

test("the top stays at its level whatever the base offset, and a top offset moves it", () => {
  near(wallTopRise(levels, "L0", { baseOffset: -0.05 }), 3.05);
  near(wallTopRise(levels, "L0", { topOffset: -0.255 }), 2.745);
  assert.equal(wallTopRise(levels, "L2", {}), null, "nothing above the top storey");
  assert.equal(wallTopRise(levels, "L0", { topOffset: -3 }), null, "a top at or under the base is no height");
});

test("a chosen top level that is gone or no longer above runs to the next storey", () => {
  assert.equal(wallTopLevel(levels, "L0", "Gone").id, "L1");
  assert.equal(wallTopLevel(levels, "L1", "L0").id, "L2");
});

test("the fields read one wall, and a fixed top reads the height it builds", () => {
  const tied = wallBaseTop(levels, { top: "level-above", topLevel: "L2", topOffset: -0.255, baseOffset: 0.1 }, "L0");
  assert.equal(tied.topChoice, "L2");
  near(tied.height, 5.645);
  const next = wallBaseTop(levels, { top: "level-above" }, "L0");
  assert.equal(next.topChoice, "next");
  assert.equal(next.topLevel, "L1");
  const fixed = wallBaseTop(levels, { top: null }, "L0", 2.7);
  assert.equal(fixed.topChoice, "fixed");
  near(fixed.height, 2.7);
});

test("setting a level top clears the fixed height, and a fixed top keeps the height it had", () => {
  const seg = { level: "L0", top: null, height: 2.7 };
  const cur = wallBaseTop(levels, seg, "L0", 2.7);
  assert.equal(validateBaseTop(levels, cur, { topChoice: "L2" }).ok, true);
  applyBaseTop(seg, cur, { topChoice: "L2", topOffset: -0.255 });
  assert.deepEqual(seg, { level: "L0", top: "level-above", height: null, topLevel: "L2", topOffset: -0.255 });
  const back = wallBaseTop(levels, seg, "L0");
  applyBaseTop(seg, back, { topChoice: "fixed" });
  assert.equal(seg.top, null);
  near(seg.height, 5.745);
  assert.equal("topLevel" in seg, false);
});

test("each refusal says what is wrong", () => {
  const cur = wallBaseTop(levels, { top: "level-above" }, "L0");
  assert.match(validateBaseTop(levels, cur, { baseLevel: "L2" }).message, /no level above L2/);
  assert.match(validateBaseTop(levels, { ...cur, topChoice: "L1" }, { baseLevel: "L2" }).message, /L1 is not above L2/);
  assert.match(validateBaseTop(levels, cur, { topOffset: -3.5 }).message, /not above its base/);
  assert.match(validateBaseTop(levels, cur, { topChoice: "fixed", height: 0 }).message, /more than 0/);
  assert.match(validateBaseTop(levels, cur, { baseLevel: "NGL" }).message, /no longer exists/);
});

test("several walls show what they share and VARIES where they differ", () => {
  const a = wallBaseTop(levels, { top: "level-above" }, "L0");
  const b = wallBaseTop(levels, { top: "level-above", topOffset: -0.255 }, "L0");
  const f = summariseBaseTop([a, b]);
  assert.equal(f.baseLevel, "L0");
  assert.equal(f.topChoice, "next");
  assert.equal(f.topOffset, VARIES);
  assert.equal(f.height, VARIES);
  assert.equal(f.count, 2);
});

test("one change on several walls sets that field on each and leaves the others as they were", () => {
  const segs = [
    { id: "a", level: "L0", top: "level-above" },
    { id: "b", level: "L0", top: "level-above", topLevel: "L2" },
  ];
  for (const seg of segs) applyBaseTop(seg, wallBaseTop(levels, seg, "L0"), { topOffset: -0.255 });
  assert.deepEqual(segs.map((s) => [s.topLevel ?? "next", s.topOffset]), [["next", -0.255], ["L2", -0.255]]);
  const rows = segs.map((s) => wallBaseTop(levels, s, "L0"));
  assert.equal(summariseBaseTop(rows).topOffset, -0.255);
  assert.equal(summariseBaseTop(rows).topChoice, VARIES);
});

test("select all walls on a level takes only the walls a base and top apply to", () => {
  const segs = [
    { id: "a", level: "L0" },
    { id: "b", level: "L1" },
    { id: "foot", level: "L0", strip: true },
    { id: "c", level: "Step" },
  ];
  const levelOf = (s) => (s.level === "Step" ? "L0" : s.level);
  assert.deepEqual(wallsOnLevel(segs, "L0", { levelOf, eligible: (s) => !s.strip }), ["a", "c"]);
  assert.deepEqual(wallsOnLevel(segs, null), []);
});

test("the hover label says where a wall starts and ends", () => {
  assert.equal(wallTopLabel(levels, { top: "level-above" }, "L0"), "L0 \u2192 L1 \u00b7 3\u202f000");
  assert.equal(wallTopLabel(levels, { top: "level-above", topOffset: -0.255, baseOffset: -0.05 }, "L0"), "L0 \u2212 50 \u2192 L1 \u2212 255 \u00b7 2\u202f795");
  assert.equal(wallTopLabel(levels, { top: null }, "L0", 2.7), "L0 \u00b7 2\u202f700 fixed");
});

test("colour by top: L1 blue, L2 green, fixed orange, and the legend lists only tops in use", () => {
  const blue = wallTopColour(levels, "L1");
  const green = wallTopColour(levels, "L2");
  assert.equal(blue, "#2f6fd0");
  assert.equal(green, "#2e9a4f");
  assert.notEqual(wallTopColour(levels, "L0"), blue, "foundation walls up to L0 are told apart");
  assert.equal(wallTopColour(levels, null), WALL_TOP_FIXED_COLOUR);
  assert.equal(wallTopColour(levels, "Gone"), WALL_TOP_FIXED_COLOUR);
  const rows = [
    wallBaseTop(levels, { top: null }, "L0", 2.7),
    wallBaseTop(levels, { top: "level-above" }, "L0"),
    wallBaseTop(levels, { top: "level-above" }, "L0"),
  ];
  assert.deepEqual(wallTopLegend(levels, rows).map((r) => [r.label, r.colour, r.count]), [
    ["Up to L1", blue, 2],
    ["Fixed height", WALL_TOP_FIXED_COLOUR, 1],
  ]);
  assert.deepEqual(wallTopLegend(levels, []), []);
});

test("Check lists walls on a fixed height only where a level above could carry them", () => {
  const rows = [
    { id: "tied", levelId: "L0", fields: wallBaseTop(levels, { top: "level-above" }, "L0") },
    { id: "fixed", levelId: "L0", fields: wallBaseTop(levels, { top: null }, "L0", 2.7) },
    { id: "parapet", levelId: "L2", fields: wallBaseTop(levels, { top: null }, "L2", 1.1) },
  ];
  assert.deepEqual(fixedHeightWalls(levels, rows).map((r) => r.id), ["fixed"]);
  assert.equal(fixedHeightMessage(0), null);
  assert.match(fixedHeightMessage(1), /^1 wall ends at a fixed height, not a level/);
  assert.match(fixedHeightMessage(3), /^3 walls end at a fixed height, not a level/);
});

test("a new wall runs up to the next level when there is one, else takes its type height", () => {
  const wall = { category: "wall", geometry: { height: 2.7 } };
  assert.equal(defaultSegmentTop(levels, "L0", wall), "level-above");
  assert.equal(defaultSegmentTop(levels, "L2", wall), null);
});

test("removing a level a wall ran up to sends it to the next storey up", () => {
  const doc = { segments: [{ id: "w", level: "L0", top: "level-above", topLevel: "L2" }], levels: [] };
  applyFloorRemoval(doc, { kind: "inserted", levelIds: ["L2"] });
  assert.equal("topLevel" in doc.segments[0], false);
});

test("a saved wall keeps its top level and offset, and compile builds it to that height", () => {
  const pack = normalizePackUnits(JSON.parse(readFileSync(new URL("../../samples/tsp-pack.json", import.meta.url))));
  const doc = normalizeDoc({
    levelDatum: "slab",
    segments: [{ id: "w", sku: "TSP_WAL_MASONARY_WALL_220MM", level: "01 GFL", top: "level-above", topLevel: "03 L2", topOffset: -0.255, x1: 0, y1: 0, x2: 4, y2: 0 }],
  });
  assert.equal(doc.segments[0].topLevel, "03 L2");
  assert.equal(doc.segments[0].topOffset, -0.255);
  const wall = compile(doc, pack).walls.find((w) => w.id === "w");
  near(wall.height, 5.745);
  const plain = normalizeDoc({ segments: [{ id: "x", top: null, topLevel: "03 L2", topOffset: 1 }] });
  assert.equal("topLevel" in plain.segments[0], false, "a fixed top carries no level");
});
