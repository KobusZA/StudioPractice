import { test } from "node:test";
import assert from "node:assert/strict";

import { openingPlanKind, sheetDrawingKey, sheetDrawingSrc } from "../opening-preview.js";

const door = (family) => ({ category: "door", family, name: family, geometry: { width: 1.8, height: 2.1 } });

test("each door on the type list uses the matching sheet elevation, and the plan symbol is the one the plan draws", () => {
  assert.equal(sheetDrawingKey(door("Door-Double-Sliding")), "sliding");
  assert.equal(openingPlanKind(door("Door-Double-Sliding")), "sliding");
  assert.match(sheetDrawingSrc(door("Door-Double-Sliding")), /type-sheets\/sliding\.png$/);

  assert.equal(sheetDrawingKey(door("Door-Interior-Single-4_Panel-Wood")), "single");
  assert.equal(openingPlanKind(door("Door-Interior-Single-4_Panel-Wood")), "swing");

  assert.equal(sheetDrawingKey(door("Door-Interior-Single-Pocket-2_Panel-Wood")), "pocket");
  assert.equal(openingPlanKind(door("Door-Interior-Single-Pocket-2_Panel-Wood")), "pocket");

  assert.equal(sheetDrawingKey(door("Door-Passage-Single-Two_Lite_Narrow")), "single");
  assert.equal(openingPlanKind(door("Door-Passage-Single-Two_Lite_Narrow")), "swing");

  assert.equal(sheetDrawingKey(door("Door-Garage-Embossed_Panel")), null);
  assert.equal(openingPlanKind(door("Door-Garage-Embossed_Panel")), "garage");
  assert.equal(sheetDrawingSrc(door("Door-Garage-Embossed_Panel")), null);
});

test("a fixed window and a casement use their sheet elevations; a blank window type does not", () => {
  const fixed = { category: "window", family: "Window-Fixed", name: "Window-Fixed" };
  const casement = { category: "window", family: "Window-Casement-Triple-Side-Transom", name: "Window-Casement-Triple-Side-Transom" };
  const sash = { category: "window", family: "Window-Sash", name: "Window-Sash" };
  assert.equal(sheetDrawingKey(fixed), "fixed");
  assert.equal(openingPlanKind(fixed), "window");
  assert.equal(sheetDrawingKey(casement), "casement");
  assert.equal(sheetDrawingKey(sash), null);
});

test("a plain opening and an arch have their own elevations", () => {
  const opening = { category: "opening", family: "Opening", name: "Opening", geometry: {} };
  const arch = { category: "opening", family: "Arch", name: "Arch", geometry: { head: "arch" } };
  assert.equal(openingPlanKind(opening), "opening");
  assert.equal(openingPlanKind(arch), "arch");
  assert.equal(sheetDrawingKey(opening), "opening");
  assert.equal(sheetDrawingKey(arch), "arch");
  assert.match(sheetDrawingSrc(opening), /type-sheets\/opening\.png$/);
  assert.match(sheetDrawingSrc(arch), /type-sheets\/arch\.png$/);
});

test("barn, stack and double stack stay mapped to their sheet pictures", () => {
  assert.equal(sheetDrawingKey(door("Door-Barn")), "barn");
  assert.equal(sheetDrawingKey(door("Door-Stack")), "stack");
  assert.equal(sheetDrawingKey(door("Door-Double-Stack")), "double-stack");
});
