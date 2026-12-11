import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  calibrate,
  hasStashedUnderlay,
  pageLineworkStatus,
  restoreStashedUnderlay,
  setUnderlayPinned,
  stashUnderlay,
  rotateUnderlayBy,
  scaleUnderlayFromCorner,
  setUnderlayOpacity,
  setUnderlayRotation,
  snapUnderlayWorld,
  toggleUnderlayHidden,
  underlayCorners,
  underlayFrameBounds,
  underlayPixelFromWorld,
  underlayWorldFromPixel,
} from "../underlay.js";
import { RIBBON, ribbonItems } from "../ribbon.js";

function docWithUnderlay(overrides = {}) {
  return {
    underlay: {
      name: "plan.pdf",
      pixelWidth: 2000,
      pixelHeight: 1400,
      x: 0,
      y: 0,
      metresPerPixel: 0.01,
      opacity: 0.55,
      rotation: 0,
      calibrated: false,
      ...overrides,
    },
  };
}

test("two points a known distance apart set the scale", () => {
  const doc = docWithUnderlay();
  // 5 world metres apart at 0.01 m/px is 500 px; calling it 10 m doubles the scale.
  const result = calibrate(doc, { x: 0, y: 0 }, { x: 5, y: 0 }, 10);
  assert.equal(result.ok, true);
  assert.equal(doc.underlay.metresPerPixel, 0.02);
  assert.equal(doc.underlay.calibrated, true);
});

// Rescaling around the origin would throw the drawing across the screen, so the
// first clicked point is the fixed point of the transform.
test("the first calibration point stays over the same pixel", () => {
  const doc = docWithUnderlay({ x: -3, y: 2 });
  const anchor = { x: 4, y: 7 };
  const pixelUnder = (p) => [
    (p.x - doc.underlay.x) / doc.underlay.metresPerPixel,
    (p.y - doc.underlay.y) / doc.underlay.metresPerPixel,
  ];

  const before = pixelUnder(anchor);
  calibrate(doc, anchor, { x: 9, y: 7 }, 10);
  const after = pixelUnder(anchor);

  assert.ok(Math.abs(after[0] - before[0]) < 1e-9, "x pixel moved");
  assert.ok(Math.abs(after[1] - before[1]) < 1e-9, "y pixel moved");
});

test("calibrating twice converges rather than compounding", () => {
  const doc = docWithUnderlay();
  calibrate(doc, { x: 0, y: 0 }, { x: 5, y: 0 }, 10);
  calibrate(doc, { x: 0, y: 0 }, { x: 10, y: 0 }, 10);
  assert.equal(doc.underlay.metresPerPixel, 0.02);
});

test("a degenerate or missing measurement is refused", () => {
  const doc = docWithUnderlay();
  assert.equal(calibrate(doc, { x: 0, y: 0 }, { x: 0.001, y: 0 }, 10).ok, false);
  assert.equal(calibrate(doc, { x: 0, y: 0 }, { x: 5, y: 0 }, 0).ok, false);
  assert.equal(calibrate(doc, { x: 0, y: 0 }, { x: 5, y: 0 }, NaN).ok, false);
  assert.equal(doc.underlay.calibrated, false);
});

test("calibrating without an underlay is refused", () => {
  assert.equal(calibrate({}, { x: 0, y: 0 }, { x: 1, y: 0 }, 5).ok, false);
});

// --- opacity ---------------------------------------------------------------

test("opacity is clamped to [0, 1] and no-ops without an underlay", () => {
  const doc = docWithUnderlay();
  setUnderlayOpacity(doc, 1.4);
  assert.equal(doc.underlay.opacity, 1);
  setUnderlayOpacity(doc, -0.2);
  assert.equal(doc.underlay.opacity, 0);
  setUnderlayOpacity(doc, 0.3);
  assert.equal(doc.underlay.opacity, 0.3);
  assert.doesNotThrow(() => setUnderlayOpacity({}, 0.5));
});

// --- rotation ---------------------------------------------------------------

test("rotation normalises into [0, 360)", () => {
  const doc = docWithUnderlay();
  setUnderlayRotation(doc, -30);
  assert.equal(doc.underlay.rotation, 330);
  setUnderlayRotation(doc, 400);
  assert.equal(doc.underlay.rotation, 40);
  setUnderlayRotation(doc, NaN);
  assert.equal(doc.underlay.rotation, 0);
});

test("rotateUnderlayBy nudges from the current angle rather than replacing it", () => {
  const doc = docWithUnderlay({ rotation: 45 });
  rotateUnderlayBy(doc, 90);
  assert.equal(doc.underlay.rotation, 135);
  rotateUnderlayBy(doc, -180);
  assert.equal(doc.underlay.rotation, 315);
});

// --- corners and centre-anchored scaling ------------------------------

test("underlayFrameBounds is the plan sheets of the open floor", () => {
  const doc = {
    sheetSet: {
      pages: [
        {
          index: 0,
          role: "plan",
          levelId: "g",
          placement: { x: 10, y: 20, pixelWidth: 100, pixelHeight: 50, metresPerPixel: 0.1, rotation: 0 },
        },
        { index: 1, role: "unused", levelId: null, placement: null },
        {
          index: 2,
          role: "plan",
          levelId: "f",
          placement: { x: 500, y: 500, pixelWidth: 100, pixelHeight: 50, metresPerPixel: 1, rotation: 0 },
        },
      ],
    },
  };
  const b = underlayFrameBounds(doc, "g");
  assert.deepEqual(b, { minX: 10, minY: 20, maxX: 20, maxY: 25 });
  assert.equal(underlayFrameBounds(doc, "other"), null);
});

test("underlayFrameBounds uses a lone image underlay", () => {
  const b = underlayFrameBounds(docWithUnderlay(), "g");
  assert.ok(b.maxX > b.minX && b.maxY > b.minY);
});

test("underlayCorners returns an axis-aligned box when rotation is zero", () => {
  const doc = docWithUnderlay({ x: 0, y: 0, pixelWidth: 200, pixelHeight: 100, metresPerPixel: 0.1 });
  const [tl, tr, br, bl] = underlayCorners(doc);
  assert.deepEqual([tl.x, tl.y], [0, 0]);
  assert.deepEqual([tr.x, tr.y], [20, 0]);
  assert.deepEqual([br.x, br.y], [20, 10]);
  assert.deepEqual([bl.x, bl.y], [0, 10]);
});

