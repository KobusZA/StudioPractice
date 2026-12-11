// Window and door marks: openings are identified by W1 / D1, never by size.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { normalizeDoc } from "../model.js";
import { migrateSizedOpeningTypes } from "../opening-types.js";
import { compile } from "../compile.js";
import { normalizePackUnits } from "../schema.js";
import { bomRows, boqRows, familyHeadingAt } from "../schedule.js";
import {
  ensureOpeningMarks,
  formatMarks,
  markForNewOpening,
  remarkRetypedWindows,
  renameMark,
  shareWindowSize,
  windowsNeedingSize,
  captionBesideName,
  sizedTypeName,
  splitWindowType,
  windowSignature,
  windowsOfMark,
  matchingWindowMark,
  rejoinWindowType,
} from "../marks.js";

const pack = normalizePackUnits(
  JSON.parse(readFileSync(new URL("../../samples/planner-pack-v2.json", import.meta.url))),
);

const WIN = "TSP_WN1212";
const WIN_WIDE = "TSP_WN1812";
const DOOR = "TSP_DR900";

function jobDoc(openings) {
  return normalizeDoc({
    segments: [{ id: "w1", sku: "TSP_MAS009", level: "01 GFL", x1: 0, y1: 0, x2: 20, y2: 0 }],
    openings: openings.map((o, i) => ({ wallId: "w1", t: (i + 1) / (openings.length + 1), ...o })),
  });
}

const byId = (doc, id) => doc.openings.find((o) => o.id === id);

test("a window mark is the type and the size drawn: 600 x 900 A is W1, 600 x 900 B is W2, 700 x 900 A is W3, and another 600 x 900 A is W1", () => {
  const doc = jobDoc([
    { id: "a", sku: WIN, width: 0.6, height: 0.9 },
    { id: "b", sku: WIN_WIDE, width: 0.6, height: 0.9 },
    { id: "c", sku: WIN, width: 0.7, height: 0.9 },
    { id: "d", sku: WIN, width: 0.6, height: 0.9, sill: 1.4 },
  ]);
  assert.equal(ensureOpeningMarks(doc, pack), true);
  assert.deepEqual(doc.openings.map((o) => o.mark), ["W1", "W2", "W3", "W1"]);
  const drawn = (opening) => windowSignature(pack, opening);
  assert.equal(drawn(byId(doc, "a")), drawn(byId(doc, "d")));
  assert.notEqual(drawn(byId(doc, "a")), drawn(byId(doc, "b")));
  assert.notEqual(drawn(byId(doc, "a")), drawn(byId(doc, "c")));
  assert.equal(
    windowSignature(pack, { sku: WIN, width: 0.6, height: 0.9, sill: 0.2, mark: "W9", hand: -1, swing: -1 }),
    windowSignature(pack, { sku: WIN, width: 0.6, height: 0.9, sill: 1.5 }),
  );
});

test("windows of the same product and size share a type mark; every door gets its own number", () => {
  const doc = jobDoc([
    { id: "a", sku: WIN },
    { id: "b", sku: WIN },
    { id: "c", sku: WIN_WIDE },
    { id: "d", sku: DOOR },
    { id: "e", sku: DOOR },
  ]);
  assert.equal(ensureOpeningMarks(doc, pack), true);
  assert.deepEqual(doc.openings.map((o) => o.mark), ["W1", "W1", "W2", "D1", "D2"]);
  assert.equal(ensureOpeningMarks(doc, pack), false, "a second pass changes nothing");
});

test("windowsNeedingSize is the other windows of the type whose stored size differs", () => {
  const doc = jobDoc([{ id: "a", sku: WIN }, { id: "b", sku: WIN }, { id: "c", sku: WIN_WIDE }, { id: "d", sku: DOOR }]);
  ensureOpeningMarks(doc, pack);
  assert.equal(windowsNeedingSize(doc, pack, "a").length, 0);
  byId(doc, "a").width = 1.5;
  assert.deepEqual(windowsNeedingSize(doc, pack, "a").map((o) => o.id), ["b"]);
  assert.equal(windowsNeedingSize(doc, pack, "d").length, 0);
  assert.equal(windowsNeedingSize(doc, pack, "missing").length, 0);
});

