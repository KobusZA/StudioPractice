import { test } from "node:test";
import assert from "node:assert/strict";

import { emptyDoc, rectShape } from "../model.js";
import { ALIGN_ORIGIN_MAX_M, GAP_MAX_M, applyNicePoint, bestEndpointSnap, bestLinearMoveSnap, chainAngleJump, collectSnapEdges, collectSnapTargets, faceCorners, faceEdges, isExactPointSnap, nearestAlignments, probeAlongEdge, probeAlongOccupiedEdge, probeDirection, resolveProbes, snapCoord, snapDraggedOutlineCorner, snapEdgeToLine, snapLengthFrom, snapLinearEnd, snapNiceDelta, snapOutlineCorner, snapPoint, snapToFace } from "../snap.js";

function docWithWall(x1, y1, x2, y2, id = "s1") {
  const doc = emptyDoc();
  doc.segments.push({ id, sku: "wall", level: "l1", x1, y1, x2, y2, status: "planned" });
  return doc;
}

test("collectSnapTargets includes wall endpoints and skips excluded segments", () => {
  const doc = docWithWall(0, 0, 3, 0);
  doc.segments.push({ id: "s2", sku: "wall", level: "l1", x1: 3, y1: 0, x2: 3, y2: 3, status: "planned" });
  const all = collectSnapTargets(doc);
  assert.equal(all.length, 4);
  const filtered = collectSnapTargets(doc, { excludeSegmentIds: new Set(["s2"]) });
  assert.equal(filtered.length, 2);
});

test("collectSnapTargets can omit objects hidden by the status filter", () => {
  const doc = emptyDoc();
  doc.segments.push({ id: "s1", sku: "wall", level: "l1", x1: 0, y1: 0, x2: 3, y2: 0, status: "planned" });
  doc.segments.push({ id: "s2", sku: "wall", level: "l1", x1: 0, y1: 1, x2: 3, y2: 1, status: "existing" });
  const include = (obj) => obj.status === "existing";
  const points = collectSnapTargets(doc, { include });
  assert.equal(points.length, 2);
  assert.ok(points.every((p) => p.y === 1));
});

test("dragging a floor corner aligns to the other corners, not to itself", () => {
  const doc = emptyDoc();
  // Bottom-right has been pulled in, so it shares Y with the other bottom
  // corner and shares X with nothing. The middle bottom point is collinear
  // and drops out of the outline; the corner at (0, 0) is the alignment.
  doc.slabs.push({
    id: "sl1",
    shape: { kind: "poly", points: [[0, 0], [5, 0], [8, 0], [10, 4]] },
  });
  const opts = { activeShape: { kind: "slab", id: "sl1", x: 8, y: 0 } };
  const targets = collectSnapTargets(doc, opts);
  assert.equal(targets.some((p) => p.x === 8 && p.y === 0), false, "the corner being dragged is not a target");
  assert.equal(targets.some((p) => p.x === 0 && p.y === 0), true, "the other bottom corner stays");
  assert.equal(targets.some((p) => p.x === 10 && p.y === 4), true);
  assert.equal(collectSnapEdges(doc, opts).length, 0, "its own outline is not a face to land on");
  const result = snapPoint(8.02, 0.02, targets, 0.1);
  assert.equal(result.guideY, 0);
  assert.equal(result.guideX, null);
  assert.equal(isExactPointSnap(result), false);
});

test("dragging a finish corner aligns to the other corners of that finish", () => {
  const doc = emptyDoc();
  doc.finishRegions.push({
    id: "fr1",
    shape: { kind: "poly", points: [[1, 1], [3, 1], [3, 2], [1, 2]] },
  });
  doc.finishRegions.push({
    id: "fr2",
    whole: true,
    shape: { kind: "poly", points: [[0, 0], [4, 0], [4, 4]] },
  });
  assert.equal(collectSnapTargets(doc).some((p) => p.x === 3 && p.y === 1), false, "finishes are not targets while drawing a wall");
  const opts = { finishes: true, activeShape: { kind: "finish", id: "fr1", x: 3, y: 2 } };
  const targets = collectSnapTargets(doc, opts);
  assert.equal(targets.some((p) => p.x === 3 && p.y === 2), false, "the corner being dragged is not a target");
  assert.equal(targets.some((p) => p.x === 3 && p.y === 1), true, "the other corner on this edge stays");
  assert.equal(targets.some((p) => p.x === 1 && p.y === 2), true);
  assert.equal(targets.some((p) => p.x === 0 && p.y === 0), false, "a whole-floor finish adds no corners of its own");
  const result = snapPoint(3.02, 2.4, targets, 0.1);
  assert.equal(result.guideX, 3);
  assert.equal(result.guideY, null);
  assert.equal(isExactPointSnap(result), false);
});

test("moving a whole edge lines up with another edge, not with a corner", () => {
  // The moving edge's left end shares X with a vertical corner-to-corner run.
  // That used to draw an alignment line. A line only aligns when it coincides
  // with another line.
  const vertical = { x1: 0, y1: 0, x2: 0, y2: 3 };
  const missed = snapEdgeToLine(0.02, 1, 4, 1, [vertical], 0.1);
  assert.equal(missed.snapped, false);
  assert.equal(missed.guideX, null);
  assert.equal(missed.guideY, null);

  const horizontal = { x1: 10, y1: 1, x2: 14, y2: 1 };
  const hit = snapEdgeToLine(0, 1.04, 4, 1.04, [vertical, horizontal], 0.1);
  assert.equal(hit.snapped, true);
  assert.equal(hit.y, 1);
  assert.equal(hit.guideY, 1);
  assert.equal(hit.guideX, null, "a shared X on one end is not a second guide");
  assert.equal(hit.guideLine, null);

  const upright = snapEdgeToLine(2.03, 0, 2.03, 3, [{ x1: 2, y1: 0, x2: 2, y2: 4 }], 0.1);
  assert.equal(upright.snapped, true);
  assert.equal(upright.x, 2);
  assert.equal(upright.guideX, 2);
  assert.equal(upright.guideY, null);
});

