import { test } from "node:test";
import assert from "node:assert/strict";

import { emptyDoc } from "../model.js";
import { RIBBON, ribbonItems } from "../ribbon.js";
import {
  VIEWPORT_MARGIN_MM,
  addRevision,
  addSheetLine,
  addSheetText,
  addViewport,
  createSheet,
  drawableAreaMm,
  ensureSheets,
  ensureViewports,
  freeSpotMm,
  removeSheetAnnotation,
  removeViewport,
  sheetScaleText,
  viewportById,
  viewportCentreMm,
  viewportScale,
  viewportSizeMm,
  formatScale,
  latestRevision,
  paperSizeMm,
  planFormsForLevel,
  recommendedScale,
  scaleBarMetres,
  removeSheet,
  revisionLetter,
  sheetById,
  sheetScale,
  titleBlockFields,
  titleBlockLayout,
} from "../sheets.js";

// --- create / remove ---------------------------------------------------

test("ensureSheets lazily creates the array, once, without clobbering it", () => {
  const doc = emptyDoc();
  assert.deepEqual(doc.sheets, []);
  const first = ensureSheets(doc);
  first.push({ id: "x" });
  const second = ensureSheets(doc);
  assert.equal(second, first);
  assert.equal(doc.sheets.length, 1);
});

test("createSheet refuses an unknown paper size rather than guessing one", () => {
  const doc = emptyDoc();
  const result = createSheet(doc, { size: "A6" });
  assert.equal(result.ok, false);
  assert.match(result.reason, /unknown paper size/);
  assert.equal(doc.sheets.length, 0);
});

test("createSheet defaults to A1, a fresh name and an incrementing sheet number", () => {
  const doc = emptyDoc();
  const first = createSheet(doc, {});
  const second = createSheet(doc, {});
  assert.equal(first.sheet.size, "A1");
  assert.notEqual(first.sheet.number, second.sheet.number);
  assert.equal(doc.sheets.length, 2);
});

test("createSheet places one plan viewport of the storey a new sheet should draw", () => {
  const doc = emptyDoc();
  const { sheet } = createSheet(doc, { level: "L1" });
  assert.equal(sheet.viewports.length, 1);
  assert.equal(sheet.viewports[0].view.kind, "plan");
  assert.equal(sheet.viewports[0].level, "L1");
  assert.equal(createSheet(doc, {}).sheet.viewports[0].level, null);
});

test("ensureViewports reads an old one-view sheet as one viewport and drops the old fields", () => {
  const sheet = { size: "A1", view: { kind: "section", sectionId: "s1" }, planLevel: "L2", scaleOverride: 50 };
  const vps = ensureViewports(sheet);
  assert.equal(vps.length, 1);
  assert.deepEqual(vps[0].view, { kind: "section", sectionId: "s1" });
  assert.equal(vps[0].level, "L2");
  assert.equal(vps[0].scale, 50);
  assert.equal(vps[0].x, null);
  assert.equal("view" in sheet || "planLevel" in sheet || "scaleOverride" in sheet, false);
  assert.equal(ensureViewports(sheet), vps);
});

test("a sheet takes several viewports, e.g. L2 and L3 plans side by side", () => {
  const doc = emptyDoc();
  const { sheet } = createSheet(doc, { level: "L2" });
  const l3 = addViewport(sheet, { kind: "plan" }, { level: "L3", scale: 100, x: 300, y: 200 });
  assert.equal(sheet.viewports.length, 2);
  assert.equal(viewportById(sheet, l3.id), l3);
  assert.equal(removeViewport(sheet, l3.id), true);
  assert.equal(removeViewport(sheet, l3.id), false);
  assert.equal(sheet.viewports.length, 1);
});

test("viewportCentreMm puts an unplaced viewport in the middle of the drawable area", () => {
  const sheet = { size: "A3" };
  const area = drawableAreaMm(sheet);
  assert.deepEqual(viewportCentreMm(sheet, { x: null, y: null }), { x: 10 + area.w / 2, y: 10 + area.h / 2 });
  assert.deepEqual(viewportCentreMm(sheet, { x: 40, y: 50 }), { x: 40, y: 50 });
});

