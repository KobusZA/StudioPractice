import { test } from "node:test";
import assert from "node:assert/strict";

import { offAngleEdges, offAngleMessage, sketchEdges } from "../slab-sketch.js";

const wall = (id, x1, y1, x2, y2) => ({ id, x1, y1, x2, y2 });
const walls = [wall("s", 0, 0, 6, 0), wall("e", 6, 0, 6, 4)];

test("the closing edge only counts once the sketch is closed", () => {
  const pts = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }];
  assert.equal(sketchEdges(pts).length, 2);
  assert.deepEqual(sketchEdges(pts, { closed: true }).at(-1), { index: 2, x1: 6, y1: 4, x2: 0, y2: 0 });
});

test("an edge a couple of degrees off the wall beside it is reported", () => {
  const rise = Math.tan((2 * Math.PI) / 180) * 6;
  const pts = [{ x: 0, y: 0.1 }, { x: 6, y: 0.1 + rise }, { x: 6, y: 4 }];
  const found = offAngleEdges(pts, walls);
  assert.deepEqual(found, [{ index: 0, deg: 2, wallId: "s" }]);
  assert.match(offAngleMessage(found), /^Edge 1 is 2° off the wall beside it\./);
});

test("square, parallel and plainly angled edges are not reported", () => {
  const square = [{ x: 0, y: 0.1 }, { x: 6, y: 0.1 }, { x: 6, y: 4 }];
  assert.deepEqual(offAngleEdges(square, walls), []);
  const angled = [{ x: 0, y: 0.1 }, { x: 6, y: 3 }];
  assert.deepEqual(offAngleEdges(angled, walls), [], "about 26° is a deliberate angle");
});

test("a wall square to the edge counts as its direction too", () => {
  const nearlyUp = [{ x: 0.1, y: 0 }, { x: 0.1 + Math.tan((1.5 * Math.PI) / 180) * 4, y: 4 }];
  const found = offAngleEdges(nearlyUp, [wall("s", 0, 0, 6, 0)]);
  assert.equal(found.length, 1);
  assert.equal(found[0].deg, 1.5);
});

test("an edge with no wall beside it is not judged", () => {
  const far = [{ x: 0, y: 3 }, { x: 6, y: 3.2 }];
  assert.deepEqual(offAngleEdges(far, [wall("s", 0, 0, 6, 0)]), []);
});

test("several off edges are named together", () => {
  assert.match(offAngleMessage([{ index: 0, deg: 1 }, { index: 2, deg: 3 }]), /^Edges 1 and 3 are a few degrees off/);
  assert.equal(offAngleMessage([]), null);
});