test("a diagonal edge aligns along the other line, not through a corner", () => {
  const other = { x1: 0, y1: 0, x2: 2, y2: 2 };
  const hit = snapEdgeToLine(0.05, 0, 2.05, 2, [other], 0.1);
  assert.equal(hit.snapped, true);
  assert.ok(Math.abs(hit.x - hit.y) < 1e-9, "the end lands on the other line");
  assert.equal(hit.guideX, null);
  assert.equal(hit.guideY, null);
  assert.equal(hit.guideLine.x1, 0);
  assert.equal(hit.guideLine.y2, 2);
});

test("moving an edge past the magnet does not align", () => {
  const other = { x1: 0, y1: 1, x2: 4, y2: 1 };
  const hit = snapEdgeToLine(0, 1.5, 4, 1.5, [other], 0.1);
  assert.equal(hit.snapped, false);
  assert.equal(hit.y, 1.5);
});

test("a floor corner still joins a different object's corner at the same place", () => {
  const doc = emptyDoc();
  doc.slabs.push({ id: "sl1", shape: rectShape(0, 0, 4, 3) });
  doc.rooms.push({ id: "r1", shape: rectShape(0, 0, 4, 3) });
  const opts = { activeShape: { kind: "slab", id: "sl1", x: 4, y: 3 } };
  const targets = collectSnapTargets(doc, opts);
  assert.equal(targets.filter((p) => p.x === 4 && p.y === 3).length, 1);
  const result = snapPoint(4.02, 3.02, targets, 0.1);
  assert.equal(result.guideX, 4);
  assert.equal(result.guideY, 3);
});

test("collectSnapTargets includes room, slab and roof corners", () => {
  const doc = emptyDoc();
  doc.rooms.push({ id: "r1", shape: rectShape(0, 0, 4, 3) });
  doc.slabs.push({ id: "sl1", shape: rectShape(5, 0, 2, 2) });
  doc.roofs.push({ id: "rf1", shape: rectShape(-0.4, -0.4, 8, 6.8) });
  const points = collectSnapTargets(doc);
  assert.equal(points.length, 12);
  assert.ok(points.some((p) => p.x === -0.4 && p.y === -0.4), "roof eaves are snap targets");
});

test("faceCorners offsets both ends by half the drawn thickness", () => {
  // A 600 mm strip footing running east: its visible corners sit 300 mm either
  // side of the centreline, which is the offset that used to show up as an
  // unexplained "300 mm" gap label with nothing snappable at it.
  const corners = faceCorners({ x1: 0, y1: 0, x2: 5, y2: 0 }, 0.6);
  assert.equal(corners.length, 4);
  assert.ok(corners.every((c) => c.kind === "face"));
  assert.ok(corners.some((c) => c.x === 0 && Math.abs(c.y - 0.3) < 1e-9));
  assert.ok(corners.some((c) => c.x === 0 && Math.abs(c.y + 0.3) < 1e-9));
  assert.ok(corners.some((c) => c.x === 5 && Math.abs(c.y - 0.3) < 1e-9));
  assert.ok(corners.some((c) => c.x === 5 && Math.abs(c.y + 0.3) < 1e-9));
});

test("faceCorners offsets perpendicular to the run, whatever its direction", () => {
  // Running north, so the faces are east/west - the offset follows the normal,
  // not a fixed axis.
  const corners = faceCorners({ x1: 2, y1: 0, x2: 2, y2: 4 }, 0.22);
  assert.ok(corners.some((c) => Math.abs(c.x - 1.89) < 1e-9 && c.y === 0));
  assert.ok(corners.some((c) => Math.abs(c.x - 2.11) < 1e-9 && c.y === 0));
});

test("faceCorners has nothing to offset without a thickness or a length", () => {
  assert.deepEqual(faceCorners({ x1: 0, y1: 0, x2: 5, y2: 0 }, 0), []);
  assert.deepEqual(faceCorners({ x1: 0, y1: 0, x2: 5, y2: 0 }, undefined), []);
  assert.deepEqual(faceCorners({ x1: 1, y1: 1, x2: 1, y2: 1 }, 0.6), []);
});

test("collectSnapTargets tags what each point is", () => {
  const doc = docWithWall(0, 0, 3, 0);
  doc.rooms.push({ id: "r1", shape: rectShape(0, 0, 4, 3) });
  doc.beams.push({ id: "b1", sku: "beam", level: "l1", x1: 0, y1: 5, x2: 2, y2: 5 });
  const kinds = new Set(collectSnapTargets(doc).map((p) => p.kind));
  assert.deepEqual([...kinds].sort(), ["corner", "endpoint"]);
});

test("collectSnapTargets adds face corners only when given a thickness resolver", () => {
  const doc = docWithWall(0, 0, 3, 0);
  // Without a resolver the centreline ends are still all there is, so callers
  // that never had pack access keep their old target set exactly.
  assert.equal(collectSnapTargets(doc).length, 2);

  const withFaces = collectSnapTargets(doc, { thicknessOf: () => 0.6 });
  assert.equal(withFaces.length, 6);
  assert.equal(withFaces.filter((p) => p.kind === "endpoint").length, 2);
  assert.equal(withFaces.filter((p) => p.kind === "face").length, 4);
});

test("collectSnapTargets skips faces for a segment whose SKU is unknown", () => {
  // segmentThickness() in ui.js returns 0 for an unresolved SKU, which must
  // read as "no faces" rather than a zero-width pair on the centreline.
  const doc = docWithWall(0, 0, 3, 0);
  const points = collectSnapTargets(doc, { thicknessOf: () => 0 });
  assert.equal(points.length, 2);
  assert.ok(points.every((p) => p.kind === "endpoint"));
});

test("collectSnapTargets tags wall/beam points with category when given a resolver", () => {
  const doc = docWithWall(0, 0, 3, 0, "s1");
  doc.segments.push({ id: "s2", sku: "footing", level: "l1", x1: 0, y1: 5, x2: 3, y2: 5, status: "planned" });
  doc.beams.push({ id: "b1", sku: "beam-a", level: "l1", x1: 0, y1: 10, x2: 2, y2: 10 });
  const categoryOf = (obj) => ({ wall: "wall", footing: "foundation", "beam-a": "beam" }[obj.sku] || null);
  const points = collectSnapTargets(doc, {
    thicknessOf: () => 0.6,
    categoryOf,
  });
  assert.ok(points.filter((p) => p.x === 0 && p.y === 0).every((p) => p.category === "wall"));
  assert.ok(points.some((p) => p.category === "foundation" && p.kind === "face"));
  assert.ok(points.some((p) => p.category === "beam" && p.kind === "endpoint"));
});