test("viewportSizeMm is the extent at scale plus a margin each side", () => {
  const size = viewportSizeMm({ w: 10, h: 5 }, 100);
  assert.equal(size.w, 100 + VIEWPORT_MARGIN_MM * 2);
  assert.equal(size.h, 50 + VIEWPORT_MARGIN_MM * 2);
  assert.equal(viewportSizeMm({ w: 0, h: 5 }, 100), null);
});

test("viewportScale: own scale, then the view's preferred one, then fit", () => {
  const sheet = { size: "A3" };
  assert.equal(viewportScale(sheet, { scale: 50 }, { w: 30, h: 18 }, 20), 50);
  assert.equal(viewportScale(sheet, { scale: null }, { w: 30, h: 18 }, 20), 20);
  assert.equal(viewportScale(sheet, { scale: null }, { w: 30, h: 18 }), 125);
});

test("freeSpotMm finds room beside a placed viewport instead of on top of it", () => {
  const sheet = { size: "A1" };
  const first = { x: 10, y: 10, w: 200, h: 150 };
  const spot = freeSpotMm(sheet, { w: 200, h: 150 }, [first]);
  const box = { x: spot.x - 100, y: spot.y - 75, w: 200, h: 150 };
  const overlaps = box.x < first.x + first.w && box.x + box.w > first.x && box.y < first.y + first.h && box.y + box.h > first.y;
  assert.equal(overlaps, false);
});

test("sheetScaleText prints one shared scale, or As indicated when they differ", () => {
  assert.equal(sheetScaleText([100, 100]), "1:100");
  assert.equal(sheetScaleText([100, 50]), "As indicated");
  assert.equal(sheetScaleText([]), "—");
});

test("sheet text and lines live in paper mm on the sheet itself", () => {
  const doc = emptyDoc();
  const { sheet } = createSheet(doc, {});
  const text = addSheetText(sheet, { x: 20, y: 30, text: "  General notes  " });
  assert.equal(text.text, "General notes");
  assert.equal(addSheetText(sheet, { x: 20, y: 30, text: "   " }), null);
  const line = addSheetLine(sheet, { x1: 10, y1: 10, x2: 100, y2: 10 });
  assert.ok(line);
  assert.equal(addSheetLine(sheet, { x1: 10, y1: 10, x2: 10.2, y2: 10 }), null);
  assert.equal(sheet.annotations.length, 2);
  assert.equal(removeSheetAnnotation(sheet, text.id), true);
  assert.deepEqual(sheet.annotations.map((a) => a.kind), ["line"]);
});

test("planFormsForLevel keeps only the chosen storey, and everything when unset", () => {
  const payload = {
    rooms: [{ id: "r1", level: "GF" }, { id: "r2", level: "L1" }],
    instances: [
      { elementId: "w1", level: "GF" },
      { elementId: "w2", level: "L1" },
      { elementId: "F1", level: "GF" },
    ],
    sketchForms: [
      { elementId: "r1", kind: "Room" },
      { elementId: "r2", kind: "Room" },
      { elementId: "w1", kind: "Wall" },
      { elementId: "w2", kind: "Wall" },
    ],
  };
  assert.deepEqual(planFormsForLevel(payload, "GF").map((f) => f.elementId), ["r1", "w1"]);
  assert.equal(planFormsForLevel(payload, null).length, 4);
});

test("scaleBarMetres picks a round length that prints between 20 mm and 55 mm", () => {
  assert.equal(scaleBarMetres(100), 5); // 50 mm at 1:100
  assert.equal(scaleBarMetres(50), 2); // 40 mm at 1:50
  assert.equal(scaleBarMetres(0), null);
});

test("createSheet accepts an explicit name and number", () => {
  const doc = emptyDoc();
  const { sheet } = createSheet(doc, { size: "A3", name: "Ground Floor Plan", number: "A-101" });
  assert.equal(sheet.size, "A3");
  assert.equal(sheet.name, "Ground Floor Plan");
  assert.equal(sheet.number, "A-101");
  assert.equal(sheet.drawingTitle, "Ground Floor Plan");
});

