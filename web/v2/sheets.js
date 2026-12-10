// Sheets: A0-A4 title blocks (Output > Print > Sheets), the Week 3 item
// ribbon.js names outright: "the TSP_SHEET_A1 and A3 title blocks."
//
// Scope, and what is deliberately not here yet:
//  - A viewport can show the plan (default), a named section
//    (`resolveView()`, fed by section.js's `doc.sections`), a
//    named elevation (fed by elevation.js's `doc.elevations`) or a named
//    callout (fed by callout.js's `doc.callouts`) - the Sheets button's job,
//    "placing a section view on a sheet, once sheets exist," extended to
//    the elevation and callout view kinds that landed alongside it.
//  - The right-hand block follows branding/Bos sheet reference example.pdf:
//    firm letterhead, copyright, disclaimer, revision table (No. /
//    Description / Date), then the project name, description, drawing title,
//    project number, two date rows, drawn by, checked by, the sheet number
//    and the scale. `project-info` feeds the project number and the
//    description. Drawn-by/checked-by/date stay per-sheet: they vary sheet
//    to sheet, where a job number and a description do not.
//  - No vector PDF export - that is `print-boq`/`print-bom`'s job, and a
//    sheet system is the prerequisite for it, not the thing itself.
//  - A sheet holds any number of viewports (`sheet.viewports`), each one a
//    placed view - plan of one level, section, elevation or callout - with
//    its own scale and its centre on the paper in mm. The same view may sit
//    on several sheets; Revit's one-sheet-per-view rule is not copied, since
//    it is what forces Revit users to duplicate views. A part of a plan is a
//    callout, so a viewport has no crop of its own.
//  - Sheet annotations (`sheet.annotations`, text and lines) are in paper
//    mm, not model metres. That is what keeps them on this sheet only.

import { nid } from "./model.js";

/** ISO paper sizes in mm, landscape (width is always the long edge - every
 * TSP sheet size in the brief prints landscape). */
export const PAPER_SIZES = {
  A0: { w: 1189, h: 841 },
  A1: { w: 841, h: 594 },
  A2: { w: 594, h: 420 },
  A3: { w: 420, h: 297 },
  A4: { w: 297, h: 210 },
};

export const SHEET_SIZES = Object.keys(PAPER_SIZES);

/** Common SA architectural drawing scales (the N in 1:N), smallest first so
 * `recommendedScale` can walk up until the plan fits. */
export const STANDARD_SCALES = [1, 2, 5, 10, 20, 25, 50, 75, 100, 125, 200, 250, 500, 1000];

const BORDER_MM = 10;
// Right-hand strip on the reference sheet (branding/Bos sheet reference
// example.pdf): the firm letterhead starts about 116 mm in from the right
// edge, and 10 mm of that is this file's paper border.
const TITLE_BLOCK_WIDTH_MM = 106;

/** Firm letterhead, copyright and disclaimer, copied from the reference
 * sheet's right-hand block. The same text on every sheet. Project lines
 * (name, description, number, who drew it) are not in here. */
export const TITLE_BLOCK_NOTICE = {
  website: "www.thestudiopractice.com",
  firm: "THE STUDIO PRACTICE",
  address: [
    "108 Boardwalk Boulevard",
    "Boardwalk Office Park, Block 13",
    "Faerie Glen, Pretoria",
  ],
  contact: [
    "Cell: 079 529 88 33",
    "Email: admin@thestudiopractice.com",
    "Registration No: ST 2413",
  ],
  copyrightTitle: "COPYRIGHT NOTICE",
  copyright: [
    "This drawing is copyright protected. You may use, display, print and reproduce this drawing only for use on the project as described in the title block of this drawing. This drawing stays the property of TSP and no parts of this drawing may be reproduced for any other reason as described above without the prior written permission of the copyright owner. Such permission, if granted, is subject to a fee depending on the nature of the use.",
    "All rights in terms of Section 12 (7) of the South African Copyright Act.",
    "Requests and inquiries regarding reproduction should be addressed to the Copyright Owner.",
  ],
  disclaimerTitle: "DISCLAIMER NOTE",
  disclaimer: [
    "In no event shall TSP be liable to any one for special, collateral, incidental, or consequencial damages in connection with or arising out of the use of this drawing. This drawing is intended as a general referance source, accuracy, currency, completeness and relevance for your purpose, and you should obtain any appropriate profesional advice relevant to the particular circumstances to this project.",
    "You are encourage to contact the author of this drawing if you have any questions regarding information here on.",
    "TSP reserves the right to revise this drawing as it deems fit. You are encouraged to contact the author of this drawing to check if this represents the latest revision.",
  ],
};