test("underlayCorners rotates the box about its own centre", () => {
  // A square rotated 90 degrees maps to the same footprint, corners relabelled.
  const doc = docWithUnderlay({ x: 0, y: 0, pixelWidth: 100, pixelHeight: 100, metresPerPixel: 0.1, rotation: 90 });
  const [tl, , br] = underlayCorners(doc);
  assert.ok(Math.abs(tl.x - 10) < 1e-9 && Math.abs(tl.y - 0) < 1e-9);
  assert.ok(Math.abs(br.x - 0) < 1e-9 && Math.abs(br.y - 10) < 1e-9);
});

// Setting up a corner-drag exactly as ui.js does at pointerdown: the anchor is
// the opposite corner, diagUnit points from that anchor towards the corner
// being dragged, and grabOffset is zero when the click landed exactly on the
// handle (the case these tests exercise; ui.js computes a non-zero value when
// it did not).
function cornerDrag(doc, draggedIndex) {
  const corners = underlayCorners(doc);
  const anchorWorld = corners[(draggedIndex + 2) % 4];
  const corner = corners[draggedIndex];
  const dx = corner.x - anchorWorld.x;
  const dy = corner.y - anchorWorld.y;
  const len = Math.hypot(dx, dy) || 1;
  return { anchorWorld, diagUnit: { x: dx / len, y: dy / len } };
}

test("scaleUnderlayFromCorner keeps the OPPOSITE corner fixed while resizing", () => {
  const doc = docWithUnderlay({ x: 0, y: 0, pixelWidth: 200, pixelHeight: 100, metresPerPixel: 0.1 });
  // Corners at (0,0) (20,0) (20,10) (0,10); drag the bottom-right (index 2),
  // anchored on the top-left (index 0), which must not move.
  const { anchorWorld, diagUnit } = cornerDrag(doc, 2);
  assert.deepEqual([anchorWorld.x, anchorWorld.y], [0, 0]);

  // Doubling the footprint: drag the corner out to (40, 20).
  scaleUnderlayFromCorner(doc, 2, anchorWorld, diagUnit, 0, { x: 40, y: 20 });

  assert.ok(Math.abs(doc.underlay.metresPerPixel - 0.2) < 1e-9);
  const corners = underlayCorners(doc);
  assert.ok(Math.abs(corners[0].x - 0) < 1e-9 && Math.abs(corners[0].y - 0) < 1e-9, "anchor corner moved");
  assert.ok(Math.abs(corners[2].x - 40) < 1e-9 && Math.abs(corners[2].y - 20) < 1e-9, "dragged corner did not track the pointer");
});

test("scaleUnderlayFromCorner tracks the pointer 1:1 along the diagonal", () => {
  const doc = docWithUnderlay({ x: 0, y: 0, pixelWidth: 200, pixelHeight: 100, metresPerPixel: 0.1 });
  const { anchorWorld, diagUnit } = cornerDrag(doc, 2);

  // Move the pointer 1 world unit further out along the diagonal than the
  // original corner sat: the new corner position must also be exactly 1 unit
  // further out, not some multiple of it (that would be the centre-anchor bug).
  const original = { x: anchorWorld.x + diagUnit.x * Math.hypot(20, 10), y: anchorWorld.y + diagUnit.y * Math.hypot(20, 10) };
  const nudged = { x: original.x + diagUnit.x, y: original.y + diagUnit.y };
  scaleUnderlayFromCorner(doc, 2, anchorWorld, diagUnit, 0, nudged);

  const corners = underlayCorners(doc);
  const movedBy = Math.hypot(corners[2].x - original.x, corners[2].y - original.y);
  assert.ok(Math.abs(movedBy - 1) < 1e-6, `dragged corner moved ${movedBy}, expected 1`);
});

test("grabOffset corrects for the click not landing exactly on the handle", () => {
  const doc = docWithUnderlay({ x: 0, y: 0, pixelWidth: 200, pixelHeight: 100, metresPerPixel: 0.1 });
  const { anchorWorld, diagUnit } = cornerDrag(doc, 2);

  // Click 0.5 units short of the real corner, then release without moving the
  // pointer: with the correct grabOffset, nothing should change.
  const clickPoint = { x: 20 - diagUnit.x * 0.5, y: 10 - diagUnit.y * 0.5 };
  const clickProjected = (clickPoint.x - anchorWorld.x) * diagUnit.x + (clickPoint.y - anchorWorld.y) * diagUnit.y;
  const cornerProjected = Math.hypot(20, 10);
  const grabOffset = cornerProjected - clickProjected;

  scaleUnderlayFromCorner(doc, 2, anchorWorld, diagUnit, grabOffset, clickPoint);
  assert.ok(Math.abs(doc.underlay.metresPerPixel - 0.1) < 1e-9);
});

test("world and pixel mappings round-trip, including rotation", () => {
  const doc = docWithUnderlay({ x: -3, y: 2, metresPerPixel: 0.02, rotation: 35 });
  const world = { x: 4.5, y: -1.25 };
  const pixel = underlayPixelFromWorld(doc.underlay, world.x, world.y);
  const back = underlayWorldFromPixel(doc.underlay, pixel.x, pixel.y);
  assert.ok(Math.abs(back.x - world.x) < 1e-9);
  assert.ok(Math.abs(back.y - world.y) < 1e-9);
});

test("resizing keeps a calibration pick on the same pixel and stretches its world length", () => {
  const doc = docWithUnderlay({ x: 0, y: 0, pixelWidth: 200, pixelHeight: 100, metresPerPixel: 0.1 });
  const a = { x: 2, y: 2 };
  const b = { x: 12, y: 2 };
  const aPx = underlayPixelFromWorld(doc.underlay, a.x, a.y);
  const bPx = underlayPixelFromWorld(doc.underlay, b.x, b.y);
  const before = Math.hypot(b.x - a.x, b.y - a.y);

  const { anchorWorld, diagUnit } = cornerDrag(doc, 2);
  scaleUnderlayFromCorner(doc, 2, anchorWorld, diagUnit, 0, { x: 40, y: 20 });

  const a2 = underlayWorldFromPixel(doc.underlay, aPx.x, aPx.y);
  const b2 = underlayWorldFromPixel(doc.underlay, bPx.x, bPx.y);
  const after = Math.hypot(b2.x - a2.x, b2.y - a2.y);
  const aPxAfter = underlayPixelFromWorld(doc.underlay, a2.x, a2.y);

  assert.ok(Math.abs(aPxAfter.x - aPx.x) < 1e-9);
  assert.ok(Math.abs(aPxAfter.y - aPx.y) < 1e-9);
  assert.ok(Math.abs(after - before * 2) < 1e-6, `world length ${after}, expected ${before * 2}`);
});