test("removeSheet drops the sheet and reports whether one was found", () => {
  const doc = emptyDoc();
  const { sheet } = createSheet(doc, {});
  assert.equal(removeSheet(doc, sheet.id), true);
  assert.equal(doc.sheets.length, 0);
  assert.equal(removeSheet(doc, sheet.id), false);
});

test("sheetById finds a sheet or returns null", () => {
  const doc = emptyDoc();
  const { sheet } = createSheet(doc, {});
  assert.equal(sheetById(doc, sheet.id), sheet);
  assert.equal(sheetById(doc, "nope"), null);
});

// --- revisions ----------------------------------------------------------

test("revisionLetter runs A..Z then AA, AB, ...", () => {
  assert.equal(revisionLetter(0), "A");
  assert.equal(revisionLetter(25), "Z");
  assert.equal(revisionLetter(26), "AA");
  assert.equal(revisionLetter(27), "AB");
  assert.equal(revisionLetter(51), "AZ");
  assert.equal(revisionLetter(52), "BA");
});

test("addRevision issues the next letter and never reuses one", () => {
  const doc = emptyDoc();
  const { sheet } = createSheet(doc, {});
  assert.equal(latestRevision(sheet), "-");
  const a = addRevision(sheet, { description: "Issued for comment", by: "TS" });
  assert.equal(a.rev, "A");
  assert.equal(latestRevision(sheet), "A");
  const b = addRevision(sheet, { description: "Client comments" });
  assert.equal(b.rev, "B");
  assert.equal(sheet.revisions.length, 2);
});

test("addRevision on a missing sheet is a no-op, not a throw", () => {
  assert.equal(addRevision(null, { description: "x" }), null);
});

// --- paper sizes and scale -----------------------------------------------

test("paperSizeMm is landscape for every size and falls back to A1", () => {
  for (const size of ["A0", "A1", "A2", "A3", "A4"]) {
    const { w, h } = paperSizeMm(size);
    assert.ok(w > h, `${size} should be landscape`);
  }
  assert.deepEqual(paperSizeMm("bogus"), paperSizeMm("A1"));
});

test("drawableAreaMm removes the border and title block strip from the paper", () => {
  const { w, h } = drawableAreaMm({ size: "A3" });
  const paper = paperSizeMm("A3");
  assert.ok(w < paper.w);
  assert.ok(h < paper.h);
  assert.ok(w > 0 && h > 0);
});

test("recommendedScale picks the smallest N that fits the plan on the sheet", () => {
  const sheet = { size: "A3" };
  // A3 drawable area is 294 x 277 mm once the 106 mm title block and the
  // border are out. A 30 x 18 m plan at 1:125 draws at 240 x 144 mm, which
  // fits; at 1:100 (300 x 180) it does not.
  const n = recommendedScale(sheet, { w: 30, h: 18 });
  assert.equal(n, 125);
});

test("recommendedScale falls back to the most zoomed-out scale for an oversized plan", () => {
  const sheet = { size: "A4" };
  const n = recommendedScale(sheet, { w: 5000, h: 5000 });
  assert.equal(n, 1000);
});

test("recommendedScale never throws on a missing or zero extent", () => {
  const sheet = { size: "A1" };
  assert.doesNotThrow(() => recommendedScale(sheet, null));
  assert.doesNotThrow(() => recommendedScale(sheet, { w: 0, h: 0 }));
});

test("sheetScale prefers an explicit override over the recommendation", () => {
  const sheet = { size: "A3", scaleOverride: 50 };
  assert.equal(sheetScale(sheet, { w: 30, h: 18 }), 50);
});

test("formatScale renders 1:N or an em-dash for a non-finite scale", () => {
  assert.equal(formatScale(100), "1:100");
  assert.equal(formatScale(NaN), "—");
});