test("collectSnapTargets falls back to \"beam\" category without a resolver", () => {
  const doc = emptyDoc();
  doc.beams.push({ id: "b1", sku: "beam-a", level: "l1", x1: 0, y1: 0, x2: 2, y2: 0 });
  const points = collectSnapTargets(doc);
  assert.ok(points.every((p) => p.category === "beam"));
});

test("a face corner is joinable in its own right", () => {
  // The reported symptom: pointing at the visible corner of a 600 mm footing.
  // The centreline end is 300 mm away and far outside a tight tolerance, so
  // before faces were collected this could not snap to anything at all.
  const doc = docWithWall(0, 0, 5, 0);
  const targets = collectSnapTargets(doc, { thicknessOf: () => 0.6 });
  const join = snapPoint(0.002, 0.298, targets, 0.05);
  assert.equal(isExactPointSnap(join), true);
  assert.equal(join.x, 0);
  assert.ok(Math.abs(join.y - 0.3) < 1e-9);
  assert.equal(join.guideXPoint.kind, "face");
});

test("snapPoint joins onto the nearest target within tolerance", () => {
  const targets = [{ x: 3, y: 0 }, { x: 0, y: 3 }];
  const result = snapPoint(3.03, 0.02, targets, 0.1);
  assert.equal(result.snapped, true);
  assert.equal(result.x, 3);
  assert.equal(result.y, 0);
});

test("snapPoint falls back to a single-axis alignment guide", () => {
  // Close in X to a target that is far away in Y: no point join, but the X
  // coordinate should still snap to give an alignment guide.
  const targets = [{ x: 5, y: 9 }];
  const result = snapPoint(5.02, 0.5, targets, 0.1);
  assert.equal(result.snapped, true);
  assert.equal(result.x, 5);
  assert.equal(result.y, 0.5);
  assert.equal(result.guideX, 5);
  assert.equal(result.guideY, null);
  // The guide runs off to infinity on screen; guideXPoint is what lets a
  // caller say how far along it the actual target sits (here, 8.5 m away).
  assert.deepEqual(result.guideXPoint, { x: 5, y: 9 });
  assert.equal(result.guideYPoint, null);
});

test("snapPoint's exact point join reports the same point for both guides", () => {
  const targets = [{ x: 3, y: 0 }];
  const result = snapPoint(3.02, 0.02, targets, 0.1);
  assert.deepEqual(result.guideXPoint, { x: 3, y: 0 });
  assert.deepEqual(result.guideYPoint, { x: 3, y: 0 });
});

test("snapPoint reports no snap once nothing is within tolerance", () => {
  const targets = [{ x: 5, y: 5 }];
  const result = snapPoint(0, 0, targets, 0.1);
  assert.equal(result.snapped, false);
  assert.equal(result.x, 0);
  assert.equal(result.y, 0);
});

test("bestEndpointSnap picks whichever endpoint needs the smallest correction", () => {
  const targets = [{ x: 10, y: 0 }, { x: 4, y: 4 }];
  const points = [{ x: 10.05, y: 0 }, { x: 1, y: 1.5 }];
  const best = bestEndpointSnap(points, targets, 0.1);
  assert.ok(best);
  // The first point (10.05, 0) is 0.05 from (10, 0); the second point is
  // nowhere near either target in either axis, so the first must win.
  assert.equal(Math.round(best.dx * 100) / 100, -0.05);
  assert.equal(best.dy, 0);
});

test("bestEndpointSnap returns null when neither endpoint is close enough", () => {
  const targets = [{ x: 10, y: 10 }];
  const points = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
  assert.equal(bestEndpointSnap(points, targets, 0.1), null);
});

// A 220 mm wall running up the sheet, ending at y = 4. Its end face is the
// short horizontal edge there; its side faces are the long vertical edges.
const STANDING = { x1: 0, y1: 0, x2: 0, y2: 4 };
function standingSnap() {
  return {
    edges: faceEdges(STANDING, 0.22, "wall"),
    targets: [
      { x: 0, y: 0, kind: "endpoint", category: "wall" },
      { x: 0, y: 4, kind: "endpoint", category: "wall" },
      ...faceCorners(STANDING, 0.22, "wall"),
    ],
  };
}

test("moving a wall lands its side on another wall's end face", () => {
  const { edges, targets } = standingSnap();
  // Centreline is 90 mm past the end, still inside the magnet, but the near
  // face is only 20 mm past it. The face is the closer correction, so the
  // side sits flush on the end instead of the centreline taking the join.
  const hit = bestLinearMoveSnap({ x1: 1, y1: 4.09, x2: 3, y2: 4.09 }, 0.22, targets, edges, 0.1);
  assert.ok(hit);
  assert.ok(Math.abs(hit.dy - 0.02) < 1e-9, `dy ${hit.dy}`);
  assert.equal(hit.dx, 0);
  assert.equal(hit.guide.guideY, 4);
  assert.equal(hit.guide.guideYPoint.kind, "face");
  assert.equal(hit.guide.guideYPoint.category, "wall");
});

test("moving a wall lands its end on another wall's side face", () => {
  const { edges, targets } = standingSnap();
  // The end is 40 mm outside the near face and 150 mm from the centreline,
  // so only the face is in reach.
  const hit = bestLinearMoveSnap({ x1: -2, y1: 2, x2: 0.15, y2: 2 }, 0.22, targets, edges, 0.1);
  assert.ok(hit);
  assert.ok(Math.abs(0.15 + hit.dx - 0.11) < 1e-9, `end x ${0.15 + hit.dx}`);
  assert.equal(hit.dy, 0);
  assert.equal(hit.guide.guideX, 0.11);
  assert.equal(hit.guide.guideXPoint.kind, "face");
});