test("scaleUnderlayFromCorner never produces a negative or zero scale", () => {
  const doc = docWithUnderlay({ x: 0, y: 0, pixelWidth: 200, pixelHeight: 100, metresPerPixel: 0.1 });
  const { anchorWorld, diagUnit } = cornerDrag(doc, 2);
  // Drag the corner back past the anchor.
  scaleUnderlayFromCorner(doc, 2, anchorWorld, diagUnit, 0, { x: -50, y: -25 });
  assert.ok(doc.underlay.metresPerPixel > 0);
});

// --- hide / show -------------------------------------------------------

test("toggleUnderlayHidden flips visibility without touching the placement", () => {
  const doc = docWithUnderlay();
  toggleUnderlayHidden(doc);
  assert.equal(doc.underlay.hidden, true);
  assert.equal(doc.underlay.metresPerPixel, 0.01);
  toggleUnderlayHidden(doc);
  assert.equal(doc.underlay.hidden, false);
  assert.doesNotThrow(() => toggleUnderlayHidden({}));
});

test("hide, scale and adjust are ribbon commands, not canvas-only tools", () => {
  const items = ribbonItems();
  assert.equal(items.get("underlay-toggle")?.command, "underlay-toggle");
  assert.equal(items.get("calibrate")?.command, "calibrate");
  assert.equal(items.get("underlay-adjust")?.command, "underlay-adjust");
});

// --- ribbon ---------------------------------------------------------------

test("the ribbon reproduces the customer's four toolbars plus Check", () => {
  assert.deepEqual(RIBBON.map((t) => t.id), ["build", "document", "modify", "output", "check"]);
});

test("every function is exactly one of categories, command or todo", () => {
  for (const [id, item] of ribbonItems()) {
    // A bare `tool` (Roof cut, the trims) arms a drawing tool with no catalog behind it.
    const kinds = ["categories", "command", "todo"].filter((k) => item[k]);
    if (!kinds.length && item.tool) kinds.push("tool");
    assert.equal(kinds.length, 1, `${id} declares ${kinds.length} kinds: ${kinds}`);
  }
});

test("every unbuilt function explains itself rather than going quiet", () => {
  for (const [id, item] of ribbonItems()) {
    if (!item.todo) continue;
    assert.ok(item.todo.length > 20, `${id} needs a real reason, got "${item.todo}"`);
  }
});

// A function pointing at a category the pack does not contain would open an
// empty palette, which reads as a bug rather than as missing content.
test("every catalog-backed function maps to a category the pack defines", () => {
  const pack = JSON.parse(readFileSync(new URL("../../samples/tsp-pack.json", import.meta.url)));
  const known = new Set(pack.skus.map((s) => s.category));
  const unbacked = [];
  for (const [id, item] of ribbonItems()) {
    if (!item.categories) continue;
    if (!item.categories.some((c) => known.has(c))) unbacked.push(id);
  }
  // Beams are genuinely absent from the template. Furniture is supplied at
  // load by mergeJoinerySkus (BIC, kitchen, beds), so the on-disk pack still
  // lists none. Boundary walls are injected into the pack.
  assert.deepEqual(unbacked.sort(), ["beams", "furniture"]);
});

import {
  alignSheets,
  alignmentGroup,
  clearAlignmentMark,
  alignmentGroupOf,
  keepAnchorAt,
  markAlignmentPoint,
  moveUnderlayTo,
  rotateAlignmentGroupAbout,
  rotateAlignmentGroup,
  setAlignmentGroupPinned,
  translateAlignmentGroup,
} from "../underlay.js";
import { drawSheetImage, punchHoles } from "../underlay.js";
import { createSheetSet, cutHoles, cutPage, removeRegion } from "../sheet-set.js";

