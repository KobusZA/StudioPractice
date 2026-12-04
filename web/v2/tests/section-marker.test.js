import { test } from "node:test";
import assert from "node:assert/strict";

import { createSection, sectionFromClicks } from "../section.js";
import { normalizeDoc } from "../model.js";
import {
  hitSectionHead,
  renameSection,
  sectionDepthAt,
  sectionDepthHit,
  sectionHeadLabel,
  sectionMarkerGeometry,
  setSectionCutOnly,
  setSectionDepth,
  setSectionLine,
  validateSectionDepth,
  validateSectionName,
} from "../section-marker.js";

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `expected ${b}, got ${a}`);

function jobWithSections() {
  const doc = normalizeDoc({});
  const one = createSection(doc, sectionFromClicks([0, 0], [10, 0])).section;
  const two = createSection(doc, sectionFromClicks([0, 5], [10, 5])).section;
  return { doc, one, two };
}

test("a marker sits on its line, with the head pushed back off the start and the far clip on the look side", () => {
  const { one } = jobWithSections();
  const g = sectionMarkerGeometry(one, 0.5);
  assert.deepEqual(g.a, [0, 0]);
  near(g.b[0], 10);
  near(g.head[0], -0.5);
  near(g.head[1], 0);
  // Look is 90 degrees left of A to B: up the page for a line drawn left to right.
  near(g.far[0][1], 20);
  near(g.far[1][0], 10);
});

test("the head prints the section's number, then the number in its name, and is null when neither is known", () => {
  assert.equal(sectionHeadLabel({ number: 4, name: "Stair" }), "4");
  assert.equal(sectionHeadLabel({ name: "Section 7" }), "7");
  assert.equal(sectionHeadLabel({ name: "Stair" }), null);
});

test("only the head is a hit, the newest section wins, and the line itself is not", () => {
  const { doc, one, two } = jobWithSections();
  assert.equal(hitSectionHead(doc.sections, -0.4, 0.1, 0.5), one.id);
  assert.equal(hitSectionHead(doc.sections, -0.4, 5, 0.5), two.id);
  assert.equal(hitSectionHead(doc.sections, 5, 0, 0.5), null, "a click on the line is left to the wall under it");
  assert.equal(hitSectionHead(doc.sections, -3, 0, 0.5), null);
});

test("a rename keeps the number, and is refused when empty, long, or taken", () => {
  const { doc, one, two } = jobWithSections();
  assert.equal(renameSection(doc, one.id, "  Stair  ").ok, true);
  assert.equal(one.name, "Stair");
  assert.equal(one.number, 1);
  assert.match(renameSection(doc, one.id, "").message, /needs a name/);
  assert.match(renameSection(doc, one.id, "x".repeat(41)).message, /40 characters/);
  assert.match(renameSection(doc, one.id, "section 2").message, /already called "Section 2"/);
  assert.equal(validateSectionName(doc, two.id, "Section 2").ok, true, "its own name is not a clash");
  assert.equal(one.name, "Stair", "a refused rename changes nothing");
});

test("depth is typed in millimetres and stored in metres on the cut", () => {
  const { doc, one } = jobWithSections();
  const r = setSectionDepth(doc, one.id, "6,000");
  assert.equal(r.ok, true);
  near(one.cut.far, 6);
  assert.deepEqual(one.cut.origin, [0, 0], "the line itself does not move");
  near(validateSectionDepth("3 500 mm").far, 3.5);
});

test("a depth that is not a number, too small or too large is refused with its own reason", () => {
  const { doc, one } = jobWithSections();
  assert.match(setSectionDepth(doc, one.id, "").message, /millimetres/);
  assert.match(setSectionDepth(doc, one.id, "abc").message, /millimetres/);
  assert.match(setSectionDepth(doc, one.id, "50").message, /at least 100 mm/);
  assert.match(setSectionDepth(doc, one.id, "300000").message, /more than 200000 mm/);
  near(one.cut.far, 20);
});

test("a deleted section is a plain message, not a crash", () => {
  const { doc } = jobWithSections();
  assert.match(renameSection(doc, "nope", "x").message, /no longer exists/);
  assert.match(setSectionDepth(doc, "nope", "3000").message, /no longer exists/);
});

test("the dashed depth line is a hit, the cut line is not, and cut only has nothing to drag", () => {
  const { doc, one } = jobWithSections();
  setSectionDepth(doc, one.id, "6000");
  assert.equal(sectionDepthHit(one, 5, 6, 0.2), one.id);
  assert.equal(sectionDepthHit(one, 5, 0, 0.2), null, "the cut line stays with the wall under it");
  assert.equal(sectionDepthHit(one, 5, 8, 0.2), null);
  near(sectionDepthAt(one, 5, 3.2), 3.2);
  near(sectionDepthAt(one, 5, 0.01), 0.1, "a drag onto the line stops at the shallowest depth");
  setSectionCutOnly({ sections: [one] }, one.id, true);
  assert.equal(one.cut.cutOnly, true);
  near(one.cut.far, 6, "cut only keeps the depth for when it is turned off");
  assert.equal(sectionDepthHit(one, 5, 6, 0.2), null);
  setSectionCutOnly({ sections: [one] }, one.id, false);
  assert.equal(one.cut.cutOnly, undefined);
  assert.equal(sectionDepthHit(one, 5, 6, 0.2), one.id);
});

test("a new line keeps the depth and the cut-only choice", () => {
  const { doc, one } = jobWithSections();
  setSectionDepth(doc, one.id, "8000");
  setSectionCutOnly(doc, one.id, true);
  const line = sectionFromClicks([1, 2], [1, 9]);
  const moved = setSectionLine(doc, one.id, line);
  assert.equal(moved.ok, true);
  near(one.cut.origin[0], 1);
  near(one.cut.origin[1], 2);
  near(one.cut.length, 7);
  near(one.cut.far, 8);
  assert.equal(one.cut.cutOnly, true);
  assert.match(setSectionLine(doc, "nope", line).message, /no longer exists/);
  assert.match(setSectionLine(doc, one.id, null).message, /not a section line/);
});

test("a saved name and depth survive a save and reload", () => {
  const { doc, one } = jobWithSections();
  renameSection(doc, one.id, "Stair");
  setSectionDepth(doc, one.id, "8000");
  const again = normalizeDoc(JSON.parse(JSON.stringify(doc)));
  const back = again.sections.find((s) => s.id === one.id);
  assert.equal(back.name, "Stair");
  near(back.cut.far, 8);
  setSectionCutOnly(doc, one.id, true);
  const cutOnly = normalizeDoc(JSON.parse(JSON.stringify(doc)));
  assert.equal(cutOnly.sections.find((s) => s.id === one.id).cut.cutOnly, true);
});