/** Labelled rows under the drawing title, in the order the reference sheet
 * prints them. `key` matches `titleBlockFields()`. */
export const FIELD_ROWS = [
  { key: "jobNumber", label: "Project number" },
  { key: "dateYear", label: "Date" },
  { key: "dateStamp", label: "Date" },
  { key: "drawnBy", label: "Drawn by" },
  { key: "checkedBy", label: "Checked by" },
  { key: "scale", label: "Scale" },
];

export function ensureSheets(doc) {
  if (!Array.isArray(doc.sheets)) doc.sheets = [];
  return doc.sheets;
}

function nextSheetNumber(sheets) {
  return `A-${100 + sheets.length}`;
}

/** `size` must be one of `SHEET_SIZES`; anything else is refused rather than
 * silently falling back, the same "never a plausible default" rule the SKU
 * pack applies to compliance facts. */
export function createSheet(doc, { size = "A1", name, number, level = null } = {}) {
  if (!PAPER_SIZES[size]) return { ok: false, reason: `unknown paper size "${size}"` };
  const sheets = ensureSheets(doc);
  const sheet = {
    id: nid("sh"),
    size,
    name: name || `Sheet ${sheets.length + 1}`,
    number: number || nextSheetNumber(sheets),
    drawingTitle: name || `Sheet ${sheets.length + 1}`,
    date: new Date().toISOString().slice(0, 10),
    drawnBy: "",
    checkedBy: "",
    viewports: [newViewport({ kind: "plan" }, { level })],
    annotations: [],
    revisions: [],
  };
  sheets.push(sheet);
  return { ok: true, sheet };
}

// --- viewports -----------------------------------------------------------

/** Space kept around a view's drawn extent inside its viewport, in paper mm,
 * so room tags and dimension text at the edge are not clipped. */
export const VIEWPORT_MARGIN_MM = 6;

function newViewport(view, { level = null, scale = null, x = null, y = null } = {}) {
  return { id: nid("vp"), view: normaliseView(view), level: level || null, scale: scale || null, x, y };
}

/**
 * A sheet's placed views. A sheet saved before viewports existed had one
 * `view` + `planLevel` + `scaleOverride`; it is read as one viewport in the
 * middle of the drawable area and the old fields are dropped.
 * `level` is the storey a plan or callout draws (null: every storey).
 * `scale` null is auto-fit to the whole drawable area. `x`/`y` null is the
 * middle of the drawable area.
 */
export function ensureViewports(sheet) {
  if (!sheet) return [];
  if (!Array.isArray(sheet.viewports)) {
    sheet.viewports = [newViewport(sheet.view, { level: sheet.planLevel, scale: sheet.scaleOverride })];
  }
  delete sheet.view;
  delete sheet.planLevel;
  delete sheet.scaleOverride;
  return sheet.viewports;
}

export function addViewport(sheet, view, options = {}) {
  if (!sheet) return null;
  const vp = newViewport(view, options);
  ensureViewports(sheet).push(vp);
  return vp;
}

export function removeViewport(sheet, viewportId) {
  const vps = ensureViewports(sheet);
  const idx = vps.findIndex((v) => v.id === viewportId);
  if (idx < 0) return false;
  vps.splice(idx, 1);
  return true;
}

export function viewportById(sheet, viewportId) {
  return ensureViewports(sheet).find((v) => v.id === viewportId) || null;
}

/** Centre of the drawable area in paper mm, measured from the paper's top-left. */
export function drawableCentreMm(sheet) {
  const { w, h } = drawableAreaMm(sheet);
  return { x: BORDER_MM + w / 2, y: BORDER_MM + h / 2 };
}

export function viewportCentreMm(sheet, vp) {
  const mid = drawableCentreMm(sheet);
  return { x: Number.isFinite(vp?.x) ? vp.x : mid.x, y: Number.isFinite(vp?.y) ? vp.y : mid.y };
}