test("a nearer centreline still beats a farther face while moving", () => {
  const { edges, targets } = standingSnap();
  const hit = bestLinearMoveSnap({ x1: 1, y1: 3.97, x2: 3, y2: 3.97 }, 0.22, targets, edges, 0.1);
  assert.ok(hit);
  assert.ok(Math.abs(hit.dy - 0.03) < 1e-9, `dy ${hit.dy}`);
  assert.equal(hit.guide.guideYPoint.kind, "endpoint");
});

test("a wall move can meet an end and a side at the same time", () => {
  const { edges, targets } = standingSnap();
  // End 40 mm outside the side face, side 40 mm past the end face.
  const hit = bestLinearMoveSnap({ x1: 0.15, y1: 4.15, x2: 3, y2: 4.15 }, 0.22, targets, edges, 0.1);
  assert.ok(hit);
  assert.ok(Math.abs(0.15 + hit.dx - 0.11) < 1e-9, `end x ${0.15 + hit.dx}`);
  assert.ok(Math.abs(4.15 + hit.dy - 4.11) < 1e-9, `centreline y ${4.15 + hit.dy}`);
  assert.equal(hit.guide.guideXPoint.kind, "face");
  assert.equal(hit.guide.guideYPoint.kind, "face");
  assert.equal(isExactPointSnap(hit.guide), false);
});

test("nearestAlignments measures both axes from the same nearby corner", () => {
  const targets = [{ x: 0, y: 0 }, { x: 4, y: 3 }];
  const result = nearestAlignments(1, 2, targets);
  // (0,0) is closer than (4,3), so both offsets belong to that corner —
  // not X from one point and Y from the other, which would invent a gap
  // in empty space.
  assert.equal(result.nearest.x, 0);
  assert.equal(result.nearest.y, 0);
  assert.equal(result.guideX, 0);
  assert.equal(result.guideY, 0);
  assert.equal(result.dx, 1);
  assert.equal(result.dy, 2);
});

test("nearestAlignments can measure to a wall face, not only a corner", () => {
  const result = nearestAlignments(1, 1.5, [], [{ x1: 0, y1: 0, x2: 0, y2: 3 }]);
  assert.equal(result.nearest.x, 0);
  assert.equal(result.nearest.y, 1.5);
  assert.equal(result.dx, 1);
  assert.equal(result.dy, 0);
});

test("collectSnapEdges includes room sides", () => {
  const doc = emptyDoc();
  doc.rooms.push({ id: "r1", shape: rectShape(0, 0, 4, 3) });
  const edges = collectSnapEdges(doc);
  assert.equal(edges.length, 4);
});

test("with a thickness, a wall contributes its four faces as edges, not its centreline", () => {
  const doc = emptyDoc();
  doc.segments.push({ id: "s1", sku: "W", x1: 0, y1: 0, x2: 0, y2: 4 });
  const edges = collectSnapEdges(doc, { thicknessOf: () => 0.22, categoryOf: () => "wall" });
  assert.equal(edges.length, 4);
  assert.ok(edges.every((e) => e.kind === "face" && e.category === "wall"));
  const xs = edges.flatMap((e) => [e.x1, e.x2]);
  assert.ok(xs.every((x) => Math.abs(Math.abs(x) - 0.11) < 1e-9), "every face is half a thickness off the centreline");
});

test("snapToFace lands on the side of a wall partway along it", () => {
  const edges = faceEdges({ x1: 0, y1: 0, x2: 0, y2: 4 }, 0.22, "wall");
  const s = snapToFace(0.15, 2.3, edges, 0.1);
  assert.equal(s.snapped, true);
  assert.ok(Math.abs(s.x - 0.11) < 1e-9);
  assert.ok(Math.abs(s.y - 2.3) < 1e-9);
  assert.equal(isExactPointSnap(s), true);
  assert.equal(s.guideXPoint.kind, "face");
});

test("snapToFace lands on the end of a wall, so a wall can start below it", () => {
  const edges = faceEdges({ x1: 0, y1: 0, x2: 0, y2: 4 }, 0.22, "wall");
  const s = snapToFace(0.05, 4.04, edges, 0.1);
  assert.equal(s.snapped, true);
  assert.ok(Math.abs(s.y - 4) < 1e-9);
  assert.ok(Math.abs(s.x - 0.05) < 1e-9);
});

test("snapToFace ignores centreline edges and anything out of reach", () => {
  assert.equal(snapToFace(0.01, 1, [{ x1: 0, y1: 0, x2: 0, y2: 4 }], 0.1).snapped, false);
  const edges = faceEdges({ x1: 0, y1: 0, x2: 0, y2: 4 }, 0.22);
  assert.equal(snapToFace(1, 2, edges, 0.1).snapped, false);
});

test("probeDirection measures each side of a point independently", () => {
  // A point between two horizontal walls: the nearest-object measurement can
  // only ever report the closer one, while the probes report both.
  const edges = [
    { x1: 0, y1: 0, x2: 4, y2: 0 },
    { x1: 0, y1: 5, x2: 4, y2: 5 },
  ];
  const up = probeDirection(2, 1, "up", edges);
  const down = probeDirection(2, 1, "down", edges);
  assert.equal(up.dist, 1);
  assert.deepEqual(up.hit, { x: 2, y: 0 });
  assert.equal(down.dist, 4);
  assert.deepEqual(down.hit, { x: 2, y: 5 });
});

test("probeDirection hits a wall face part-way along an edge", () => {
  const edges = [{ x1: 6, y1: 0, x2: 6, y2: 4 }];
  const right = probeDirection(1, 2.5, "right", edges);
  assert.deepEqual(right.hit, { x: 6, y: 2.5 });
  assert.equal(right.dist, 5);
});

test("probeDirection reports nothing for an empty side", () => {
  const edges = [{ x1: 6, y1: 0, x2: 6, y2: 4 }];
  assert.equal(probeDirection(1, 2.5, "left", edges), null);
  // Parallel to the ray, so it is not something the probe can cross.
  assert.equal(probeDirection(1, 2.5, "up", [{ x1: 0, y1: 1, x2: 4, y2: 1 }]).dist, 1.5);
  assert.equal(probeDirection(1, 2.5, "right", [{ x1: 0, y1: 2.5, x2: 4, y2: 2.5 }]), null);
});