test("a window resized off its catalogue size keeps its mark, and the type is the same size everywhere", () => {
  const doc = jobDoc([{ id: "a", sku: WIN }, { id: "b", sku: WIN }]);
  ensureOpeningMarks(doc, pack);
  byId(doc, "a").width = 1.5;
  assert.equal(shareWindowSize(doc, pack, "a"), 1);
  assert.equal(byId(doc, "b").width, 1.5);
  assert.deepEqual(doc.openings.map((o) => o.mark), ["W1", "W1"]);
  assert.equal(ensureOpeningMarks(doc, pack), false);
});

test("the BOQ line for a resized window type is its mark and its real size, not the catalogue size", () => {
  const doc = jobDoc([{ id: "a", sku: WIN }, { id: "b", sku: WIN }, { id: "c", sku: WIN }]);
  ensureOpeningMarks(doc, pack);
  splitWindowType(doc, pack, byId(doc, "c"));
  byId(doc, "a").width = 1.5;
  shareWindowSize(doc, pack, "a");

  const lines = bomRows(compile(doc, pack)).filter((r) => r.model === WIN);
  assert.equal(lines.length, 2);
  const [w1, w2] = lines;
  assert.equal(w1.code, "W1");
  assert.equal(w1.model, WIN, "the rate is still looked up on the catalogue product");
  assert.equal(w1.qty, 2);
  assert.match(w1.description, /1500 x 1200mm/);
  assert.doesNotMatch(w1.description, /based on/);
  assert.doesNotMatch(w1.description, /non-standard/);
  assert.doesNotMatch(w1.description, /^W1/);
  assert.equal(w2.code, "W2");
  assert.equal(w2.qty, 1);
  assert.match(w2.description, /1200 x 1200mm/);
  assert.doesNotMatch(w2.description, /non-standard/);
  assert.equal(familyHeadingAt(lines, 0), "Fixed");
  assert.equal(familyHeadingAt(lines, 1), null);
});

test("a priced line states the drawn size even when the rate book names the catalogue size", () => {
  const rateBook = JSON.parse(readFileSync(new URL("../../samples/tsp-rates.json", import.meta.url)));
  assert.ok(rateBook.rates.some((r) => r.model === WIN && /1200 × 1200mm/.test(r.description)));
  const doc = jobDoc([{ id: "a", sku: WIN, width: 0.6, height: 0.9 }]);
  ensureOpeningMarks(doc, pack);
  const line = boqRows(compile(doc, pack), rateBook).find((r) => r.model === WIN);
  assert.equal(line.priced, true);
  assert.equal(line.code, "W1");
  assert.equal(line.model, WIN);
  assert.equal(line.rate, 4900);
  assert.match(line.description, /^Window 600 x 900mm/);
  assert.doesNotMatch(line.description, /based on/);
  assert.doesNotMatch(line.description, /non-standard/);
  assert.doesNotMatch(line.description, /1200/);
});

test("a type name that already starts with its family is not repeated in the description", () => {
  const tsp = normalizePackUnits(JSON.parse(readFileSync(new URL("../../samples/tsp-pack.json", import.meta.url))));
  const doc = normalizeDoc({
    segments: [{ id: "w1", sku: tsp.skus.find((s) => s.category === "wall").id, level: tsp.levels[0]?.id, x1: 0, y1: 0, x2: 10, y2: 0 }],
    openings: [{ id: "a", sku: "TSP_WIN_FIXED", wallId: "w1", t: 0.5, width: 1.2 }],
  });
  ensureOpeningMarks(doc, tsp);
  const line = bomRows(compile(doc, tsp)).find((r) => r.model === "TSP_WIN_FIXED");
  assert.equal(line.code, "W1");
  assert.match(line.description, /^Window-Fixed 1200 x 900mm/);
  assert.doesNotMatch(line.description, /Window-Fixed Window-Fixed/);
});

test("windows of one type and drawn size are one BOM line across marks and walls", () => {
  const doc = normalizeDoc({
    segments: [
      { id: "w1", sku: "TSP_MAS009", level: "01 GFL", x1: 0, y1: 0, x2: 10, y2: 0 },
      { id: "w2", sku: "TSP_MAS009", level: "01 GFL", x1: 0, y1: 4, x2: 10, y2: 4 },
    ],
    openings: [
      { id: "a", sku: WIN, wallId: "w1", t: 0.3, width: 0.6, height: 0.9, mark: "W1" },
      { id: "b", sku: WIN, wallId: "w2", t: 0.7, width: 0.6, height: 0.9, sill: 1.2, mark: "W9" },
      { id: "c", sku: WIN, wallId: "w1", t: 0.6, width: 0.7, height: 0.9, mark: "W1" },
    ],
  });
  const lines = bomRows(compile(doc, pack)).filter((r) => r.model === WIN);
  assert.equal(lines.length, 2);
  const pair = lines.find((l) => l.qty === 2);
  assert.equal(pair.code, "W1, W9");
  assert.match(pair.description, /600 x 900mm/);
  const other = lines.find((l) => l.qty === 1);
  assert.match(other.description, /700 x 900mm/);
});