/** Paper size of a viewport in mm, from its view extent in metres at 1:n. */
export function viewportSizeMm(extentMeters, scaleN) {
  if (!(extentMeters?.w > 0) || !(extentMeters?.h > 0) || !(scaleN > 0)) return null;
  return {
    w: (extentMeters.w * 1000) / scaleN + VIEWPORT_MARGIN_MM * 2,
    h: (extentMeters.h * 1000) / scaleN + VIEWPORT_MARGIN_MM * 2,
  };
}

/** The viewport's own scale, else the view's preferred one (a callout's
 * blow-up), else the largest standard scale at which the view and its
 * margin fit the whole drawable area. */
export function viewportScale(sheet, vp, extentMeters, preferredScale) {
  if (vp?.scale) return vp.scale;
  if (preferredScale) return preferredScale;
  const { w, h } = drawableAreaMm(sheet);
  const pw = w - VIEWPORT_MARGIN_MM * 2;
  const ph = h - VIEWPORT_MARGIN_MM * 2;
  const ew = extentMeters?.w;
  const eh = extentMeters?.h;
  if (!(ew > 0) || !(eh > 0) || !(pw > 0) || !(ph > 0)) return STANDARD_SCALES[STANDARD_SCALES.length - 1];
  for (const n of STANDARD_SCALES) {
    if ((ew * 1000) / n <= pw && (eh * 1000) / n <= ph) return n;
  }
  return STANDARD_SCALES[STANDARD_SCALES.length - 1];
}

/**
 * Where a new viewport of `size` (mm) goes: the first spot, scanning the
 * drawable area left to right and top to bottom, that overlaps none of
 * `taken` (boxes `{x, y, w, h}` in mm, x/y their top-left). The middle of
 * the drawable area when nothing is free - the user drags it from there.
 */
export function freeSpotMm(sheet, size, taken = []) {
  const area = drawableAreaMm(sheet);
  const mid = drawableCentreMm(sheet);
  if (!size || size.w > area.w || size.h > area.h) return mid;
  const gap = 5;
  const step = 5;
  const clash = (x, y) => taken.some((b) => x < b.x + b.w + gap && x + size.w + gap > b.x && y < b.y + b.h + gap && y + size.h + gap > b.y);
  for (let y = BORDER_MM; y + size.h <= BORDER_MM + area.h; y += step) {
    for (let x = BORDER_MM; x + size.w <= BORDER_MM + area.w; x += step) {
      if (!clash(x, y)) return { x: x + size.w / 2, y: y + size.h / 2 };
    }
  }
  return mid;
}

/** What the title block's Scale row prints for a sheet's viewports: their
 * one scale when they share it, "As indicated" when they differ — the
 * wording on the reference sheet, which carries a plan and two sections. */
export function sheetScaleText(scales) {
  const distinct = [...new Set((scales || []).filter((n) => Number.isFinite(n) && n > 0))];
  if (!distinct.length) return "—";
  return distinct.length === 1 ? formatScale(distinct[0]) : "As indicated";
}

// --- sheet annotations (paper mm) ----------------------------------------

export const SHEET_TEXT_MM = 3.5;

export function ensureAnnotations(sheet) {
  if (!sheet) return [];
  if (!Array.isArray(sheet.annotations)) sheet.annotations = [];
  return sheet.annotations;
}