test("probeDirection ignores edges behind the ray and the one it stands on", () => {
  const edges = [{ x1: 0, y1: 0, x2: 0, y2: 4 }];
  assert.equal(probeDirection(0, 2, "left", edges), null);
  assert.equal(probeDirection(0, 2, "right", edges), null);
});

test("probeAlongEdge measures to where the reference wall ends", () => {
  // The wall found by a "left" probe: measuring up/down off it should report
  // how far along it the point sits, not cast a fresh ray into empty site.
  const wall = { x1: 2, y1: 1, x2: 2, y2: 6 };
  const up = probeAlongEdge(2, 4, "up", wall);
  const down = probeAlongEdge(2, 4, "down", wall);
  assert.equal(up.dist, 3);
  assert.deepEqual(up.hit, { x: 2, y: 1 });
  assert.equal(down.dist, 2);
  assert.deepEqual(down.hit, { x: 2, y: 6 });
  assert.equal(up.alongEdge, true);
});

test("probeAlongEdge picks the nearer end when both lie the same way", () => {
  const wall = { x1: 2, y1: 1, x2: 2, y2: 6 };
  const up = probeAlongEdge(2, 9, "up", wall);
  assert.equal(up.dist, 3);
  assert.deepEqual(up.hit, { x: 2, y: 6 });
});

test("probeAlongEdge reports nothing when the wall only ends the other way", () => {
  const wall = { x1: 2, y1: 1, x2: 2, y2: 6 };
  assert.equal(probeAlongEdge(2, 0, "up", wall), null);
  assert.equal(probeAlongEdge(2, 4, "up", null), null);
});

test("probeAlongOccupiedEdge measures along the wall the point sits on", () => {
  const wall = { x1: 2, y1: 1, x2: 2, y2: 6 };
  const down = probeAlongOccupiedEdge(2, 3, "down", [wall]);
  const up = probeAlongOccupiedEdge(2, 3, "up", [wall]);
  assert.equal(down.dist, 3);
  assert.deepEqual(down.hit, { x: 2, y: 6 });
  assert.equal(up.dist, 2);
  assert.deepEqual(up.hit, { x: 2, y: 1 });
  assert.equal(probeAlongOccupiedEdge(5, 3, "down", [wall]), null);
});

test("resolveProbes on a wall reports up/down along that wall", () => {
  // Foundation-under-a-wall: the cursor is on the wall, so a down/up ray
  // cannot cross it. The measurement still has to be the remaining run.
  const wall = { x1: 2, y1: 1, x2: 2, y2: 6 };
  const down = resolveProbes(2, 3, ["down"], [wall]);
  assert.equal(down.length, 1);
  assert.equal(down[0].dist, 3);
  assert.deepEqual(down[0].to, { x: 2, y: 6 });
  const up = resolveProbes(2, 3, ["up"], [wall]);
  assert.equal(up[0].dist, 2);
  assert.deepEqual(up[0].to, { x: 2, y: 1 });
});

test("resolveProbes prefers the occupied wall over an opposite wall's end", () => {
  const here = { x1: 0, y1: 0, x2: 0, y2: 5 };
  const opposite = { x1: 4, y1: 1, x2: 4, y2: 2 };
  const probes = resolveProbes(0, 2, ["down", "right"], [here, opposite]);
  const down = probes.find((p) => p.side === "down");
  const right = probes.find((p) => p.side === "right");
  assert.equal(right.dist, 4);
  // Down must be the remaining 3 m of *this* wall, not the 0 m leftover
  // of the short wall on the right.
  assert.equal(down.dist, 3);
  assert.deepEqual(down.to, { x: 0, y: 5 });
});

test("resolveProbes still measures along a wall found only by the other axis", () => {
  const wall = { x1: 2, y1: 1, x2: 2, y2: 6 };
  const probes = resolveProbes(5, 4, ["left", "up"], [wall]);
  const left = probes.find((p) => p.side === "left");
  const up = probes.find((p) => p.side === "up");
  assert.equal(left.dist, 3);
  assert.equal(up.dist, 3);
  assert.deepEqual(up.from, { x: 2, y: 4 });
  assert.deepEqual(up.to, { x: 2, y: 1 });
});

test("probeDirection reports the edge it hit, so the other axis can use it", () => {
  const wall = { x1: 2, y1: 1, x2: 2, y2: 6 };
  const left = probeDirection(5, 4, "left", [wall]);
  assert.deepEqual(left.edge, wall);
});

test("nearestAlignments is empty when there is nothing to track", () => {
  const result = nearestAlignments(1, 1, []);
  assert.equal(result.guideX, null);
  assert.equal(result.guideY, null);
  assert.equal(result.dx, null);
  assert.equal(result.dy, null);
  assert.equal(result.nearest, null);
});

test("snapCoord prefers a round millimetre offset from an off-grid origin", () => {
  // A wall that started at 1.007 m: 3503 mm along it is closer to 3500 than
  // to a world-grid neighbour, so the magnet should land on 3500 mm.
  const origin = 1.007;
  const value = origin + 3.503;
  const snapped = snapCoord(value, [origin, 0], 0.05);
  assert.ok(Math.abs((snapped - origin) - 3.5) < 1e-9);
});

test("snapCoord still allows a 1 mm value once the magnet is tight", () => {
  // Zoomed in, 3507 mm is more than 40% of a 10 mm step from 3510, so it
  // must remain selectable rather than being forced onto 3500 / 3510.
  const snapped = snapNiceDelta(3.507, 0.0005);
  assert.ok(Math.abs(snapped - 3.507) < 1e-9);
});

test("snapLengthFrom pulls a diagonal run onto a round length", () => {
  const from = { x: 1.007, y: 2 };
  const to = { x: 1.007 + 3.503, y: 2 + 0.004 };
  const snapped = snapLengthFrom(from, to, 0.05);
  const len = Math.hypot(snapped.x - from.x, snapped.y - from.y);
  assert.ok(Math.abs(len - 3.5) < 1e-9);
});

test("applyNicePoint does not break an exact endpoint join", () => {
  const join = snapPoint(3.02, 0.02, [{ x: 3, y: 0 }], 0.1);
  const point = applyNicePoint(3.02, 0.02, {
    join,
    from: { x: 0, y: 0 },
    originsX: [0],
    originsY: [0],
    tolWorld: 0.1,
  });
  assert.equal(point.x, 3);
  assert.equal(point.y, 0);
});