test("doors of the same type and size are one BOQ line listing their numbers", () => {
  const doc = jobDoc([{ id: "d1", sku: DOOR }, { id: "d2", sku: DOOR }, { id: "d3", sku: DOOR }]);
  ensureOpeningMarks(doc, pack);
  byId(doc, "d3").width = 1.0;
  const lines = bomRows(compile(doc, pack)).filter((r) => r.model === DOOR);
  assert.equal(lines.length, 2);
  const standard = lines.find((l) => l.marks.length === 2);
  assert.equal(standard.qty, 2);
  assert.equal(standard.code, "D1–D2");
  assert.doesNotMatch(standard.description, /^D1/);
  assert.match(standard.description, /hand 1, swing 1/);
  const wide = lines.find((l) => l.marks.length === 1);
  assert.deepEqual(wide.marks, ["D3"]);
  assert.match(wide.description, /1000 x 2100mm/);
  assert.deepEqual(standard.elements.map((e) => e.mark), ["D1", "D2"]);
});

test("a door BOM line splits when the hand or the swing differs", () => {
  const doc = jobDoc([
    { id: "d1", sku: DOOR, hand: 1, swing: 1 },
    { id: "d2", sku: DOOR, hand: 1, swing: 1 },
    { id: "d3", sku: DOOR, hand: -1, swing: 1 },
    { id: "d4", sku: DOOR, hand: 1, swing: -1 },
  ]);
  ensureOpeningMarks(doc, pack);
  const lines = bomRows(compile(doc, pack)).filter((r) => r.model === DOOR);
  assert.equal(lines.length, 3);
  const pair = lines.find((l) => l.qty === 2);
  assert.equal(pair.code, "D1–D2");
  assert.match(pair.description, /hand 1, swing 1/);
  const hinged = lines.find((l) => l.marks.includes("D3"));
  assert.match(hinged.description, /hand -1, swing 1/);
  const swung = lines.find((l) => l.marks.includes("D4"));
  assert.match(swung.description, /hand 1, swing -1/);
});

test("a new window joins the type it matches; a new door takes the next number", () => {
  const doc = jobDoc([{ id: "a", sku: WIN }, { id: "d", sku: DOOR }]);
  ensureOpeningMarks(doc, pack);
  assert.equal(markForNewOpening(doc, pack, { id: "n1", sku: WIN }), "W1");
  assert.equal(markForNewOpening(doc, pack, { id: "n2", sku: WIN_WIDE }), "W2");
  assert.equal(markForNewOpening(doc, pack, { id: "n3", sku: DOOR }), "D2");
  assert.equal(markForNewOpening(doc, pack, { id: "n4", sku: "TSP_NOT_A_SKU" }), null);
});

test("a repeated door number or a window mark on two different sizes is repaired on load", () => {
  const doc = jobDoc([
    { id: "d1", sku: DOOR, mark: "D1" },
    { id: "d2", sku: DOOR, mark: "D1" },
    { id: "a", sku: WIN, mark: "W1" },
    { id: "b", sku: WIN_WIDE, mark: "W1" },
  ]);
  ensureOpeningMarks(doc, pack);
  assert.deepEqual(doc.openings.map((o) => o.mark), ["D1", "D2", "W1", "W2"]);
});

test("a window resized back to an existing type's size becomes that type again", () => {
  const doc = jobDoc([{ id: "a", sku: WIN }, { id: "b", sku: WIN }]);
  ensureOpeningMarks(doc, pack);
  assert.equal(splitWindowType(doc, pack, byId(doc, "b")), "W2");
  byId(doc, "b").width = 1.5;
  assert.equal(rejoinWindowType(doc, pack, byId(doc, "b"), "type"), null, "a new size keeps W2");
  assert.equal(byId(doc, "b").mark, "W2");

  byId(doc, "b").width = 1.2;
  assert.equal(matchingWindowMark(doc, pack, byId(doc, "b")), "W1");
  assert.equal(rejoinWindowType(doc, pack, byId(doc, "b"), "type"), "W1");
  assert.equal(byId(doc, "b").mark, "W1");
  assert.equal(byId(doc, "b").width, null, "it takes the type's stored size, which draws the same");
  assert.deepEqual(doc.openings.map((o) => o.mark), ["W1", "W1"]);
});