function twoFloorDoc() {
  const rows = [
    { index: 0, label: "GROUND", kind: "ground", use: true, levelId: "01 GFL", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
    { index: 1, label: "FIRST", kind: "first", use: true, levelId: "02 L1", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
  ];
  const sheetSet = createSheetSet("plans.pdf", rows);
  // Same house, drawn at different places on each page.
  sheetSet.pages[1].placement.x = 7;
  sheetSet.pages[1].placement.y = -3;
  return { sheetSet, underlay: null };
}

test("two drawings of the same floor: the later sheet moves onto the earlier one", () => {
  const rows = [
    { index: 0, label: "WALLS", kind: "ground", use: true, levelId: "01 GFL", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
    { index: 1, label: "SERVICES", kind: "ground", use: true, levelId: "01 GFL", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
  ];
  const doc = { sheetSet: createSheetSet("ground.pdf", rows), underlay: null };
  const [walls, services] = doc.sheetSet.pages;
  services.placement.x = 4;
  services.placement.y = 2;
  const order = ["01 GFL"];

  doc.underlay = walls.placement;
  const w = underlayWorldFromPixel(walls.placement, 200, 150);
  markAlignmentPoint(doc, w.x, w.y, order);
  doc.underlay = services.placement;
  const s = underlayWorldFromPixel(services.placement, 480, 320);
  const before = { x: walls.placement.x, y: walls.placement.y };
  const result = markAlignmentPoint(doc, s.x, s.y, order);

  assert.deepEqual(result.moved, [1]);
  assert.equal(result.datum.label, "WALLS");
  assert.equal(walls.placement.x, before.x);
  const landed = underlayWorldFromPixel(services.placement, 480, 320);
  assert.ok(Math.abs(landed.x - w.x) < 1e-9 && Math.abs(landed.y - w.y) < 1e-9);
});

test("marking the same feature on two floors moves the upper sheet onto the lower, not the reverse", () => {
  const doc = twoFloorDoc();
  const [ground, first] = doc.sheetSet.pages;
  const order = ["01 GFL", "02 L1"];

  doc.underlay = ground.placement;
  const g = underlayWorldFromPixel(ground.placement, 300, 200);
  markAlignmentPoint(doc, g.x, g.y, order);

  // The corner sits at pixel (600, 450) on the first-floor page.
  doc.underlay = first.placement;
  const f = underlayWorldFromPixel(first.placement, 600, 450);
  const before = { x: ground.placement.x, y: ground.placement.y };
  const result = markAlignmentPoint(doc, f.x, f.y, order);

  assert.deepEqual(result.moved, [1]);
  assert.equal(result.datum.index, 0);
  assert.equal(ground.placement.x, before.x);
  const after = underlayWorldFromPixel(first.placement, 600, 450);
  assert.ok(Math.abs(after.x - g.x) < 1e-9 && Math.abs(after.y - g.y) < 1e-9);
});

function wallLen(seg) {
  return Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
}

test("walls traced on each floor share the marked corner and keep their length", () => {
  const doc = twoFloorDoc();
  const [ground, first] = doc.sheetSet.pages;
  const order = ["01 GFL", "02 L1"];

  const g = underlayWorldFromPixel(ground.placement, 300, 200);
  const gEnd = underlayWorldFromPixel(ground.placement, 700, 200);
  const f = underlayWorldFromPixel(first.placement, 600, 450);
  const fEnd = underlayWorldFromPixel(first.placement, 1000, 450);
  doc.segments = [
    { id: "gw", level: "01 GFL", x1: g.x, y1: g.y, x2: gEnd.x, y2: gEnd.y },
    { id: "fw", level: "02 L1", x1: f.x, y1: f.y, x2: fEnd.x, y2: fEnd.y },
  ];
  const before = wallLen(doc.segments[1]);
  const groundBefore = { ...doc.segments[0] };

  doc.underlay = ground.placement;
  markAlignmentPoint(doc, g.x, g.y, order);
  doc.underlay = first.placement;
  const marked = underlayWorldFromPixel(first.placement, 600, 450);
  markAlignmentPoint(doc, marked.x, marked.y, order);

  const corner = underlayWorldFromPixel(ground.placement, 300, 200);
  const upper = doc.segments.find((s) => s.id === "fw");
  const lower = doc.segments.find((s) => s.id === "gw");
  assert.ok(Math.abs(upper.x1 - corner.x) < 1e-9 && Math.abs(upper.y1 - corner.y) < 1e-9);
  assert.ok(Math.abs(wallLen(upper) - before) < 1e-9);
  assert.ok(Math.abs((upper.x2 - upper.x1) - (fEnd.x - f.x)) < 1e-9);
  assert.ok(Math.abs((upper.y2 - upper.y1) - (fEnd.y - f.y)) < 1e-9);
  assert.equal(lower.x1, groundBefore.x1);
  assert.equal(lower.y1, groundBefore.y1);
  assert.equal(lower.x2, groundBefore.x2);
  assert.equal(lower.y2, groundBefore.y2);
});

test("re-marking the lower floor drags the upper walls with the upper sheet", () => {
  const doc = twoFloorDoc();
  const [ground, first] = doc.sheetSet.pages;
  const order = ["01 GFL", "02 L1"];
  const f = underlayWorldFromPixel(first.placement, 100, 100);
  doc.segments = [{ id: "fw", level: "02 L1", x1: f.x, y1: f.y, x2: f.x + 4, y2: f.y }];
  doc.underlay = first.placement;
  markAlignmentPoint(doc, f.x, f.y, order);
  doc.underlay = ground.placement;
  const g = underlayWorldFromPixel(ground.placement, 500, 500);
  markAlignmentPoint(doc, g.x, g.y, order);
  const landed = underlayWorldFromPixel(first.placement, 100, 100);
  const wall = doc.segments[0];
  assert.ok(Math.abs(wall.x1 - landed.x) < 1e-9 && Math.abs(wall.y1 - landed.y) < 1e-9);
  assert.ok(Math.abs(wallLen(wall) - 4) < 1e-9);
});

test("a second sheet of the same floor moves without taking the walls with it", () => {
  const rows = [
    { index: 0, label: "WALLS", kind: "ground", use: true, levelId: "01 GFL", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
    { index: 1, label: "SERVICES", kind: "ground", use: true, levelId: "01 GFL", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
  ];
  const doc = { sheetSet: createSheetSet("ground.pdf", rows), underlay: null, segments: [] };
  const [walls, services] = doc.sheetSet.pages;
  services.placement.x = 4;
  services.placement.y = 2;
  const w = underlayWorldFromPixel(walls.placement, 200, 150);
  doc.segments.push({ id: "gw", level: "01 GFL", x1: w.x, y1: w.y, x2: w.x + 3, y2: w.y });
  const before = { ...doc.segments[0] };
  doc.underlay = walls.placement;
  markAlignmentPoint(doc, w.x, w.y, ["01 GFL"]);
  doc.underlay = services.placement;
  const s = underlayWorldFromPixel(services.placement, 480, 320);
  markAlignmentPoint(doc, s.x, s.y, ["01 GFL"]);
  const wall = doc.segments[0];
  assert.equal(wall.x1, before.x1);
  assert.equal(wall.y1, before.y1);
  assert.equal(wall.x2, before.x2);
  assert.equal(wall.y2, before.y2);
  const landed = underlayWorldFromPixel(services.placement, 480, 320);
  assert.ok(Math.abs(landed.x - w.x) < 1e-9 && Math.abs(landed.y - w.y) < 1e-9);
});

test("two plan pages on a moved floor: the earlier page carries the walls", () => {
  const rows = [
    { index: 0, label: "GROUND", kind: "ground", use: true, levelId: "01 GFL", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
    { index: 1, label: "FIRST", kind: "first", use: true, levelId: "02 L1", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
    { index: 2, label: "FIRST SERVICES", kind: "first", use: true, levelId: "02 L1", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
  ];
  const doc = { sheetSet: createSheetSet("plans.pdf", rows), underlay: null, segments: [] };
  const [ground, first, services] = doc.sheetSet.pages;
  first.placement.x = 3;
  services.placement.x = 9;
  const order = ["01 GFL", "02 L1"];
  const g = underlayWorldFromPixel(ground.placement, 100, 100);
  const f = underlayWorldFromPixel(first.placement, 400, 200);
  doc.segments.push({ id: "fw", level: "02 L1", x1: f.x, y1: f.y, x2: f.x + 2, y2: f.y });
  doc.underlay = ground.placement;
  markAlignmentPoint(doc, g.x, g.y, order);
  doc.underlay = first.placement;
  markAlignmentPoint(doc, underlayWorldFromPixel(first.placement, 400, 200).x, underlayWorldFromPixel(first.placement, 400, 200).y, order);
  const afterFirst = { x: doc.segments[0].x1, y: doc.segments[0].y1 };
  doc.underlay = services.placement;
  const servicesWorld = underlayWorldFromPixel(services.placement, 700, 300);
  const result = markAlignmentPoint(doc, servicesWorld.x, servicesWorld.y, order);
  assert.deepEqual(result.followed, []);
  assert.equal(doc.segments[0].x1, afterFirst.x);
  assert.equal(doc.segments[0].y1, afterFirst.y);
  const corner = underlayWorldFromPixel(ground.placement, 100, 100);
  const servicesLanded = underlayWorldFromPixel(services.placement, 700, 300);
  assert.ok(Math.abs(servicesLanded.x - corner.x) < 1e-9 && Math.abs(servicesLanded.y - corner.y) < 1e-9);
  assert.ok(Math.abs(servicesLanded.x - servicesWorld.x) > 1);
});

test("two levels scaled to the same known length land on the same model size", () => {
  const doc = twoFloorDoc();
  const [ground, first] = doc.sheetSet.pages;
  doc.underlay = ground.placement;
  const g0 = underlayWorldFromPixel(ground.placement, 100, 100);
  const g1 = underlayWorldFromPixel(ground.placement, 600, 100);
  assert.equal(calibrate(doc, g0, g1, 10).ok, true);
  doc.underlay = first.placement;
  const f0 = underlayWorldFromPixel(first.placement, 100, 100);
  const f1 = underlayWorldFromPixel(first.placement, 600, 100);
  assert.equal(calibrate(doc, f0, f1, 10).ok, true);
  const glen = Math.hypot(
    underlayWorldFromPixel(ground.placement, 600, 100).x - underlayWorldFromPixel(ground.placement, 100, 100).x,
    underlayWorldFromPixel(ground.placement, 600, 100).y - underlayWorldFromPixel(ground.placement, 100, 100).y,
  );
  const flen = Math.hypot(
    underlayWorldFromPixel(first.placement, 600, 100).x - underlayWorldFromPixel(first.placement, 100, 100).x,
    underlayWorldFromPixel(first.placement, 600, 100).y - underlayWorldFromPixel(first.placement, 100, 100).y,
  );
  assert.ok(Math.abs(glen - 10) < 1e-6);
  assert.ok(Math.abs(flen - 10) < 1e-6);
  assert.ok(Math.abs(ground.placement.metresPerPixel - first.placement.metresPerPixel) < 1e-9);
});

function alignedTwoFloors() {
  const doc = twoFloorDoc();
  const [ground, first] = doc.sheetSet.pages;
  const order = ["01 GFL", "02 L1"];
  doc.underlay = ground.placement;
  const g = underlayWorldFromPixel(ground.placement, 300, 200);
  markAlignmentPoint(doc, g.x, g.y, order);
  doc.underlay = first.placement;
  const f = underlayWorldFromPixel(first.placement, 600, 450);
  markAlignmentPoint(doc, f.x, f.y, order);
  return { doc, ground, first, order, mark: g };
}

test("one mark is not a group", () => {
  const doc = twoFloorDoc();
  const order = ["01 GFL", "02 L1"];
  doc.underlay = doc.sheetSet.pages[0].placement;
  const g = underlayWorldFromPixel(doc.underlay, 300, 200);
  markAlignmentPoint(doc, g.x, g.y, order);
  assert.equal(alignmentGroup(doc, order), null);
  assert.equal(translateAlignmentGroup(doc, 1, 2, order).moved, false);
});

test("aligned sheets move together and the walls stay put", () => {
  const { doc, ground, first, order, mark } = alignedTwoFloors();
  doc.segments = [{ id: "gw", level: "01 GFL", x1: mark.x, y1: mark.y, x2: mark.x + 4, y2: mark.y }];
  const before = { ...doc.segments[0] };
  const group = alignmentGroup(doc, order);
  assert.equal(group.members.length, 2);
  assert.equal(group.members[0].placement, ground.placement);
  assert.equal(alignmentGroupOf(doc, first.placement, order)?.members.length, 2);

  const moved = translateAlignmentGroup(doc, 2.5, -1.25, order);
  assert.equal(moved.count, 2);
  const groundMark = underlayWorldFromPixel(ground.placement, 300, 200);
  const firstMark = underlayWorldFromPixel(first.placement, 600, 450);
  assert.ok(Math.abs(groundMark.x - (mark.x + 2.5)) < 1e-9);
  assert.ok(Math.abs(groundMark.y - (mark.y - 1.25)) < 1e-9);
  assert.ok(Math.abs(firstMark.x - groundMark.x) < 1e-9 && Math.abs(firstMark.y - groundMark.y) < 1e-9);
  assert.equal(doc.segments[0].x1, before.x1);
  assert.equal(doc.segments[0].y1, before.y1);
  assert.equal(doc.segments[0].x2, before.x2);
});

test("a marked sheet stays in the group until its mark is cleared", () => {
  const { doc, ground, first, order } = alignedTwoFloors();
  const nudged = first.placement.x + 0.01;
  first.placement.x = nudged;
  const group = alignmentGroup(doc, order);
  assert.equal(group.members.length, 2);
  assert.equal(translateAlignmentGroup(doc, 1, 0, order).count, 2);
  assert.equal(ground.placement.x, 1);
  assert.equal(first.placement.x, nudged + 1);
  first.anchor = null;
  assert.equal(alignmentGroup(doc, order), null);
  const x = ground.placement.x;
  assert.equal(translateAlignmentGroup(doc, 1, 0, order).moved, false);
  assert.equal(ground.placement.x, x);
});

test("releasing one mark leaves the other sheet marked", () => {
  const { doc, ground, first, order } = alignedTwoFloors();
  assert.equal(clearAlignmentMark(doc.sheetSet, "p1"), "FIRST");
  assert.equal(first.anchor, null);
  assert.ok(ground.anchor);
  assert.equal(alignmentGroup(doc, order), null);
  assert.equal(clearAlignmentMark(doc.sheetSet, "p1"), null);
});

test("dragging the sheet on screen moves every marked sheet", () => {
  const { doc, ground, first, order } = alignedTwoFloors();
  const copy = { ...first.placement };
  doc.underlay = copy;
  assert.equal(alignmentGroupOf(doc, copy, order).members.length, 2);
  const groundMark = underlayWorldFromPixel(ground.placement, ground.anchor.x, ground.anchor.y);
  moveUnderlayTo(doc, copy.x + 2, copy.y - 0.5);
  assert.equal(copy.x, first.placement.x);
  assert.equal(copy.y, first.placement.y);
  const next = underlayWorldFromPixel(ground.placement, ground.anchor.x, ground.anchor.y);
  assert.ok(Math.abs(next.x - (groundMark.x + 2)) < 1e-9);
  assert.ok(Math.abs(next.y - (groundMark.y - 0.5)) < 1e-9);
});

test("rotating the group turns every sheet about the shared mark", () => {
  const doc = twoFloorDoc();
  const [ground, first] = doc.sheetSet.pages;
  const order = ["01 GFL", "02 L1"];
  // The upper sheet is already turned. Alignment only slides it, so the group
  // starts with two different rotations and the rotate has to keep both marks put.
  first.placement.rotation = 15;
  doc.underlay = ground.placement;
  const g = underlayWorldFromPixel(ground.placement, 300, 200);
  markAlignmentPoint(doc, g.x, g.y, order);
  doc.underlay = first.placement;
  const f = underlayWorldFromPixel(first.placement, 600, 450);
  markAlignmentPoint(doc, f.x, f.y, order);
  const before = underlayWorldFromPixel(first.placement, 600, 450);
  const off = underlayWorldFromPixel(first.placement, 700, 450);
  assert.equal(rotateAlignmentGroup(doc, 90, order).count, 2);
  const groundMark = underlayWorldFromPixel(ground.placement, 300, 200);
  const firstMark = underlayWorldFromPixel(first.placement, 600, 450);
  assert.ok(Math.abs(groundMark.x - before.x) < 1e-6 && Math.abs(groundMark.y - before.y) < 1e-6);
  assert.ok(Math.abs(firstMark.x - groundMark.x) < 1e-6 && Math.abs(firstMark.y - groundMark.y) < 1e-6);
  assert.equal(ground.placement.rotation, 90);
  assert.equal(first.placement.rotation, 105);
  const turned = underlayWorldFromPixel(first.placement, 700, 450);
  // +90° uses the same formula as the sheet itself: (dx, dy) -> (-dy, dx).
  const dx = off.x - before.x;
  const dy = off.y - before.y;
  assert.ok(Math.abs(turned.x - (before.x - dy)) < 1e-6);
  assert.ok(Math.abs(turned.y - (before.y + dx)) < 1e-6);
});

test("turning one grouped sheet about its own centre keeps the marks together", () => {
  const { doc, ground, first, order } = alignedTwoFloors();
  const centre = {
    x: first.placement.x + (first.placement.pixelWidth * first.placement.metresPerPixel) / 2,
    y: first.placement.y + (first.placement.pixelHeight * first.placement.metresPerPixel) / 2,
  };
  assert.equal(rotateAlignmentGroupAbout(doc, first.placement, 90, order).count, 2);
  const next = {
    x: first.placement.x + (first.placement.pixelWidth * first.placement.metresPerPixel) / 2,
    y: first.placement.y + (first.placement.pixelHeight * first.placement.metresPerPixel) / 2,
  };
  assert.ok(Math.abs(next.x - centre.x) < 1e-6 && Math.abs(next.y - centre.y) < 1e-6);
  assert.equal(first.placement.rotation, 90);
  assert.equal(ground.placement.rotation, 90);
  const groundMark = underlayWorldFromPixel(ground.placement, 300, 200);
  const firstMark = underlayWorldFromPixel(first.placement, 600, 450);
  assert.ok(Math.abs(groundMark.x - firstMark.x) < 1e-6 && Math.abs(groundMark.y - firstMark.y) < 1e-6);
});

test("a scale check can put the mark back on the group", () => {
  const { doc, first, mark } = alignedTwoFloors();
  doc.underlay = first.placement;
  const before = underlayWorldFromPixel(first.placement, first.anchor.x, first.anchor.y);
  const a = underlayWorldFromPixel(first.placement, 100, 100);
  const b = underlayWorldFromPixel(first.placement, 400, 100);
  assert.equal(calibrate(doc, a, b, 10).ok, true);
  const drifted = underlayWorldFromPixel(first.placement, first.anchor.x, first.anchor.y);
  assert.ok(Math.hypot(drifted.x - mark.x, drifted.y - mark.y) > 0.01);
  assert.equal(keepAnchorAt(first.placement, first.anchor, before), true);
  const back = underlayWorldFromPixel(first.placement, first.anchor.x, first.anchor.y);
  assert.ok(Math.abs(back.x - before.x) < 1e-6 && Math.abs(back.y - before.y) < 1e-6);
  assert.equal(alignmentGroupOf(doc, first.placement, ["01 GFL", "02 L1"])?.members.length, 2);
});

test("pinning the group pins every member", () => {
  const { doc, ground, first, order } = alignedTwoFloors();
  assert.equal(setAlignmentGroupPinned(doc, true, order), true);
  assert.equal(ground.placement.pinned, true);
  assert.equal(first.placement.pinned, true);
  setAlignmentGroupPinned(doc, false, order);
  assert.equal(ground.placement.pinned, false);
  assert.equal(first.placement.pinned, false);
});

test("two cuts of one page group on their own marks, and the page stays put", () => {
  const rows = [
    { index: 0, label: "BOTH", kind: "ground", use: true, levelId: "01 GFL", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
  ];
  const doc = { sheetSet: createSheetSet("plans.pdf", rows), underlay: null };
  const order = ["01 GFL", "02 L1"];
  assert.equal(cutPage(doc.sheetSet, 0, { x: 0, y: 0, w: 500, h: 800 }).ok, true);
  assert.equal(cutPage(doc.sheetSet, 0, { x: 500, y: 0, w: 500, h: 800 }).ok, true);
  const [left, right] = doc.sheetSet.pages[0].regions;
  right.placement.rotation = 18;
  right.placement.metresPerPixel *= 1.5;
  const pageBox = { ...doc.sheetSet.pages[0].placement };
  doc.underlay = left.placement;
  const a = underlayWorldFromPixel(left.placement, 40, 80);
  markAlignmentPoint(doc, a.x, a.y, order);
  doc.underlay = right.placement;
  const b = underlayWorldFromPixel(right.placement, 40, 80);
  markAlignmentPoint(doc, b.x, b.y, order);
  const group = alignmentGroup(doc, order);
  assert.equal(group.members.length, 2);
  assert.equal(alignmentGroupOf(doc, doc.sheetSet.pages[0].placement, order), null);
  translateAlignmentGroup(doc, 1, 0, order);
  assert.equal(doc.sheetSet.pages[0].placement.x, pageBox.x);
  const leftMark = underlayWorldFromPixel(left.placement, left.anchor.x, left.anchor.y);
  const rightMark = underlayWorldFromPixel(right.placement, right.anchor.x, right.anchor.y);
  assert.ok(Math.abs(leftMark.x - rightMark.x) < 1e-9 && Math.abs(leftMark.y - rightMark.y) < 1e-9);
  // Align moves; it does not share scale or rotation.
  assert.equal(right.placement.rotation, 18);
  assert.equal(left.placement.rotation, 0);
  assert.ok(right.placement.metresPerPixel > left.placement.metresPerPixel);
});

test("a split saved before Cut still opens, and Align moves each cut on its own mark", async () => {
  const { normalizeSheetSet } = await import("../sheet-set.js");
  const rows = [
    { index: 0, label: "BOTH", kind: "ground", use: true, levelId: "01 GFL", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
  ];
  const raw = JSON.parse(JSON.stringify(createSheetSet("plans.pdf", rows)));
  const mpp = raw.pages[0].placement.metresPerPixel;
  raw.pages[0].regions = [
    { id: "0A", label: "BOTH · A", levelId: "01 GFL", crop: { x: 0, y: 0, w: 500, h: 800 }, placement: { x: 0, y: 0, metresPerPixel: mpp } },
    { id: "0B", label: "BOTH · B", levelId: "01 GFL", crop: { x: 500, y: 0, w: 500, h: 800 }, shown: true, placement: { x: 20, y: 5, metresPerPixel: mpp, rotation: 12 } },
  ];
  raw.activeRegionByLevel = { "01 GFL": "0A" };
  const doc = { sheetSet: normalizeSheetSet(raw), underlay: null };
  const order = ["01 GFL"];
  const page = doc.sheetSet.pages[0];
  const [a, b] = page.regions;
  const pageBox = { ...page.placement };
  doc.underlay = a.placement;
  const pa = underlayWorldFromPixel(a.placement, 100, 200);
  markAlignmentPoint(doc, pa.x, pa.y, order);
  doc.underlay = b.placement;
  const pb = underlayWorldFromPixel(b.placement, 300, 600);
  const result = markAlignmentPoint(doc, pb.x, pb.y, order);
  assert.deepEqual(result.moved, [0]);
  const landed = underlayWorldFromPixel(b.placement, 300, 600);
  assert.ok(Math.abs(landed.x - pa.x) < 1e-9 && Math.abs(landed.y - pa.y) < 1e-9);
  assert.equal(b.placement.rotation, 12);
  assert.equal(page.placement.x, pageBox.x);
  assert.equal(page.placement.y, pageBox.y);
});

test("a page with two drawings: cut each, scale and rotate one, stack them with Align", async () => {
  const { placementForLevel, recordCalibration, shownPlacementsBeside } = await import("../sheet-set.js");
  const { chooseSheet, rotateUnderlayBy } = await import("../underlay.js");
  // House at the top left of the page, garage at 18 degrees lower right, drawn at another scale.
  const rows = [
    { index: 0, label: "GROUND", kind: "ground", use: true, levelId: "01 GFL", printedScale: 100, pixelWidth: 1680, pixelHeight: 1120 },
  ];
  const doc = { sheetSet: createSheetSet("plans.pdf", rows), underlay: null };
  const set = doc.sheetSet;
  const page = set.pages[0];
  const order = ["01 GFL"];
  chooseSheet(doc, 0);
  assert.equal(doc.underlay, page.placement);

  const house = cutPage(set, 0, { x: 60, y: 50, w: 640, h: 460 }).region;
  const garage = cutPage(set, 0, { x: 860, y: 420, w: 640, h: 520 }).region;
  chooseSheet(doc, 0);
  assert.equal(doc.underlay, page.placement);
  assert.deepEqual(cutHoles(page, doc.underlay), [house.crop, garage.crop]);
  assert.deepEqual(shownPlacementsBeside(set, doc.underlay, "01 GFL"), [house.placement, garage.placement]);

  // The garage: straighten it and check its scale against a 6 m wall. The house and page are untouched.
  chooseSheet(doc, 0, garage.id);
  assert.equal(doc.underlay, garage.placement);
  assert.deepEqual(cutHoles(page, doc.underlay), []);
  rotateUnderlayBy(doc, -18);
  const a = underlayWorldFromPixel(garage.placement, 100, 100);
  const b = underlayWorldFromPixel(garage.placement, 500, 100);
  assert.equal(calibrate(doc, a, b, 6).ok, true);
  recordCalibration(set, 0, garage.placement.metresPerPixel, { regionId: garage.id });
  assert.equal(garage.placement.rotation, 342);
  assert.equal(garage.verified, true);
  assert.equal(house.placement.rotation, 0);
  assert.equal(house.verified, false);
  assert.equal(page.verified, false);
  assert.notEqual(garage.placement.metresPerPixel, house.placement.metresPerPixel);
  assert.equal(house.placement.metresPerPixel, page.placement.metresPerPixel);

  // Align: the same column on each cut. The house was marked first and stays put.
  chooseSheet(doc, 0, house.id);
  const houseBox = { x: house.placement.x, y: house.placement.y };
  const pageBox = { x: page.placement.x, y: page.placement.y };
  const h = underlayWorldFromPixel(house.placement, 470, 240);
  markAlignmentPoint(doc, h.x, h.y, order);
  chooseSheet(doc, 0, garage.id);
  const g = underlayWorldFromPixel(garage.placement, 150, 220);
  const result = markAlignmentPoint(doc, g.x, g.y, order);
  assert.deepEqual(result.moved, [0]);
  const landed = underlayWorldFromPixel(garage.placement, 150, 220);
  assert.ok(Math.abs(landed.x - h.x) < 1e-9 && Math.abs(landed.y - h.y) < 1e-9);
  assert.deepEqual({ x: house.placement.x, y: house.placement.y }, houseBox);
  assert.deepEqual({ x: page.placement.x, y: page.placement.y }, pageBox);
  assert.equal(garage.placement.rotation, 342);
  assert.equal(alignmentGroupOf(doc, garage.placement, order)?.members.length, 2);
  assert.equal(alignmentGroupOf(doc, page.placement, order), null);
  // The page is still offered on its level, holes and all.
  delete set.activeRegionByLevel["01 GFL"];
  assert.equal(placementForLevel(set, page, "01 GFL"), page.placement);
});

function recorder(width = 0, height = 0) {
  const calls = [];
  return {
    calls,
    width,
    height,
    drawImage: (...args) => calls.push(["drawImage", ...args]),
    clearRect: (...args) => calls.push(["clearRect", ...args]),
    save: () => calls.push(["save"]),
    restore: () => calls.push(["restore"]),
    setTransform: (...args) => calls.push(["setTransform", ...args]),
  };
}

test("the page paint leaves every cut rectangle empty, and a cut paints only its own crop", () => {
  const set = createSheetSet("plans.pdf", [
    { index: 0, label: "BOTH", kind: "ground", use: true, levelId: "01 GFL", printedScale: 100, pixelWidth: 1000, pixelHeight: 800 },
  ]);
  const page = set.pages[0];
  const a = cutPage(set, 0, { x: 100, y: 50, w: 300, h: 200 }).region;
  const b = cutPage(set, 0, { x: 600, y: 400, w: 150, h: 300 }).region;
  // The coarse bitmap is 100 dpi against 150 dpi reference pixels.
  const image = { width: 1000 * (2 / 3), height: 800 * (2 / 3) };
  const made = [];
  const makeCanvas = (w, h) => {
    const canvas = recorder(w, h);
    canvas.getContext = () => canvas;
    made.push(canvas);
    return canvas;
  };
  const screen = recorder();
  drawSheetImage(screen, image, page.placement, 500, 400, cutHoles(page), makeCanvas);
  assert.equal(made.length, 1);
  const holed = made[0];
  assert.deepEqual(holed.calls[0], ["drawImage", image, 0, 0]);
  const cleared = holed.calls.filter((c) => c[0] === "clearRect").map((c) => c.slice(1).map((n) => Math.round(n * 1000) / 1000));
  const k = 2 / 3;
  const r = (n) => Math.round(n * k * 1000) / 1000;
  assert.deepEqual(cleared, [[r(100), r(50), r(300), r(200)], [r(600), r(400), r(150), r(300)]]);
  assert.equal(screen.calls[0][1], holed);

  for (const cut of [a, b]) {
    const pane = recorder();
    drawSheetImage(pane, image, cut.placement, 50, 40, cutHoles(page, cut.placement), makeCanvas);
    assert.equal(made.length, 1);
    const [, src, sx, sy, sw, sh] = pane.calls[0];
    assert.equal(src, image);
    assert.deepEqual([sx, sy, sw, sh].map((n) => Math.round(n * 1000) / 1000), [r(cut.crop.x), r(cut.crop.y), r(cut.crop.w), r(cut.crop.h)]);
  }

  const sharp = recorder();
  const matrix = [2, 0, 0, 2, 10, 20];
  punchHoles(sharp, matrix, cutHoles(page));
  assert.deepEqual(sharp.calls, [
    ["save"],
    ["setTransform", ...matrix],
    ["clearRect", 100, 50, 300, 200],
    ["clearRect", 600, 400, 150, 300],
    ["restore"],
  ]);
  assert.equal(removeRegion(set, 0, a.id).ok, true);
  assert.deepEqual(cutHoles(page), [b.crop]);
});

test("re-marking the lower floor drags the upper sheet along with it", () => {
  const doc = twoFloorDoc();
  const [ground, first] = doc.sheetSet.pages;
  const order = ["01 GFL", "02 L1"];
  doc.underlay = first.placement;
  const f = underlayWorldFromPixel(first.placement, 100, 100);
  markAlignmentPoint(doc, f.x, f.y, order);
  doc.underlay = ground.placement;
  const g = underlayWorldFromPixel(ground.placement, 500, 500);
  markAlignmentPoint(doc, g.x, g.y, order);
  const landed = underlayWorldFromPixel(first.placement, 100, 100);
  assert.ok(Math.abs(landed.x - g.x) < 1e-9 && Math.abs(landed.y - g.y) < 1e-9);
  assert.deepEqual(alignSheets(doc, order).moved, []);
});

test("PDF snap is inert without an extracted page", () => {
  const doc = docWithUnderlay({ sheetPage: 0 });
  assert.equal(pageLineworkStatus(0), "idle");
  assert.equal(snapUnderlayWorld(doc.underlay, 1, 1, 0.1), null);
});

test("a mark survives a JSON round trip", async () => {
  const { normalizeSheetSet } = await import("../sheet-set.js");
  const doc = twoFloorDoc();
  doc.underlay = doc.sheetSet.pages[0].placement;
  markAlignmentPoint(doc, 1, 1, ["01 GFL"]);
  const back = normalizeSheetSet(JSON.parse(JSON.stringify(doc.sheetSet)));
  assert.ok(back.pages[0].anchor && Number.isFinite(back.pages[0].anchor.x));
  assert.equal(back.pages[1].anchor, null);
});

test("removing an underlay keeps it for Undo, and Undo puts back the same placement", () => {
  const doc = docWithUnderlay();
  const placement = doc.underlay;
  const removed = stashUnderlay(doc);
  assert.equal(removed.name, "plan.pdf");
  assert.equal(removed.isSet, false);
  assert.equal(doc.underlay, null);
  assert.equal(hasStashedUnderlay(), true);

  assert.equal(restoreStashedUnderlay(doc), true);
  assert.equal(doc.underlay, placement);
  assert.equal(hasStashedUnderlay(), false);
  assert.equal(restoreStashedUnderlay(doc), false);
});

test("Undo is refused once something else has been put on the plan", () => {
  const doc = docWithUnderlay();
  stashUnderlay(doc);
  doc.underlay = { name: "other.png" };
  assert.equal(restoreStashedUnderlay(doc), false);
  doc.underlay = null;
  assert.equal(restoreStashedUnderlay(doc), true);
});

test("stashing a plan set counts what would be lost", () => {
  const doc = {
    underlay: null,
    sheetSet: { pdfName: "set.pdf", pages: [
      { index: 0, placement: { x: 0 }, verified: true, anchor: { x: 1, y: 1 } },
      { index: 1, placement: { x: 0 }, verified: false, anchor: null },
      { index: 2, placement: null, verified: false, anchor: null },
    ] },
  };
  const removed = stashUnderlay(doc);
  assert.deepEqual({ ...removed }, { name: "set.pdf", sheets: 2, verified: 1, marks: 1, isSet: true });
  assert.equal(doc.sheetSet, null);
  assert.equal(restoreStashedUnderlay(doc), true);
  assert.equal(doc.sheetSet.pdfName, "set.pdf");
});

test("pinning is a flag on the placement, and nothing without an underlay", () => {
  const doc = docWithUnderlay();
  setUnderlayPinned(doc, true);
  assert.equal(doc.underlay.pinned, true);
  setUnderlayPinned({ underlay: null }, true);
});