test("isExactPointSnap is true only for a same-point join on both axes", () => {
  const join = snapPoint(3.02, 0.02, [{ x: 3, y: 0 }], 0.1);
  assert.equal(isExactPointSnap(join), true);

  const alignment = snapPoint(5.02, 0.5, [{ x: 5, y: 9 }], 0.1);
  assert.equal(isExactPointSnap(alignment), false);

  const nothing = snapPoint(0, 0, [{ x: 5, y: 5 }], 0.1);
  assert.equal(isExactPointSnap(nothing), false);
});

test("ALIGN_ORIGIN_MAX_M is tighter than GAP_MAX_M", () => {
  // The gap-dimension label is fine to draw from well across the site, but
  // an edge-alignment point that far away must not be trusted as the
  // anchor for round-length snapping - see applySnap() in ui.js, which
  // gates the two at these two different radii.
  assert.ok(ALIGN_ORIGIN_MAX_M < GAP_MAX_M);
});

test("nearestAlignments beyond ALIGN_ORIGIN_MAX_M is still reported, for the caller to filter", () => {
  // nearestAlignments itself has no opinion on the radius - it just reports
  // the closest point/edge and lets the caller (applySnap) decide which of
  // its two thresholds applies.
  const edges = [{ x1: 0, y1: 0, x2: 0, y2: 10 }];
  const result = nearestAlignments(2.5, 5, [], edges);
  assert.ok(result.dist > ALIGN_ORIGIN_MAX_M);
  assert.ok(result.dist <= GAP_MAX_M);
  assert.deepEqual(result.nearest, { x: 0, y: 5 });
});

test("a wall aimed along a line stores that direction", () => {
  // Independent X/Y rounding used to turn 12° into about 13° at this zoom.
  const ang = 12 * Math.PI / 180;
  const from = { x: 0, y: 0 };
  const length = 4.37;
  const wx = Math.cos(ang) * length;
  const wy = Math.sin(ang) * length;
  const tol = 10 / 80;
  const stored = snapLinearEnd(wx, wy, {
    from, originsX: [0], originsY: [0], tolWorld: tol, lines: [],
  });
  const got = Math.atan2(stored.y - from.y, stored.x - from.x);
  assert.ok(Math.abs(got - ang) < 1e-8, `stored ${got}, aimed ${ang}`);
  const drifted = applyNicePoint(wx, wy, { from, originsX: [0], originsY: [0], tolWorld: tol });
  const driftedAng = Math.atan2(drifted.y - from.y, drifted.x - from.x);
  assert.ok(Math.abs(driftedAng - ang) > 1e-3);
});

test("a wall drawn near an axis is stored on that axis", () => {
  const from = { x: 0, y: 0 };
  const point = snapLinearEnd(4.2, 0.015, {
    from, originsX: [0], originsY: [0], tolWorld: 10 / 80, lines: [],
  });
  assert.equal(point.y, 0);
  assert.ok(point.x > 1);
});

test("a miss outside the snap tolerance keeps the aimed direction", () => {
  const from = { x: 0, y: 0 };
  const point = snapLinearEnd(4.2, 0.03, {
    from, originsX: [0], originsY: [0], tolWorld: 10 / 400, lines: [],
  });
  const got = Math.atan2(point.y, point.x);
  const aimed = Math.atan2(0.03, 4.2);
  assert.ok(Math.abs(got - aimed) < 1e-8);
});

test("a wall continued along an existing wall stores that wall's direction", () => {
  const ang = 12 * Math.PI / 180;
  const ux = Math.cos(ang);
  const uy = Math.sin(ang);
  const from = { x: 0, y: 0 };
  const line = { x1: 0, y1: 0, x2: ux * 3, y2: uy * 3 };
  const nx = -uy;
  const ny = ux;
  const wx = ux * 3.8 + nx * 0.008;
  const wy = uy * 3.8 + ny * 0.008;
  const point = snapLinearEnd(wx, wy, {
    from, originsX: [0], originsY: [0], tolWorld: 10 / 100, lines: [line],
  });
  const cross = point.x * uy - point.y * ux;
  assert.ok(Math.abs(cross) < 1e-8, `off the wall by ${cross}`);
  assert.ok(point.x * ux + point.y * uy > 1);
});

test("applyNicePoint keeps an X alignment and rounds the free length", () => {
  const join = snapPoint(5.02, 3.503, [{ x: 5, y: 9 }], 0.1);
  const from = { x: 5, y: 0 };
  const point = applyNicePoint(5.02, 3.503, {
    join,
    from,
    originsX: [0, from.x],
    originsY: [0, from.y],
    tolWorld: 0.05,
  });
  assert.equal(point.x, 5);
  assert.ok(Math.abs(point.y - 3.5) < 1e-9);
});

function aim(deg, length = 6) {
  const rad = (deg * Math.PI) / 180;
  return { x: Math.cos(rad) * length, y: Math.sin(rad) * length };
}

test("the next wall jumps onto a straight continuation", () => {
  const prev = { x: 1, y: 0 };
  const from = { x: 0, y: 0 };
  const p = aim(0.4);
  const hit = chainAngleJump(from, p.x, p.y, prev, null);
  assert.equal(hit.jumped, true);
  assert.equal(hit.kind, "straight");
  assert.ok(Math.abs(hit.point.y) < 1e-9, hit.point.y);
  assert.ok(hit.point.x > 1);
});

test("the next wall jumps onto a right angle", () => {
  const prev = { x: 3, y: 1 };
  const from = { x: 1, y: 2 };
  const ux = prev.x / Math.hypot(prev.x, prev.y);
  const uy = prev.y / Math.hypot(prev.x, prev.y);
  const deg = (90 - 0.3) * Math.PI / 180;
  const len = 5;
  const wx = from.x + (ux * Math.cos(deg) - uy * Math.sin(deg)) * len;
  const wy = from.y + (uy * Math.cos(deg) + ux * Math.sin(deg)) * len;
  const hit = chainAngleJump(from, wx, wy, prev, null);
  assert.equal(hit.jumped, true);
  assert.equal(hit.kind, "corner");
  const along = (hit.point.x - from.x) * ux + (hit.point.y - from.y) * uy;
  const cross = (hit.point.x - from.x) * -uy + (hit.point.y - from.y) * ux;
  assert.ok(Math.abs(along) < 1e-8, along);
  assert.ok(cross > len - 0.01, cross);
});