test("one window of a type can rejoin an existing size while the rest of its type stays", () => {
  const doc = jobDoc([
    { id: "a", sku: WIN },
    { id: "b", sku: WIN, width: 1.5 },
    { id: "c", sku: WIN, width: 1.5 },
  ]);
  ensureOpeningMarks(doc, pack);
  assert.deepEqual(doc.openings.map((o) => o.mark), ["W1", "W2", "W2"]);
  byId(doc, "b").width = null;
  assert.equal(rejoinWindowType(doc, pack, byId(doc, "b"), "type"), null, "the other W2 is still 1500 wide");
  assert.equal(byId(doc, "b").mark, "W2");
  assert.equal(rejoinWindowType(doc, pack, byId(doc, "b"), "opening"), "W1");
  assert.deepEqual(doc.openings.map((o) => o.mark), ["W1", "W1", "W2"]);
  assert.equal(byId(doc, "c").width, 1.5);
});

test("resizing every window of a type onto an existing size joins that type", () => {
  const doc = jobDoc([
    { id: "a", sku: WIN },
    { id: "b", sku: WIN, width: 1.5 },
    { id: "c", sku: WIN, width: 1.5 },
  ]);
  ensureOpeningMarks(doc, pack);
  byId(doc, "b").width = null;
  byId(doc, "c").width = null;
  assert.equal(rejoinWindowType(doc, pack, byId(doc, "b"), "type"), "W1");
  assert.deepEqual(doc.openings.map((o) => o.mark), ["W1", "W1", "W1"]);
});

test("a split-off window becomes a new type whose size no longer follows the old one", () => {
  const doc = jobDoc([{ id: "a", sku: WIN }, { id: "b", sku: WIN }]);
  ensureOpeningMarks(doc, pack);
  assert.equal(splitWindowType(doc, pack, byId(doc, "b")), "W2");
  byId(doc, "b").height = 0.9;
  assert.equal(shareWindowSize(doc, pack, "b"), 0);
  assert.equal(byId(doc, "a").height, null);
});

test("renaming a window mark renames the type; a door number must stay unique", () => {
  const doc = jobDoc([
    { id: "a", sku: WIN }, { id: "b", sku: WIN }, { id: "c", sku: WIN_WIDE },
    { id: "d1", sku: DOOR }, { id: "d2", sku: DOOR },
  ]);
  ensureOpeningMarks(doc, pack);

  const renamed = renameMark(doc, pack, byId(doc, "a"), "W10");
  assert.equal(renamed.ok, true);
  assert.equal(renamed.count, 2);
  assert.deepEqual(windowsOfMark(doc, pack, "W10").map((o) => o.id), ["a", "b"]);

  assert.equal(renameMark(doc, pack, byId(doc, "c"), "W10").ok, false, "a different size cannot share W10");
  assert.equal(renameMark(doc, pack, byId(doc, "d2"), "D1").ok, false);
  assert.equal(renameMark(doc, pack, byId(doc, "d2"), "W2").ok, false, "a door cannot take a window's mark");
  assert.equal(renameMark(doc, pack, byId(doc, "d2"), "").ok, false);
  assert.equal(renameMark(doc, pack, byId(doc, "d2"), "D1.03").ok, true);
  assert.equal(byId(doc, "d2").mark, "D1.03");
});

test("retyping part of a window type re-marks it; retyping the whole type keeps the mark", () => {
  const doc = jobDoc([{ id: "a", sku: WIN }, { id: "b", sku: WIN }, { id: "c", sku: WIN }]);
  ensureOpeningMarks(doc, pack);

  byId(doc, "c").sku = WIN_WIDE;
  remarkRetypedWindows(doc, pack, ["c"]);
  assert.equal(byId(doc, "c").mark, "W2");

  byId(doc, "a").sku = WIN_WIDE;
  byId(doc, "b").sku = WIN_WIDE;
  remarkRetypedWindows(doc, pack, ["a", "b"]);
  assert.deepEqual(doc.openings.map((o) => o.mark), ["W1", "W1", "W2"]);
});

