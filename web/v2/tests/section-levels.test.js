import { test } from "node:test";
import assert from "node:assert/strict";

import {
  hitLevelHead,
  levelHeadYs,
  levelScreenY,
  screenYToElevation,
  sectionLevelLines,
  snapInsertElevation,
  suggestLevelName,
} from "../section-levels.js";

const levels = [
  { id: "02 L1", name: "02 L1", elevation: 3 },
  { id: "00 FOUNDATION", name: "00 FOUNDATION", elevation: -0.6 },
  { id: "01 GFL", name: "01 GFL", elevation: 0 },
  { id: "NGL", name: "NGL", elevation: -0.3, kind: "reference" },
  { id: "Step", name: "Step", elevation: -0.17, parentId: "01 GFL", userSupplied: true },
  { id: "Odd", name: "Odd", elevation: null },
];

test("a section draws one line per level, lowest first, with its name and height from L0", () => {
  const lines = sectionLevelLines(levels);
  assert.deepEqual(lines.map((l) => l.id), ["00 FOUNDATION", "NGL", "Step", "01 GFL", "02 L1"]);
  const l1 = lines.find((l) => l.id === "02 L1");
  assert.equal(l1.height, "+3\u202f000");
  assert.equal(l1.kind, "storey");
  assert.equal(lines.find((l) => l.id === "00 FOUNDATION").height, "\u2212600");
  assert.equal(lines.find((l) => l.id === "01 GFL").height, "0");
  assert.equal(lines.find((l) => l.id === "NGL").kind, "reference");
  assert.equal(lines.find((l) => l.id === "Step").kind, "split");
  assert.equal(lines.find((l) => l.id === "Step").name, "Step");
});

test("screen y and height are each other's inverse", () => {
  const frame = { cy: 300, originV: 1.5, scale: 40 };
  assert.equal(levelScreenY(1.5, frame), 300);
  assert.equal(levelScreenY(3, frame), 240);
  assert.ok(Math.abs(screenYToElevation(levelScreenY(2.345, frame), frame) - 2.345) < 1e-9);
});

test("heads that would crowd each other are spread apart, others stay on their lines", () => {
  const lines = sectionLevelLines(levels);
  const frame = { cy: 300, originV: 0, scale: 40 };
  const ys = levelHeadYs(lines, frame, 600);
  const at = (id) => ys[lines.findIndex((l) => l.id === id)];
  assert.equal(at("02 L1"), levelScreenY(3, frame));
  for (let i = 1; i < ys.length; i += 1) assert.ok(Math.abs(ys[i] - ys[i - 1]) >= 30 - 1e-9);
});

test("a click lands on the head under it, and nowhere else", () => {
  const heads = [{ id: "a", x0: 10, x1: 60, y0: 90, y1: 110 }, { id: "b", x0: 10, x1: 60, y0: 120, y1: 140 }];
  assert.equal(hitLevelHead(heads, 30, 100), "a");
  assert.equal(hitLevelHead(heads, 30, 130), "b");
  assert.equal(hitLevelHead(heads, 70, 100), null);
});

test("an inserted level snaps to 50 mm, and an unknown height stays unknown", () => {
  assert.equal(snapInsertElevation(3.0231), 3);
  assert.equal(snapInsertElevation(3.026), 3.05);
  assert.equal(snapInsertElevation(-0.638), -0.65);
  assert.equal(snapInsertElevation(NaN), null);
});

test("a suggested name counts the storeys under it and is never one the job uses", () => {
  assert.equal(suggestLevelName(levels, 6), "L2");
  assert.equal(suggestLevelName([...levels, { id: "L2", name: "L2", elevation: 9 }], 6), "Level 1");
  assert.equal(suggestLevelName(levels, -1), "Level 1");
});
