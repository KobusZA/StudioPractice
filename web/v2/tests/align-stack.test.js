import { test } from "node:test";
import assert from "node:assert/strict";

import { layoutAlignPlates, layoutPageStack } from "../align-stack.js";
import { alignStackItems } from "../underlay.js";
import { createSheetSet, cutPage } from "../sheet-set.js";

function plate(over = {}) {
  return {
    key: "a",
    label: "A",
    floor: "Ground",
    marked: true,
    delta: 0,
    worldW: 10,
    worldH: 8,
    markU: 0.3,
    markV: 0.4,
    datum: true,
    ...over,
  };
}

test("marks that share a world point sit on the same vertical line", () => {
  const layout = layoutAlignPlates([
    plate({ key: "upper", floor: "First", markU: 0.2, markV: 0.7, datum: false }),
    plate({ key: "lower", floor: "Ground", markU: 0.8, markV: 0.1, datum: true }),
  ]);
  const marks = layout.rows.filter((row) => row.kind === "plate").map((row) => row.mark[0]);
  assert.equal(marks.length, 2);
  assert.ok(Math.abs(marks[0] - layout.line.x) < 1e-6);
  assert.ok(Math.abs(marks[1] - layout.line.x) < 1e-6);
});

test("a mark off the datum sits off the line by its distance", () => {
  const layout = layoutAlignPlates([
    plate({ key: "datum", floor: "Ground", delta: 0 }),
    plate({ key: "other", floor: "Ground", delta: 2, datum: false, markU: 0.3, markV: 0.4 }),
  ]);
  const [datum, other] = layout.rows.filter((row) => row.kind === "plate");
  assert.ok(Math.abs(datum.mark[0] - layout.line.x) < 1e-6);
  assert.ok(Math.abs((other.mark[0] - datum.mark[0]) - 2 * layout.sc) < 1e-6);
});

test("an unmarked plate is not treated as a mark on the line", () => {
  const layout = layoutAlignPlates([
    plate({ key: "open", floor: "Ground", marked: false, delta: 4 }),
  ]);
  assert.equal(layout.line, null);
  const row = layout.rows.find((r) => r.kind === "plate");
  assert.equal(row.marked, false);
});

test("the stack lists the lowest floor first, with a cut page beside each of its cuts", () => {
  const rows = [
    { index: 0, label: "BOTH", kind: "ground", use: true, levelId: "01 GFL", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
    { index: 1, label: "FIRST", kind: "first", use: true, levelId: "02 L1", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
  ];
  const set = createSheetSet("plans.pdf", rows);
  cutPage(set, 0, { x: 40, y: 40, w: 400, h: 300 });
  cutPage(set, 0, { x: 600, y: 420, w: 250, h: 200 });
  const items = alignStackItems(set, ["01 GFL", "02 L1"]);
  assert.equal(items.length, 4);
  assert.equal(items[0].levelId, "01 GFL");
  assert.deepEqual(items.filter((item) => item.index === 0).map((item) => item.key).sort(), ["0A", "0B", "p0"]);
  assert.ok(items.every((item) => item.key));
});

test("each page has one line, centred on the plate, and duplicate names are numbered", () => {
  const layout = layoutPageStack([
    {
      name: "Ground",
      sheets: [
        { key: "a", label: "GROUND FLOOR PLAN", roleText: "Floor plan", pageNo: "3", pixelWidth: 400, pixelHeight: 300 },
        { key: "b", label: "GROUND FLOOR PLAN", roleText: "Floor plan", pageNo: "7", pixelWidth: 400, pixelHeight: 300 },
        { key: "c", label: "Site", roleText: "Floor plan", pageNo: "2", pixelWidth: 400, pixelHeight: 300 },
      ],
    },
  ]);
  const plates = layout.rows.filter((row) => row.kind === "plate");
  assert.deepEqual(plates.map((row) => row.line), ["3 GROUND FLOOR PLAN-1", "7 GROUND FLOOR PLAN-2", "2 Site"]);
  for (const row of plates) {
    const mid = (row.pts[0][1] + row.pts[3][1]) / 2;
    assert.ok(mid > row.pts[3][1] && mid < row.pts[0][1]);
  }
});

test("the page stack keeps the given order and puts Not used last", () => {
  const layout = layoutPageStack([
    { name: "First", sheets: [{ key: "b", label: "First floor", roleText: "Floor plan", pageNo: "4", pixelWidth: 400, pixelHeight: 300 }] },
    {
      name: "Ground",
      sheets: [
        { key: "a", label: "Site", roleText: "Floor plan", pageNo: "2", pixelWidth: 400, pixelHeight: 300 },
        { key: "c", label: "Ground", roleText: "Floor plan", pageNo: "3", pixelWidth: 400, pixelHeight: 300 },
      ],
    },
    { name: "Not used", unused: true, sheets: [{ key: "d", label: "Cover", roleText: "Not used", pageNo: "1", pixelWidth: 400, pixelHeight: 300 }] },
  ]);
  assert.deepEqual(layout.rows.filter((row) => row.kind === "plate").map((row) => row.key), ["b", "a", "c", "d"]);
  const brackets = layout.rows.filter((row) => row.kind === "bracket");
  assert.deepEqual(brackets.map((row) => row.name), ["First", "Ground", "Not used"]);
  assert.equal(brackets[2].unused, true);
  assert.ok(brackets[0].y0 < brackets[1].y0);
  assert.ok(brackets[1].y1 < brackets[2].y0);
});