export function addSheetText(sheet, { x, y, text, size = SHEET_TEXT_MM }) {
  const body = String(text ?? "").trim();
  if (!sheet || !body || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const note = { id: nid("sa"), kind: "text", x, y, text: body, size };
  ensureAnnotations(sheet).push(note);
  return note;
}

export function addSheetLine(sheet, { x1, y1, x2, y2 }) {
  if (!sheet || ![x1, y1, x2, y2].every(Number.isFinite)) return null;
  if (Math.hypot(x2 - x1, y2 - y1) < 1) return null;
  const line = { id: nid("sa"), kind: "line", x1, y1, x2, y2 };
  ensureAnnotations(sheet).push(line);
  return line;
}

export function removeSheetAnnotation(sheet, id) {
  const list = ensureAnnotations(sheet);
  const idx = list.findIndex((a) => a.id === id);
  if (idx < 0) return false;
  list.splice(idx, 1);
  return true;
}

export function removeSheet(doc, sheetId) {
  const sheets = ensureSheets(doc);
  const idx = sheets.findIndex((s) => s.id === sheetId);
  if (idx < 0) return false;
  sheets.splice(idx, 1);
  return true;
}

export function sheetById(doc, sheetId) {
  return ensureSheets(doc).find((s) => s.id === sheetId) || null;
}

/**
 * The sheet's chosen viewport content: the plan (default), a named section
 * from `doc.sections`, a named elevation from `doc.elevations`, or a named
 * callout from `doc.callouts`. Falls back to plan if the referenced view no
 * longer exists, rather than drafting a blank viewport for a deleted view -
 * the same "unknown is never a plausible default" rule applied to a
 * viewport instead of a SKU.
 */
export function resolveView(doc, view) {
  if (view?.kind === "section" && view.sectionId && (doc?.sections || []).some((s) => s.id === view.sectionId)) {
    return view;
  }
  if (view?.kind === "elevation" && view.elevationId && (doc?.elevations || []).some((e) => e.id === view.elevationId)) {
    return view;
  }
  if (view?.kind === "callout" && view.calloutId && (doc?.callouts || []).some((c) => c.id === view.calloutId)) {
    return view;
  }
  return { kind: "plan" };
}

export function normaliseView(view) {
  if (view?.kind === "section" && view.sectionId) return { kind: "section", sectionId: view.sectionId };
  if (view?.kind === "elevation" && view.elevationId) return { kind: "elevation", elevationId: view.elevationId };
  if (view?.kind === "callout" && view.calloutId) return { kind: "callout", calloutId: view.calloutId };
  return { kind: "plan" };
}

/** The first viewport's view. */
export function sheetView(doc, sheet) {
  return resolveView(doc, ensureViewports(sheet)[0]?.view);
}

/** Point the first viewport at `view`, adding one if the sheet has none. */
export function setSheetView(sheet, view) {
  if (!sheet) return;
  const first = ensureViewports(sheet)[0];
  if (first) first.view = normaliseView(view);
  else addViewport(sheet, view);
}

/** A, B, ... Z, AA, AB, ... - a revision letter is issued once and never
 * reused, so the sequence is purely a function of how many exist already. */
export function revisionLetter(index) {
  let n = index;
  let out = "";
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

export function addRevision(sheet, { description = "", by = "" } = {}) {
  if (!sheet) return null;
  if (!Array.isArray(sheet.revisions)) sheet.revisions = [];
  const rev = {
    rev: revisionLetter(sheet.revisions.length),
    date: new Date().toISOString().slice(0, 10),
    description,
    by,
  };
  sheet.revisions.push(rev);
  return rev;
}

export function latestRevision(sheet) {
  const revs = sheet?.revisions || [];
  return revs.length ? revs[revs.length - 1].rev : "-";
}

export function paperSizeMm(size) {
  return PAPER_SIZES[size] || PAPER_SIZES.A1;
}

/** The area left for the drawing once the border and title block strip are
 * removed, in mm. */
export function drawableAreaMm(sheet) {
  const { w, h } = paperSizeMm(sheet?.size);
  return {
    w: Math.max(0, w - BORDER_MM * 2 - TITLE_BLOCK_WIDTH_MM),
    h: Math.max(0, h - BORDER_MM * 2),
  };
}

/**
 * The largest standard scale (smallest N in 1:N) whose drawn plan extent
 * fits inside the sheet's drawable area, so a 30 x 18 m plan lands on an A3
 * sheet at 1:125 rather than the drawer having to guess and re-guess. Falls
 * back to the most zoomed-out standard scale if even that does not fit,
 * rather than refusing to produce a sheet - an oversized plan still prints,
 * just at a scale that needs saying out loud in review.
 */
export function recommendedScale(sheet, planExtentMeters) {
  const { w: pw, h: ph } = drawableAreaMm(sheet);
  const ew = planExtentMeters?.w;
  const eh = planExtentMeters?.h;
  if (!(ew > 0) || !(eh > 0) || !(pw > 0) || !(ph > 0)) return STANDARD_SCALES[STANDARD_SCALES.length - 1];
  for (const n of STANDARD_SCALES) {
    const drawnW = (ew * 1000) / n;
    const drawnH = (eh * 1000) / n;
    if (drawnW <= pw && drawnH <= ph) return n;
  }
  return STANDARD_SCALES[STANDARD_SCALES.length - 1];
}

/** A sheet's scale is whatever the firm set explicitly on the sheet itself,
 * otherwise `preferredScale` if the view being drawn names one - currently
 * only a callout does, via its own `scale` (the detail's blow-up factor,
 * which exists precisely to beat what "fits" would otherwise compute) -
 * otherwise the auto-fit recommendation for what is actually drawn. */
export function sheetScale(sheet, planExtentMeters, preferredScale) {
  return sheet?.scaleOverride || preferredScale || recommendedScale(sheet, planExtentMeters);
}

/**
 * The sketch forms that belong to one storey. `level` null keeps everything,
 * which is the unsplit sheet. A room's sketch id is the room id, not its
 * floor-finish row, so rooms are matched from `payload.rooms` and everything
 * else from the instance that carries the same element id.
 */
export function planFormsForLevel(payload, level) {
  const forms = payload?.sketchForms || [];
  if (!level) return forms;
  const ids = new Set();
  for (const room of payload?.rooms || []) if (room.level === level) ids.add(room.id);
  for (const row of payload?.instances || []) {
    if (row.level === level && row.elementId) ids.add(row.elementId);
  }
  return forms.filter((form) => ids.has(form.elementId));
}

/** Round bar length, in metres, that prints between 20 mm and 55 mm at 1:n. */
export function scaleBarMetres(scaleN) {
  const n = Number(scaleN);
  if (!(n > 0)) return null;
  const lengths = [1, 2, 5, 10, 20, 50, 100, 200];
  let pick = null;
  for (const metres of lengths) {
    const mm = (metres * 1000) / n;
    if (mm >= 20 && mm <= 55) pick = metres;
  }
  return pick || lengths[0];
}

export function formatScale(n) {
  return Number.isFinite(n) ? `1:${n}` : "—";
}

/** `2026-12-04` → year `2026` and stamp `2026/12/04`. Anything else is unknown. */
export function sheetDateParts(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  if (!match) return { year: "—", stamp: "—" };
  return { year: match[1], stamp: `${match[1]}/${match[2]}/${match[3]}` };
}

/**
 * Compile everything the title block prints, from what the document and pack
 * already know. An unavailable fact (job number, drawn by) prints as an
 * em-dash rather than a guess - SCHEMA.md's "unknown is never a plausible
 * default" rule, applied to the title block instead of a SKU.
 */
export function titleBlockFields(doc, pack, sheet, planExtentMeters, preferredScale) {
  const site = doc?.site || {};
  const scale = sheetScale(sheet, planExtentMeters, preferredScale);
  const dates = sheetDateParts(sheet?.date);
  const info = doc?.projectInfo || {};
  return {
    // The job's own name, never the pack's: the pack is the firm's template,
    // and printing "TSP standard pack" where the project name belongs is a
    // plausible default rather than a fact.
    projectName: doc?.name || "—",
    // The line under the project name on the reference sheet ("PROPOSED
    // RESIDENCE"). Blank stays blank: an em-dash between the name and the
    // drawing title would read as a title.
    description: info.description || "",
    jobNumber: info.jobNumber || "—",
    clientName: info.clientName || "—",
    drawingTitle: sheet.drawingTitle || sheet.name || "—",
    erf: [site.erfNumber ? `Erf ${site.erfNumber}` : null, pack?.locale?.municipality]
      .filter(Boolean).join(", ") || "—",
    scale: formatScale(scale),
    date: sheet?.date || "—",
    dateYear: dates.year,
    dateStamp: dates.stamp,
    revision: latestRevision(sheet),
    revisions: (sheet?.revisions || []).map((rev) => ({
      rev: rev.rev,
      description: rev.description || "",
      date: sheetDateParts(rev.date).stamp,
    })),
    sheetNumber: sheet.number || "—",
    drawnBy: sheet.drawnBy || "—",
    checkedBy: sheet.checkedBy || "—",
    notice: TITLE_BLOCK_NOTICE,
  };
}

/** Geometry only (mm), so ui.js's canvas draw and any future export can share
 * one layout without re-deriving it. */
export function titleBlockLayout(size) {
  const { w, h } = paperSizeMm(size);
  return {
    paper: { w, h },
    border: BORDER_MM,
    titleBlockWidth: TITLE_BLOCK_WIDTH_MM,
    rows: FIELD_ROWS,
  };
}