test("after the jump, one degree and two degrees follow the pointer", () => {
  const prev = { x: 1, y: 0 };
  const from = { x: 0, y: 0 };
  const landed = chainAngleJump(from, 6, 0, prev, null);
  assert.equal(landed.jumped, true);
  const two = aim(2);
  const left = chainAngleJump(from, two.x, two.y, prev, landed.latch);
  assert.equal(left.jumped, false);
  assert.equal(left.latch.freed, true);
  const stored = snapLinearEnd(two.x, two.y, {
    from, prev, latch: left.latch, tolWorld: 10 / 48, lines: [], originsX: [0], originsY: [0],
  });
  const got = Math.atan2(stored.y - from.y, stored.x - from.x) * 180 / Math.PI;
  assert.ok(Math.abs(got - 2) < 1e-6, got);

  const one = aim(1);
  const cap = { x1: 0, y1: -0.3, x2: 0, y2: 0.3 };
  const fine = snapLinearEnd(one.x, one.y, {
    from, prev, latch: left.latch, tolWorld: 10 / 48,
    lines: [{ x1: -2, y1: 0, x2: 2, y2: 0 }, cap],
    originsX: [0], originsY: [0],
  });
  const gotOne = Math.atan2(fine.y - from.y, fine.x - from.x) * 180 / Math.PI;
  assert.ok(Math.abs(gotOne - 1) < 1e-6, gotOne);
  assert.equal(fine.latch.freed, true);

  const corner = chainAngleJump(from, 0, 6, prev, null);
  assert.equal(corner.kind, "corner");
  const offCorner = aim(92);
  const leftCorner = chainAngleJump(from, offCorner.x, offCorner.y, prev, corner.latch);
  const storedCorner = snapLinearEnd(offCorner.x, offCorner.y, {
    from, prev, latch: leftCorner.latch, tolWorld: 10 / 48, lines: [cap],
    originsX: [0], originsY: [0],
  });
  const gotCorner = Math.atan2(storedCorner.y, storedCorner.x) * 180 / Math.PI;
  assert.ok(Math.abs(gotCorner - 92) < 1e-6, gotCorner);
});

test("coming back onto the angle jumps again", () => {
  const prev = { x: 1, y: 0 };
  const from = { x: 0, y: 0 };
  const landed = chainAngleJump(from, 6, 0, prev, null);
  const two = aim(2);
  const left = chainAngleJump(from, two.x, two.y, prev, landed.latch);
  const back = aim(0.2);
  const again = chainAngleJump(from, back.x, back.y, prev, left.latch);
  assert.equal(again.jumped, true);
  assert.equal(again.latch.freed, false);
  assert.ok(Math.abs(again.point.y) < 1e-9);
});

test("a run clear of a corner and of straight keeps its aim", () => {
  const prev = { x: 1, y: 0 };
  const from = { x: 0, y: 0 };
  const p = aim(20);
  const hit = chainAngleJump(from, p.x, p.y, prev, null);
  assert.equal(hit.jumped, false);
  assert.equal(hit.latch, null);
  const stored = snapLinearEnd(p.x, p.y, {
    from, prev, latch: null, tolWorld: 10 / 80, lines: [], originsX: [0], originsY: [0],
  });
  const got = Math.atan2(stored.y, stored.x);
  assert.ok(Math.abs(got - 20 * Math.PI / 180) < 1e-8);
});

test("a run near 45° is stored on 45°", () => {
  const from = { x: 1, y: 2 };
  const p = aim(46.5, 4);
  const point = snapLinearEnd(from.x + p.x, from.y + p.y, {
    from, originsX: [0], originsY: [0], tolWorld: 10 / 40, lines: [],
  });
  const got = Math.atan2(point.y - from.y, point.x - from.x) * 180 / Math.PI;
  assert.ok(Math.abs(got - 45) < 1e-8, got);
  assert.equal(point.angle, 45);
});

test("every 45° step is caught, in any quadrant", () => {
  const from = { x: 0, y: 0 };
  for (const deg of [135, 225, 315]) {
    const p = aim(deg + 1, 4);
    const point = snapLinearEnd(p.x, p.y, {
      from, originsX: [0], originsY: [0], tolWorld: 10 / 40, lines: [],
    });
    let got = Math.atan2(point.y, point.x) * 180 / Math.PI;
    if (got < 0) got += 360;
    assert.ok(Math.abs(got - deg) < 1e-8, `${deg}: ${got}`);
    assert.equal(point.angle, deg);
  }
});

test("a 15° step catches only close in", () => {
  const from = { x: 0, y: 0 };
  const opts = { from, originsX: [0], originsY: [0], tolWorld: 10 / 40, lines: [] };
  const near = aim(30.8, 4);
  const caught = snapLinearEnd(near.x, near.y, opts);
  assert.ok(Math.abs(Math.atan2(caught.y, caught.x) * 180 / Math.PI - 30) < 1e-8);
  assert.equal(caught.angle, 30);
  const off = aim(32.5, 4);
  const free = snapLinearEnd(off.x, off.y, opts);
  assert.ok(Math.abs(Math.atan2(free.y, free.x) * 180 / Math.PI - 32.5) < 1e-8);
  assert.equal(free.angle, null);
});

test("a short run on screen is not caught on every angle step", () => {
  // Zoomed far out: 10 px is a metre, so the distance rule alone would catch
  // nearly any aim. The angle cap still lets 40° through.
  const from = { x: 0, y: 0 };
  const p = aim(40, 3);
  const point = snapLinearEnd(p.x, p.y, {
    from, originsX: [0], originsY: [0], tolWorld: 1, lines: [],
  });
  const got = Math.atan2(point.y, point.x) * 180 / Math.PI;
  assert.ok(Math.abs(got - 40) < 0.5, got);
  assert.equal(point.angle, null);
});