test("formatMarks sorts and closes up runs", () => {
  assert.equal(formatMarks(["D3", "D1", "D2", "D5", "D10"]), "D1–D3, D5, D10");
  assert.equal(formatMarks(["W2"]), "W2");
  assert.equal(formatMarks(["D1.03", "D1"]), "D1, D1.03");
  assert.equal(formatMarks([]), "");
});

test("a saved sized window becomes the size-free type and is marked by the size it was drawn", () => {
  const tsp = normalizePackUnits(JSON.parse(readFileSync(new URL("../../samples/tsp-pack.json", import.meta.url))));
  const doc = normalizeDoc({
    segments: [{ id: "w1", sku: tsp.skus.find((s) => s.category === "wall").id, level: tsp.levels[0]?.id, x1: 0, y1: 0, x2: 10, y2: 0 }],
    openings: [
      { id: "a", sku: "TSP_WIN_600_X_900MM", wallId: "w1", t: 0.2 },
      { id: "b", sku: "TSP_WIN_900_X_900MM", wallId: "w1", t: 0.5 },
      { id: "c", sku: "TSP_WIN_600_X_900MM", wallId: "w1", t: 0.8, width: 1.1, height: 0.9 },
    ],
  });
  assert.equal(migrateSizedOpeningTypes(doc), true);
  assert.equal(byId(doc, "a").sku, "TSP_WIN_FIXED");
  assert.equal(byId(doc, "a").width, 0.6);
  assert.equal(byId(doc, "a").height, 0.9);
  assert.equal(byId(doc, "a").sill, 0.9);
  assert.equal(byId(doc, "b").sku, "TSP_WIN_FIXED");
  assert.equal(byId(doc, "b").width, 0.9);
  assert.equal(byId(doc, "b").height, 0.9);
  assert.equal(byId(doc, "b").sill, 1.2);
  assert.equal(byId(doc, "c").width, 1.1, "a size already stored on the opening stays");
  assert.equal(migrateSizedOpeningTypes(doc), false);
  ensureOpeningMarks(doc, tsp);
  assert.equal(byId(doc, "a").mark, "W1");
  assert.equal(byId(doc, "b").mark, "W2");
  assert.equal(byId(doc, "c").mark, "W3");
  assert.equal(ensureOpeningMarks(doc, tsp), false);
});

test("sizedTypeName swaps a size already in the name, and appends one when the name has none", () => {
  assert.equal(sizedTypeName({ name: "Window-Fixed — 600 x 900mm" }, { width: 1.2, height: 0.9 }), "Window-Fixed — 1200 x 900mm");
  assert.equal(sizedTypeName({ name: "Window 1200 × 1200mm" }, { width: 1.5, height: 1.2 }), "Window 1500 x 1200mm");
  assert.equal(sizedTypeName({ name: "Window-Fixed" }, { width: 0.6, height: 0.9 }), "Window-Fixed 600 x 900mm");
  assert.equal(sizedTypeName({ name: "Arch" }, { width: 0.9, height: 2.1 }), "Arch 900 x 2100mm");
});

test("a type caption is not repeated beside a name that already states it", () => {
  assert.equal(captionBesideName("Window-Fixed — 950 x 1400mm", "950 × 1400 mm"), "");
  assert.equal(captionBesideName("Masonry wall 110mm (plaster)", "110 mm masonry + plaster (130 mm overall)"), "");
  assert.equal(captionBesideName("Meranti door", "813 × 2032 mm"), "813 × 2032 mm");
  assert.equal(captionBesideName("Window-Fixed — 950 x 1400mm", "950 × 1400 mm, arched head"), "arched head");
  assert.equal(captionBesideName("Window-Fixed — 950 x 1400mm", "Multiple sizes"), "Multiple sizes");
  assert.equal(captionBesideName("Wall 1100mm", "110 mm"), "110 mm");
});

test("marks survive a save and reload, and the plan form carries the tag", () => {
  const doc = jobDoc([{ id: "a", sku: WIN }, { id: "d", sku: DOOR }]);
  ensureOpeningMarks(doc, pack);
  const again = normalizeDoc(JSON.parse(JSON.stringify(doc)));
  assert.deepEqual(again.openings.map((o) => o.mark), ["W1", "D1"]);
  const forms = compile(again, pack).sketchForms.filter((f) => f.selectKind === "opening");
  assert.deepEqual(forms.map((f) => f.mark), ["W1", "D1"]);
  for (const form of forms) assert.ok(Math.abs(Math.hypot(form.markSide.x, form.markSide.y) - 1) < 1e-9);
});