// --- title block fields ---------------------------------------------------

test("titleBlockFields prints an em-dash for every fact the document does not have", () => {
  const doc = emptyDoc();
  const { sheet } = createSheet(doc, {});
  const fields = titleBlockFields(doc, null, sheet, { w: 10, h: 10 });
  assert.equal(fields.projectName, "—");
  assert.equal(fields.erf, "—");
  assert.equal(fields.drawnBy, "—");
  assert.equal(fields.checkedBy, "—");
  assert.equal(fields.revision, "-");
});

test("titleBlockFields prints the job name, never the pack's", () => {
  const doc = emptyDoc();
  const { sheet } = createSheet(doc, {});
  const pack = { name: "TSP standard pack" };
  assert.equal(titleBlockFields(doc, pack, sheet, { w: 10, h: 10 }).projectName, "—");
  doc.name = "Smith Residence";
  assert.equal(titleBlockFields(doc, pack, sheet, { w: 10, h: 10 }).projectName, "Smith Residence");
});

test("titleBlockFields reads the project name, locale and erf once they exist", () => {
  const doc = emptyDoc();
  doc.name = "Smith Residence";
  doc.site = { erfNumber: "1234" };
  const { sheet } = createSheet(doc, { size: "A3", name: "Ground Floor Plan" });
  addRevision(sheet, { description: "Issued for comment" });
  const pack = { name: "TSP standard pack", locale: { municipality: "City of Cape Town" } };
  const fields = titleBlockFields(doc, pack, sheet, { w: 30, h: 18 });
  assert.equal(fields.projectName, "Smith Residence");
  assert.equal(fields.erf, "Erf 1234, City of Cape Town");
  assert.equal(fields.drawingTitle, "Ground Floor Plan");
  assert.equal(fields.revision, "A");
  assert.equal(fields.scale, "1:125");
});

test("titleBlockLayout exposes the same paper size and rows the field table uses", () => {
  const layout = titleBlockLayout("A3");
  assert.deepEqual(layout.paper, paperSizeMm("A3"));
  assert.equal(layout.rows[0].key, "jobNumber");
  assert.equal(layout.rows[0].label, "Project number");
});

test("titleBlockFields carries the firm notice and the reference sheet's date rows", () => {
  const doc = emptyDoc();
  doc.name = "JONGENSFONTEIN";
  doc.projectInfo.description = "PROPOSED RESIDENCE";
  const { sheet } = createSheet(doc, { name: "BEDROOM LEVEL", number: "A103" });
  sheet.date = "2026-12-04";
  const fields = titleBlockFields(doc, null, sheet, { w: 10, h: 10 });
  assert.equal(fields.notice.website, "www.thestudiopractice.com");
  assert.equal(fields.notice.firm, "THE STUDIO PRACTICE");
  assert.equal(fields.notice.contact[2], "Registration No: ST 2413");
  assert.match(fields.notice.copyright[0], /This drawing is copyright protected/);
  assert.match(fields.notice.disclaimer[0], /In no event shall TSP/);
  assert.equal(fields.projectName, "JONGENSFONTEIN");
  assert.equal(fields.description, "PROPOSED RESIDENCE");
  assert.equal(fields.drawingTitle, "BEDROOM LEVEL");
  assert.equal(fields.dateYear, "2026");
  assert.equal(fields.dateStamp, "2026/12/04");
  assert.equal(fields.sheetNumber, "A103");
  assert.equal(fields.revisions.length, 0);
});

// --- ribbon wiring ----------------------------------------------------

test("Sheets is a live command, not a Week 3 todo, once this file exists", () => {
  const items = ribbonItems();
  const sheets = items.get("sheets");
  assert.equal(sheets.command, "sheets");
  assert.equal(sheets.todo, undefined);
});

test("nothing in the customer's ribbon still calls Sheets unfinished", () => {
  for (const tab of RIBBON) {
    for (const group of tab.groups) {
      for (const item of group.items) {
        if (item.id === "sheets") assert.equal(item.todo, undefined);
      }
    }
  }
});