test("Shift keeps the run horizontal or vertical", () => {
  const from = { x: 1, y: 1 };
  const flat = snapLinearEnd(5.2, 2.4, {
    from, ortho: true, originsX: [0], originsY: [0], tolWorld: 10 / 80, lines: [],
  });
  assert.equal(flat.y, 1);
  assert.equal(flat.ortho, "x");
  assert.ok(Math.abs(flat.x - 5.2) < 0.01);
  const tall = snapLinearEnd(2.4, -3.1, {
    from, ortho: true, originsX: [0], originsY: [0], tolWorld: 10 / 80, lines: [],
  });
  assert.equal(tall.x, 1);
  assert.equal(tall.ortho, "y");
  // 4.1 m is pulled to the round 4 m.
  assert.ok(Math.abs(tall.y - -3) < 1e-9, tall.y);
});

test("Shift wins over a 45° catch and the chain jump", () => {
  const from = { x: 0, y: 0 };
  const p = aim(44, 4);
  const point = snapLinearEnd(p.x, p.y, {
    from, ortho: true, prev: { x: 1, y: 1 }, originsX: [0], originsY: [0], tolWorld: 10 / 40, lines: [],
  });
  assert.equal(point.y, 0);
  assert.equal(point.angle, null);
  assert.equal(point.jump, null);
  assert.equal(point.latch, null);
});

test("Shift with the pointer on a corner ends level with that corner", () => {
  const from = { x: 0, y: 0 };
  const join = snapPoint(4.02, 2.98, [{ x: 4, y: 3 }], 0.1);
  const point = snapLinearEnd(4.02, 2.98, {
    from, join, ortho: true, originsX: [0], originsY: [0], tolWorld: 0.1, lines: [],
  });
  assert.equal(point.x, 4);
  assert.equal(point.y, 0);
});

test("another wall's line wins over the angle jump", () => {
  const prev = { x: 1, y: 0 };
  const from = { x: 0, y: 0 };
  const ang = 87 * Math.PI / 180;
  const ux = Math.cos(ang);
  const uy = Math.sin(ang);
  const line = { x1: 0, y1: 0, x2: ux * 3, y2: uy * 3 };
  const p = aim(87.2);
  const point = snapLinearEnd(p.x, p.y, {
    from, prev, latch: null, tolWorld: 0.4, lines: [line], originsX: [0], originsY: [0],
  });
  const cross = point.x * uy - point.y * ux;
  assert.ok(Math.abs(cross) < 1e-8, cross);
  assert.equal(point.jump, null);
});

const outlineOpts = { originsX: [0], originsY: [0], tolWorld: 0.02, lines: [], minStep: 0.001 };

test("the first side of an outline snaps straight", () => {
  const from = { x: 0, y: 0 };
  const p = aim(3, 2);
  const point = snapOutlineCorner(p.x, p.y, { ...outlineOpts, from, corners: [] });
  assert.ok(Math.abs(point.y) < 1e-9, point.y);
  assert.ok(point.x > 1);
});

test("the next side of an outline snaps square to the one just drawn", () => {
  const from = { x: 2, y: 0 };
  const prev = { x: 2, y: 0 };
  const p = aim(87, 2);
  const point = snapOutlineCorner(from.x + p.x, from.y + p.y, { ...outlineOpts, from, prev, corners: [{ x: 0, y: 0 }] });
  assert.ok(Math.abs(point.x - from.x) < 1e-6, point.x);
  assert.ok(point.y > 1);
});

test("the third corner meets the first, so the far side is not left slanted", () => {
  // 100 mm high over 1.5 m is about 3.8°, inside the catch and outside a 10 px magnet.
  const from = { x: 1.5, y: 0 };
  const prev = { x: 1.5, y: 0 };
  const corners = [{ x: 0, y: 0 }, { x: 0, y: 1.9 }];
  const point = snapOutlineCorner(1.52, 2.0, {
    ...outlineOpts, from, prev, corners, originsX: [1.5], originsY: [0],
  });
  assert.ok(Math.abs(point.x - 1.5) < 1e-6, point.x);
  assert.ok(Math.abs(point.y - 1.9) < 1e-6, point.y);
});

test("a slope past the catch is kept", () => {
  const from = { x: 1.5, y: 0 };
  const prev = { x: 1.5, y: 0 };
  const corners = [{ x: 0, y: 0 }, { x: 0, y: 1.9 }];
  const point = snapOutlineCorner(1.52, 1.9 + 1.5 * Math.tan(6 * Math.PI / 180), {
    ...outlineOpts, from, prev, corners, originsX: [1.5], originsY: [0],
  });
  assert.ok(Math.abs(point.y - 1.9) > 0.05, point.y);
});

test("after the outline snaps square, pulling off to two degrees places the slope", () => {
  const from = { x: 0, y: 0 };
  const straight = snapOutlineCorner(2, 0, { ...outlineOpts, from, corners: [] });
  const p = aim(2, 2);
  const left = snapOutlineCorner(p.x, p.y, { ...outlineOpts, from, corners: [], latch: straight.latch });
  const got = Math.atan2(left.y - from.y, left.x - from.x) * 180 / Math.PI;
  assert.ok(Math.abs(got - 2) < 1e-6, got);
});

test("an exact join still wins over squaring an outline", () => {
  const from = { x: 0, y: 0 };
  const join = snapPoint(1.52, 2.02, [{ x: 1.5, y: 2 }], 0.1);
  const point = snapOutlineCorner(1.52, 2.02, {
    ...outlineOpts, from, prev: { x: 1, y: 0 }, join, corners: [{ x: 0, y: 1.9 }], tolWorld: 0.1,
  });
  assert.equal(point.x, 1.5);
  assert.equal(point.y, 2);
});

test("dragging a corner squares both edges that meet there", () => {
  const neighbors = [
    { x: 0, y: 1.9, prev: { x: 0, y: 1 } },
    { x: 1.5, y: 0, prev: { x: 1, y: 0 } },
  ];
  const point = snapDraggedOutlineCorner(1.52, 2.0, {
    ...outlineOpts,
    neighbors,
    corners: [...neighbors, { x: 0, y: 0 }],
    originsX: [0],
    originsY: [0],
  });
  assert.ok(Math.abs(point.x - 1.5) < 1e-6, point.x);
  assert.ok(Math.abs(point.y - 1.9) < 1e-6, point.y);
});
