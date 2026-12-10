// Document model for the v2 core.
//
// The important change from v1: a room's shape is an abstraction, not a rect.
// v1 stored `room.rect` and every consumer read `.rect.w * .rect.h`, so
// supporting an L-shaped room meant touching every consumer. Here consumers call
// roomPolygon(room) and the shape kind is free to evolve from "rect" to "rects"
// to "poly" without another rewrite. The week-1 UI only emits "rect" and
// "rects"; the rest of the stack already handles "poly".

import {
  EPS,
  GRID,
  area as polyArea,
  centroid as polyCentroid,
  normalizeWinding,
  perimeter as polyPerimeter,
  pointInPoly,
  rectPoly,
  roundGrid,
  simplify,
  unionRectsOuter,
} from "./geom.js";
import { bareWallId } from "./bare-walls.js";
import {
  normalizeFinishPresets,
  normalizeFinishProducts,
  normalizeFinishRegions,
  normalizeFinishRuns,
  normalizeFinishSettings,
  normalizeRoomFinishes,
} from "./finish-data.js";
import { normalizeMaterialSettings } from "./materials.js";
import { knownConvention } from "./region.js";
import { cleanLineArc, knownLineArrow, knownLineStyle } from "./line-styles.js";
import { cleanDimensionText, normalizeNotes, normalizeTextStyles } from "./notes.js";
import { normalizeSatelliteUnderlay } from "./satellite.js";
import { normalizeSheetSet } from "./sheet-set.js";
import { expandServiceRefs, normalizeServices } from "./service-model.js";
import { normalizeWallArc, normalizeWallLocation } from "./click-draw.js";

export const DOC_SCHEMA = "sp.doc/2";
export const DOC_STORE_KEY = "sp-planner-document-v2";

export const ENTITY_KINDS = [
  "room",
  "segment",
  "slab",
  "roof",
  "opening",
  "item",
  "figure",
  "beam",
  "stair",
  "line",
  "separation",
  "region",
  "revisionCloud",
  "note",
  // 2.5D services (service-model.js). A network is not selectable - it is a
  // grouping, not a thing on the plan - so only nodes and edges have refs.
  "serviceNode",
  "serviceEdge",
];

/**
 * Document > Annotate > Line: one ribbon button over one object shape - a
 * level-scoped line segment with no SKU, since a line is a mark, not a
 * catalog item. How it looks is its `style` (line-styles.js). Its `kind` is
 * the Export to CAD tick on the tab, the same distinction Revit's Model Line
 * vs Detail Line draws: a model line is a modelled fact (it ghosts to a
 * neighbouring level the way a wall/beam does, and is what a DXF/IFC export
 * hands a receiving Revit user), an annotation line is a drafting mark on
 * this drawing only (it does not ghost - see ui.js's drawPlanLevel - and is
 * never exported as if it were part of the building). Both print on a
 * sheet. Neither compiles into
 * a 3D face or a schedule row: a Revit model line is a flat sketch line on
 * its work plane too, not a solid, so `compile.js` never reads `doc.lines`.
 * The DXF and IFC exports do write model lines (a receiving Revit user can
 * trace them). Annotation lines stay out of both files.
 */
export const LINE_KINDS = ["model", "annotation"];

/**
 * Room use vocabulary. `sansClass` is the regulation's own category, which is
 * what the rule pack keys its thresholds off. Deliberately no areas or heights
 * here: those are regulation values and belong in the rule pack, not the model.
 */
export const ROOM_USES = [
  { id: "bedroom", label: "Bedroom", sansClass: "bedroom" },
  { id: "living", label: "Living room", sansClass: "habitable" },
  { id: "dining", label: "Dining room", sansClass: "habitable" },
  { id: "kitchen", label: "Kitchen", sansClass: "kitchen" },
  { id: "study", label: "Study", sansClass: "habitable" },
  { id: "family", label: "Family room", sansClass: "habitable" },
  { id: "bathroom", label: "Bathroom", sansClass: "bathroom" },
  { id: "shower", label: "Shower room", sansClass: "bathroom" },
  { id: "wc", label: "Toilet", sansClass: "toilet" },
  { id: "laundry", label: "Laundry", sansClass: "laundry" },
  { id: "scullery", label: "Scullery", sansClass: "scullery" },
  { id: "passage", label: "Passage", sansClass: "passage" },
  { id: "entrance", label: "Entrance hall", sansClass: "passage" },
  { id: "garage", label: "Garage", sansClass: "garage" },
  { id: "store", label: "Store", sansClass: "store" },
  { id: "patio", label: "Patio", sansClass: "outdoor" },
  { id: "other", label: "Other", sansClass: "other" },
];

export function roomUse(id) {
  return ROOM_USES.find((u) => u.id === id) || ROOM_USES[ROOM_USES.length - 1];
}

/**
 * The words drawn in a room. A known use replaces the placeholder name, so a
 * study reads "Study" rather than "Room" with Study underneath. A name the
 * user typed stays, and the use sits under it when the two differ.
 */
export function roomTagLines(room) {
  const useKnown = Boolean(room?.use && room.use !== "other");
  const useLabel = useKnown ? roomUse(room.use).label : "";
  const raw = String(room?.name || "").trim();
  const custom = raw && raw.toLowerCase() !== "room" ? raw : "";
  const title = custom || useLabel || "Room";
  const subtitle = useLabel && useLabel.toLowerCase() !== title.toLowerCase() ? useLabel : "";
  return { title, subtitle };
}

/**
 * The level an object belongs to, falling back to the pack's default. Every
 * shaped and drawn object carries `level` once placed by the current UI, but
 * migrated v1 documents and anything created before levels existed do not, and
 * `null` must resolve to something rather than vanish from every view.
 */
export function effectiveLevel(obj, pack) {
  return obj?.level || pack?.system?.defaultLevel || null;
}

export function emptyDoc() {
  return {
    schema: DOC_SCHEMA,
    // Stable drawing id, generated here rather than by the server, so a
    // document has an identity before it has ever been written anywhere.
    id: nid("doc"),
    // The job name the builder typed. `null`, never "Untitled Project": an
    // unnamed job prints an em-dash on the title block rather than a guess.
    name: null,
    packId: null,
    site: null,
    rooms: [],
    segments: [],
    slabs: [],
    roofs: [],
    openings: [],
    items: [],
    // People and cars for scale. Not compiled, not counted.
    figures: [],
    beams: [],
    stairs: [],
    // Document > Annotate > Line - see LINE_KINDS above for why one array
    // serves both kinds.
    lines: [],
    // Build > Rooms > Separate. A line that bounds a room where there is
    // no wall. Not a model line (it is not part of the building export) and
    // not an annotation line (the room outline follows it).
    separations: [],
    // Document > Annotate > Fill. A filled patch on the drawing. `convention`
    // is one of region.js's fills; null draws an outline only.
    regions: [],
    // Document > Annotate > Dimensions. A placed string, not a scratch
    // measurement: it stays on its level's plan and prints on that level's sheet.
    dimensions: [],
    // Document > Annotate > Text (notes.js). The user's own words on this
    // level's plan; `textStyles` holds the styles the job added beyond the
    // built-in and pack ones.
    notes: [],
    textStyles: [],
    // 2.5D service routing - see service-model.js. Normalised, not nested:
    // a route that rises through three storeys is one network whose nodes
    // carry their own level, not three per-level copies.
    serviceNetworks: [],
    serviceNodes: [],
    serviceEdges: [],
    groups: [],
    sheets: [],
    // Named section cuts (section.js's `createSection`). Every use of the
    // Section tool saves one here, the same as Revit saving a view the
    // moment it is drawn - see section.js's header comment. `sheets.js`'s
    // `sheetView()` can point a sheet's viewport at one of these instead of
    // only ever the plan.
    sections: [],
    // Named elevations (elevation.js's `createElevation`) - the same
    // permanence rule as `sections` above, one compass direction per saved
    // view rather than a scratch value the Elevation tool throws away.
    elevations: [],
    // Named callouts (callout.js's `createCallout`) - a boxed detail crop of
    // the plan, not a third projection direction: a section and an
    // elevation both extrude a new orthographic view out of the plan, so
    // they share one u/v projection, but a callout crops the plan's own x/y
    // at a larger scale, the way Revit's callout bubble references "the same
    // drawing, blown up." Same permanence rule as `sections`/`elevations`:
    // dropping the crop box always saves a named view.
    callouts: [],
    // Document > Annotate > Revision cloud (revision.js's
    // `createRevisionCloud`) - a scalloped marker on the plan, always saved
    // unlinked (`sheetId`/`rev` both null) and pointed at a sheet's
    // already-issued revision letter as a separate, later step
    // (`linkRevisionCloud`). Not folded into `sections`/`elevations`/
    // `callouts` above: those are each a sheet's whole viewport, while a
    // cloud is an annotation drawn on top of whichever viewport a sheet
    // already shows.
    revisionClouds: [],
    // Job number, client name, and the description that prints under the
    // project name on every sheet. Doc-level, not per-sheet - one job has
    // one job number - and never merged into the pack, because the pack is
    // the firm's template and these are the client's own facts
    // (PHILOSOPHY.md's "unknown is never a plausible default", applied to
    // the project, not a SKU).
    projectInfo: { jobNumber: null, clientName: null, description: null },
    // How many of the template's storeys above the ground floor the job
    // shows - see add-level.js. Never every storey the template happens to
    // define, even on a four-level pack.
    floorsRevealed: 0,
    // "pending" on a newly minted job: add-level.js's applyStartingLevels
    // gives it L0 and L1 once the template is loaded, then marks it "done".
    levelsStart: "pending",
    // Floor build-up on the ground storey, mm of screed and finish above the
    // slab top (the level line). Null is not stated: the finished floor is then
    // taken at the slab top, and Check says so.
    floorBuildUp: null,
    // Level ids the job has marked as open, with no ceiling plan.
    levelsWithoutCeiling: [],
    // Ceiling height typed in the Levels panel, metres, per level id. Laid
    // over the template the same way a sheet's ceiling heights are.
    ceilingHeights: {},
    // "slab" once the level line is the top of the structural slab. A file
    // without it was saved when the line was the finished floor; slab-datum.js
    // moves it over once on load.
    levelDatum: "slab",
    // Foundation walls drawn under ground storey masonry walls. False turns
    // them off for the job; a wall's own `foundation` flag still wins.
    foundationWalls: true,
    // The type those foundation walls take. Null follows the template's. A
    // wall's own `foundationSku` still wins.
    foundationWallSku: null,
    // Millimetres the foundation wall sits off the wall centreline. Null is
    // centred. Positive is to the left, walking from the wall's start to its end.
    foundationOffset: null,
    // Storeys this document added beyond the ones the template names - see
    // level-view.js's insertLevel(). Kept on the document, never merged into
    // the pack, because the pack is regenerated from the template.
    levels: [],
    // Per-job elevation overrides, { [levelId]: metres } - level-view.js's
    // applyLevelElevations(). Empty means the template/inserted values stand.
    levelElevations: {},
    // Per-job display names for template levels, { [levelId]: name }.
    // A level this document inserted is renamed on its own `levels` entry.
    // The id never changes. Empty means the template name stands.
    levelNames: {},
    // Finishes (finish-model.js). Products the job uses, drawn runs on wall
    // faces, floor regions, saved room-finish presets, and two job settings.
    finishProducts: [],
    finishRuns: [],
    finishRegions: [],
    finishPresets: [],
    finishSettings: normalizeFinishSettings(null),
    // Material takeoff choices for this job (materials.js): which published
    // source, which brick, concrete strength per type, waste. All unstated
    // until the job states them.
    materialSettings: normalizeMaterialSettings(null),
  };
}

export function nid(prefix) {
  return `${prefix}${Math.random().toString(36).slice(2, 8)}`;
}

// --- shapes ---------------------------------------------------------------

export function rectShape(x, y, w, h) {
  return { kind: "rect", x, y, w, h };
}

export function rectsShape(rects) {
  return { kind: "rects", rects };
}

export function polyShape(points) {
  return { kind: "poly", points };
}

/** A rect or rects shape as an editable polygon, so corners can be dragged. */
export function shapeAsPoly(shape) {
  if (!shape) return null;
  if (shape.kind === "poly") return shape;
  const points = shapePolygon(shape);
  return points.length >= 3 ? polyShape(points) : null;
}

/** Resolve any shape kind to a simplified, CCW-wound polygon. */
export function shapePolygon(shape) {
  if (!shape) return [];
  if (shape.kind === "rect") {
    return rectPoly(shape.x, shape.y, shape.w, shape.h);
  }
  if (shape.kind === "rects") {
    const ring = unionRectsOuter(shape.rects || []);
    return ring.length >= 3 ? ring : [];
  }
  if (shape.kind === "poly") {
    const clean = simplify(shape.points || []);
    return clean.length >= 3 ? normalizeWinding(clean) : [];
  }
  return [];
}

export function roomPolygon(room) {
  return shapePolygon(room?.shape);
}

/** Room sides with their own foundation choice. Empty and junk are dropped. */
function foundationEdgesOf(room) {
  const raw = room?.foundationEdges;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const edges = {};
  for (const [key, value] of Object.entries(raw)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || typeof value !== "boolean") continue;
    edges[index] = value;
  }
  return Object.keys(edges).length ? { foundationEdges: edges } : {};
}

/** Room sides with their own foundation offset, in millimetres. 0 is kept:
 * it centres that side when the job's offset is not zero. */
function foundationOffsetsOf(room) {
  const raw = room?.foundationOffsets;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const offsets = {};
  for (const [key, value] of Object.entries(raw)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || typeof value !== "number" || !Number.isFinite(value)) continue;
    offsets[index] = value;
  }
  return Object.keys(offsets).length ? { foundationOffsets: offsets } : {};
}

/** Room sides with their own foundation wall type. Empty and junk are dropped. */
function foundationSkusOf(room) {
  const raw = room?.foundationSkus;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const skus = {};
  for (const [key, value] of Object.entries(raw)) {
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || typeof value !== "string" || !value) continue;
    skus[index] = value;
  }
  return Object.keys(skus).length ? { foundationSkus: skus } : {};
}

export function shapeRects(shape) {
  if (!shape) return [];
  if (shape.kind === "rect") return [{ x: shape.x, y: shape.y, w: shape.w, h: shape.h }];
  if (shape.kind === "rects") return shape.rects || [];
  return [];
}

/**
 * Translate a shape by (dx, dy). `grid` is the rounding step; pass a falsy
 * value (e.g. when a caller has already resolved an exact snapped position)
 * to translate without re-rounding.
 */
export function translateShape(shape, dx, dy, grid = GRID) {
  if (!shape) return shape;
  const snap = (n) => (grid ? roundGrid(n, grid) : n);
  if (shape.kind === "rect") {
    return { ...shape, x: snap(shape.x + dx), y: snap(shape.y + dy) };
  }
  if (shape.kind === "rects") {
    return {
      ...shape,
      rects: (shape.rects || []).map((r) => ({
        ...r,
        x: snap(r.x + dx),
        y: snap(r.y + dy),
      })),
    };
  }
  if (shape.kind === "poly") {
    return {
      ...shape,
      points: (shape.points || []).map(([x, y]) => [snap(x + dx), snap(y + dy)]),
    };
  }
  return shape;
}

// --- room measures --------------------------------------------------------

export function roomArea(room) {
  return polyArea(roomPolygon(room));
}

export function roomPerimeter(room) {
  return polyPerimeter(roomPolygon(room));
}

export function roomCentroid(room) {
  return polyCentroid(roomPolygon(room));
}

/**
 * Minimum plan dimension, for the SANS 10400-C "no dimension less than 2 m" test.
 *
 * Where the shape is built from rects (which is everything the week-1 UI can
 * draw) this is the narrowest leg, which is exactly what the regulation means.
 * For a free polygon it falls back to the minimum width of the convex hull,
 * which is an upper bound on concave shapes: the rule pack must treat that case
 * as advisory until the inscribed-width algorithm lands.
 */
export function roomMinDimension(room) {
  const rects = shapeRects(room?.shape);
  if (rects.length) {
    return Math.min(...rects.map((r) => Math.min(r.w, r.h)));
  }
  const poly = roomPolygon(room);
  if (poly.length < 3) return 0;
  return hullMinWidth(poly);
}

export function roomMinDimensionIsExact(room) {
  return shapeRects(room?.shape).length > 0;
}

function convexHull(points) {
  const pts = points.slice().sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function hullMinWidth(poly) {
  const hull = convexHull(poly);
  if (hull.length < 3) return 0;
  let best = Infinity;
  for (let i = 0; i < hull.length; i += 1) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    let maxD = 0;
    for (const p of hull) {
      maxD = Math.max(maxD, Math.abs((p[0] - a[0]) * nx + (p[1] - a[1]) * ny));
    }
    best = Math.min(best, maxD);
  }
  return best === Infinity ? 0 : best;
}

// --- refs and selection ---------------------------------------------------

const KIND_TO_ARRAY = {
  room: "rooms",
  segment: "segments",
  slab: "slabs",
  roof: "roofs",
  opening: "openings",
  item: "items",
  figure: "figures",
  beam: "beams",
  stair: "stairs",
  line: "lines",
  separation: "separations",
  region: "regions",
  revisionCloud: "revisionClouds",
  dimension: "dimensions",
  note: "notes",
  serviceNode: "serviceNodes",
  serviceEdge: "serviceEdges",
  // A floor finish region is not an entity of its own on the plan (it is never
  // in ENTITY_KINDS, so select-all, groups and the marquee never see it); it is
  // addressable by ref only so a move can carry it with the floor it is on.
  finishRegion: "finishRegions",
};

export function collectionFor(doc, kind) {
  const key = KIND_TO_ARRAY[kind];
  if (!key) return null;
  if (!Array.isArray(doc[key])) doc[key] = [];
  return doc[key];
}

export function selKey(ref) {
  return `${ref.kind}:${ref.id}`;
}

export function sameRef(a, b) {
  return Boolean(a && b && a.kind === b.kind && a.id === b.id);
}

export function uniqueRefs(refs) {
  const seen = new Set();
  const out = [];
  for (const ref of refs || []) {
    if (!ref?.kind || ref.id == null) continue;
    const key = selKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: ref.kind, id: ref.id });
  }
  return out;
}

export function objectByRef(doc, ref) {
  const list = ref ? collectionFor(doc, ref.kind) : null;
  return list?.find((row) => row.id === ref.id) || null;
}

// --- floor finish regions ---------------------------------------------------
//
// A region (tiles, waterproofing, screed...) is a polygon laid on a floor. It is
// stored on `doc.finishRegions` with the floor it belongs to (`slabId`, and/or
// `roomId`), and it must travel with that floor: moving, rotating, mirroring,
// copying or deleting the slab does the same to its regions.

function centreOfPoly(poly) {
  const n = poly.length || 1;
  return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
}

/** The slab a region sits on: the one it names, else the one holding its centre. */
export function finishRegionSlab(doc, region) {
  const named = region.slabId ? (doc.slabs || []).find((s) => s.id === region.slabId) : null;
  if (named) return named;
  const poly = shapePolygon(region.shape);
  if (poly.length < 3) return null;
  const [cx, cy] = centreOfPoly(poly);
  return (doc.slabs || []).find((slab) => {
    if (region.level && slab.level && region.level !== slab.level) return false;
    const sp = shapePolygon(slab.shape);
    return sp.length >= 3 && pointInPoly(cx, cy, sp);
  }) || null;
}

/**
 * The outline a region is drawn and measured with. A "whole floor" region has
 * no outline of its own: it is its slab's, so reshaping the floor reshapes it.
 */
export function finishRegionPolygon(doc, region) {
  if (region?.whole) {
    const slab = (doc.slabs || []).find((s) => s.id === region.slabId);
    if (slab) {
      const poly = shapePolygon(slab.shape);
      if (poly.length >= 3) return poly;
    }
  }
  return shapePolygon(region?.shape);
}

/** Regions that follow a slab or a room when it is moved, turned, copied or deleted. */
export function hostedFinishRegions(doc, ref) {
  if (!ref || !Array.isArray(doc.finishRegions) || !doc.finishRegions.length) return [];
  if (ref.kind === "slab") {
    return doc.finishRegions.filter((r) => finishRegionSlab(doc, r)?.id === ref.id);
  }
  // A room only hosts regions that were drawn on the room and sit on no slab.
  if (ref.kind === "room") {
    return doc.finishRegions.filter((r) => r.roomId === ref.id && !r.slabId && !finishRegionSlab(doc, r));
  }
  return [];
}

/**
 * The floor or room is about to change level. Its finishes go with it.
 * Call this before the host's own level changes: a region with no slab id is
 * found by sitting inside the slab, and that match requires the same level.
 */
export function carryFinishRegionsToLevel(doc, ref, level) {
  if (level == null) return [];
  const regions = hostedFinishRegions(doc, ref);
  for (const region of regions) region.level = level;
  return regions;
}

/** Hosted regions of every ref, each once, and never one that is itself in `refs`. */
export function hostedFinishRegionsOf(doc, refs) {
  const seen = new Set();
  const out = [];
  for (const ref of refs || []) {
    for (const region of hostedFinishRegions(doc, ref)) {
      if (seen.has(region.id)) continue;
      seen.add(region.id);
      out.push(region);
    }
  }
  return out;
}

export function allRefs(doc) {
  return ENTITY_KINDS.flatMap((kind) => (collectionFor(doc, kind) || [])
    .map((row) => ({ kind, id: row.id })));
}

// --- base attach ----------------------------------------------------------

/**
 * Kinds that can attach, and be attached to. Drawn linear objects only: a
 * person placed them directly and they have one top surface to sit on. Rooms'
 * derived shared walls are not doc entities at all, and the shaped kinds have
 * no equivalent of the x1/y1/x2/y2 shape the resolution arithmetic assumes.
 */
export const ATTACHABLE_KINDS = new Set(["segment", "beam"]);

/**
 * Resolve `obj.baseAttach` to the object whose top it sits on.
 *
 * `reason` says why there is no live target, and each caller words it for
 * itself rather than sharing one generic message:
 *   "none"    - not attached; the level datum is the answer, exactly as before
 *   "missing" - the target was deleted, or was never an attachable kind
 *   "cycle"   - the chain leads back to `obj`
 *   "chained" - the target is itself attached; one hop only, for now
 */
export function resolveBaseAttach(doc, obj) {
  const ref = obj?.baseAttach;
  if (!ref?.kind || ref.id == null) return { ok: false, reason: "none", ref: null, target: null };
  if (!ATTACHABLE_KINDS.has(ref.kind)) return { ok: false, reason: "missing", ref, target: null };
  const target = objectByRef(doc, ref);
  if (!target) return { ok: false, reason: "missing", ref, target: null };
  if (target.id === obj.id) return { ok: false, reason: "cycle", ref, target };
  if (target.baseAttach) {
    return { ok: false, reason: attachChainReaches(doc, target, obj) ? "cycle" : "chained", ref, target };
  }
  return { ok: true, reason: null, ref, target };
}

/**
 * Does the attach chain starting at `from` arrive at `obj`? Walks with a seen
 * set, so a chain that loops among other objects terminates as well - the
 * one-hop cap is a rule about what may be written, not something the resolver
 * is allowed to assume it will find.
 *
 * Matched on `id`, not object identity: compile.js resolves attach against
 * *derived* wall rows, which carry the drawn segment's id but are not the same
 * object as the segment in the document.
 */
export function attachChainReaches(doc, from, obj) {
  const seen = new Set();
  let cur = from;
  while (cur) {
    if (cur.id === obj?.id) return true;
    const ref = cur.baseAttach;
    if (!ref?.kind || ref.id == null) return false;
    const key = selKey(ref);
    if (seen.has(key)) return false;
    seen.add(key);
    cur = objectByRef(doc, ref);
  }
  return false;
}

// --- store ----------------------------------------------------------------

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Holds the document plus editing state. v1 kept all of this in module globals,
 * which made it impossible to test compile without a DOM. Here it is a plain
 * object so tests construct one directly.
 */
export class PlanStore {
  /**
   * `sink` is where the document is written and read - a `DocSync` in the app,
   * anything with `save(doc)` and `load()` in a test. It replaced a raw
   * `storage` because a save can fail and the failure has to be reported, which
   * is sync.js's job, not this class's.
   */
  constructor(doc = emptyDoc(), { sink = null, undoLimit = 60 } = {}) {
    this.doc = doc;
    this.sink = sink;
    this.undoLimit = undoLimit;
    this.undoStack = [];
    this.redoStack = [];
    this.historyNotice = null;
    this.selected = [];
    this.primary = null;
  }

  /**
   * Snapshot the document and selection before an edit. `label` is the name
   * of the edit that follows, shown in the history list. A new edit drops
   * any steps that had been undone.
   */
  pushUndo(label = "Edit", { pending = false } = {}) {
    // A press may become a drag. Until it does, the snapshot stays off the
    // list and does not discard steps that were undone.
    if (pending) {
      if (this.undoStack.at(-1)?.pending) this.undoStack.pop();
      const entry = this.#historyEntry(label);
      entry.pending = true;
      this.undoStack.push(entry);
      return;
    }
    if (this.undoStack.at(-1)?.pending) this.commitPending();
    this.#cutHistoryTail();
    this.undoStack.push(this.#historyEntry(label));
    this.#trimHistory();
  }

  /** The press turned into an edit. The row may join the list. */
  commitPending() {
    const entry = this.undoStack.at(-1);
    if (!entry?.pending) return false;
    delete entry.pending;
    this.#cutHistoryTail();
    this.#trimHistory();
    return true;
  }

  #cutHistoryTail() {
    if (!this.redoStack.length) return;
    const n = this.redoStack.length;
    this.redoStack = [];
    this.historyNotice = n === 1 ? "Removed 1 later step." : `Removed ${n} later steps.`;
  }

  #trimHistory() {
    while (this.undoStack.filter((entry) => !entry.pending).length > this.undoLimit) {
      const index = this.undoStack.findIndex((entry) => !entry.pending);
      if (index < 0) break;
      this.undoStack.splice(index, 1);
      if (!this.historyNotice) this.historyNotice = "Earlier steps dropped.";
    }
  }

  canUndo() {
    return this.undoStack.some((entry) => !entry.pending);
  }

  #historyEntry(label) {
    return {
      label: label || "Edit",
      doc: clone(this.doc),
      selected: clone(this.selected || []),
      primary: this.primary ? clone(this.primary) : null,
    };
  }

  #restoreEntry(entry) {
    this.doc = entry.doc;
    this.setSelection(entry.selected || [], entry.primary);
  }

  /** One step back. The step stays on the redo stack, marked removed in the list. */
  undo() {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    // A press that has not become an edit is not a step. Put the drawing
    // back and leave the list alone.
    if (entry.pending) {
      this.#restoreEntry(entry);
      this.persist();
      return true;
    }
    this.redoStack.push({
      label: entry.label,
      doc: this.doc,
      selected: clone(this.selected || []),
      primary: this.primary ? clone(this.primary) : null,
    });
    this.#restoreEntry(entry);
    this.persist();
    return true;
  }

  /** One step forward. Does not drop the other undone steps. */
  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    this.undoStack.push({
      label: entry.label,
      doc: this.doc,
      selected: clone(this.selected || []),
      primary: this.primary ? clone(this.primary) : null,
    });
    if (this.undoStack.length > this.undoLimit) this.undoStack.shift();
    this.#restoreEntry(entry);
    this.persist();
    return true;
  }

  /**
   * Discard the speculative snapshot from a gesture that never became an edit.
   * `restore` puts that snapshot back. Nothing is added to the redo stack.
   */
  dropUndo({ restore = false, pendingOnly = false } = {}) {
    const entry = this.undoStack.at(-1);
    if (!entry) return false;
    if (pendingOnly && !entry.pending) return false;
    this.undoStack.pop();
    if (restore) this.#restoreEntry(entry);
    return true;
  }

  clearHistory() {
    this.undoStack = [];
    this.redoStack = [];
    this.historyNotice = null;
  }

  /** The status line reads a branch-cut or a dropped old step once. */
  takeHistoryNotice() {
    const notice = this.historyNotice;
    this.historyNotice = null;
    return notice;
  }

  persist() {
    this.sink?.save(this.doc);
  }

  load() {
    if (!this.sink) return false;
    try {
      const raw = this.sink.load();
      if (!raw) return false;
      this.doc = normalizeDoc(raw);
      this.pruneGroups();
      return true;
    } catch {
      this.doc = emptyDoc();
      return false;
    }
  }

  // selection ------------------------------------------------------------
  exists(ref) {
    return Boolean(objectByRef(this.doc, ref));
  }

  isSelected(kind, id) {
    return this.selected.some((row) => row.kind === kind && row.id === id);
  }

  setSelection(refs, primary = null) {
    this.selected = uniqueRefs(refs).filter((ref) => this.exists(ref));
    if (primary && this.selected.some((row) => sameRef(row, primary))) {
      this.primary = { kind: primary.kind, id: primary.id };
    } else {
      this.primary = this.selected[0] || null;
    }
  }

  clearSelection() {
    this.selected = [];
    this.primary = null;
  }

  selectOne(ref, expandGroup = true) {
    if (!ref) {
      this.clearSelection();
      return;
    }
    this.setSelection(expandGroup ? this.expandWithGroups([ref]) : [ref], ref);
  }

  toggleRefs(refs, primary) {
    const batch = uniqueRefs(refs).filter((ref) => this.exists(ref));
    if (!batch.length) return;
    const allOn = batch.every((row) => this.isSelected(row.kind, row.id));
    if (allOn) {
      const drop = new Set(batch.map(selKey));
      const next = this.selected.filter((row) => !drop.has(selKey(row)));
      const keep = primary && next.some((row) => sameRef(row, primary)) ? primary : null;
      this.setSelection(next, keep);
      return;
    }
    this.setSelection([...this.selected, ...batch], primary || batch[0]);
  }

  selectAll() {
    this.setSelection(allRefs(this.doc));
  }

  // groups ---------------------------------------------------------------
  groups() {
    if (!Array.isArray(this.doc.groups)) this.doc.groups = [];
    return this.doc.groups;
  }

  groupForRef(ref) {
    return this.groups().find((g) => (g.members || []).some((m) => sameRef(m, ref))) || null;
  }

  expandWithGroups(refs) {
    const out = [];
    for (const ref of refs || []) {
      const group = this.groupForRef(ref);
      if (group) out.push(...(group.members || []));
      else out.push(ref);
    }
    return uniqueRefs(out).filter((ref) => this.exists(ref));
  }

  pruneGroups() {
    this.doc.groups = this.groups()
      .map((g) => ({ ...g, members: uniqueRefs(g.members || []).filter((ref) => this.exists(ref)) }))
      .filter((g) => g.members.length >= 2);
  }

  ungroupRefs(refs) {
    const drop = new Set(uniqueRefs(refs).map(selKey));
    this.doc.groups = this.groups()
      .map((g) => ({ ...g, members: (g.members || []).filter((m) => !drop.has(selKey(m))) }))
      .filter((g) => g.members.length >= 2);
  }

  groupSelection(label = "Grouped") {
    const members = uniqueRefs(this.selected).filter((ref) => this.exists(ref));
    if (members.length < 2) return false;
    this.pushUndo(label);
    this.ungroupRefs(members);
    this.groups().push({
      id: nid("g"),
      name: `Group ${this.groups().length + 1}`,
      members,
    });
    this.setSelection(members, this.primary);
    this.persist();
    return true;
  }

  ungroupSelection(label = "Ungrouped") {
    const refs = this.selected.length ? this.selected : (this.primary ? [this.primary] : []);
    if (!refs.some((ref) => this.groupForRef(ref))) return false;
    this.pushUndo(label);
    this.ungroupRefs(refs);
    this.persist();
    return true;
  }

  // moving ---------------------------------------------------------------
  snapshotMoveTargets(refs) {
    const snaps = [];
    // A service edge moves its two nodes and a node moves its whole riser
    // column, so a riser is never left standing in two places.
    const moving = expandServiceRefs(this.doc, uniqueRefs(refs));
    // A floor's finish regions (tiles, waterproofing) travel with it.
    const carried = hostedFinishRegionsOf(this.doc, moving)
      .map((r) => ({ kind: "finishRegion", id: r.id }));
    // A floor point travels with its slab. A wall plug does not: its station
    // on the wall is what moves it, and a free drag would pull it off.
    const seen = new Set([...moving, ...carried].map((r) => `${r.kind}:${r.id}`));
    const carriedSockets = [];
    for (const ref of moving) {
      if (ref.kind !== "slab") continue;
      for (const item of this.doc.items || []) {
        if (item.host !== "slab" || item.slabId !== ref.id) continue;
        const key = `item:${item.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        carriedSockets.push({ kind: "item", id: item.id });
      }
    }
    for (const ref of [...moving, ...carried, ...carriedSockets]) {
      const obj = objectByRef(this.doc, ref);
      if (!obj) continue;
      if (obj.shape) snaps.push({
        ref,
        shape: clone(obj.shape),
        base: obj.base ? clone(obj.base) : null,
        seed: obj.seed ? clone(obj.seed) : null,
        cuts: Array.isArray(obj.cuts) ? clone(obj.cuts) : null,
      });
      else if (obj.x1 !== undefined) {
        snaps.push({ ref, x1: obj.x1, y1: obj.y1, x2: obj.x2, y2: obj.y2 });
      } else if (obj.x !== undefined) {
        snaps.push({ ref, x: obj.x, y: obj.y, leader: obj.leader ? { ...obj.leader } : null });
      } else if (obj.rect && Number.isFinite(obj.rect.minX)) {
        snaps.push({ ref, rect: clone(obj.rect) });
      }
    }
    return snaps;
  }

  /**
   * `grid` is the rounding step applied to the new positions. Pass a falsy
   * value to skip rounding entirely - used when the caller (the UI's
   * endpoint-snap logic) has already resolved dx/dy to land exactly on
   * another object's point, where rounding to the grid would undo the snap.
   */
  applyMoveSnapshot(snaps, dx, dy, grid = GRID) {
    const snapVal = (n) => (grid ? roundGrid(n, grid) : n);
    for (const snap of snaps) {
      const obj = objectByRef(this.doc, snap.ref);
      if (!obj) continue;
      if (snap.shape) {
        obj.shape = translateShape(snap.shape, dx, dy, grid);
        if (snap.base) obj.base = translateShape(snap.base, dx, dy, grid);
        if (snap.seed) obj.seed = { x: snapVal(snap.seed.x + dx), y: snapVal(snap.seed.y + dy) };
        if (Array.isArray(snap.cuts)) {
          obj.cuts = snap.cuts.map((cut) => ({
            ...cut,
            shape: cut?.shape ? translateShape(cut.shape, dx, dy, grid) : cut?.shape,
          }));
        }
      } else if (snap.x1 !== undefined) {
        obj.x1 = snapVal(snap.x1 + dx);
        obj.y1 = snapVal(snap.y1 + dy);
        obj.x2 = snapVal(snap.x2 + dx);
        obj.y2 = snapVal(snap.y2 + dy);
      } else if (snap.rect) {
        obj.rect = {
          minX: snapVal(snap.rect.minX + dx),
          minY: snapVal(snap.rect.minY + dy),
          maxX: snapVal(snap.rect.maxX + dx),
          maxY: snapVal(snap.rect.maxY + dy),
        };
      } else {
        obj.x = snapVal(snap.x + dx);
        obj.y = snapVal(snap.y + dy);
        if (snap.leader) obj.leader = { x: snapVal(snap.leader.x + dx), y: snapVal(snap.leader.y + dy) };
      }
    }
  }

  /** Rooms, walls, slabs and roofs: the Existing / Proposed legend.
   * Any mark on the plan, including services, is hasPlanDrawing().
   * For "is this job worth keeping" use hasJobContent(). */
  hasContent() {
    return Boolean(this.doc.rooms.length || this.doc.segments.length
      || this.doc.slabs.length || this.doc.roofs.length);
  }
}

/** Marks that show on the plan but do not turn on the Existing / Proposed
 * legend. Rooms, walls, slabs and roofs are covered by hasContent(). */
const PLAN_MARK_ARRAYS = [
  "openings",
  "items",
  "figures",
  "beams",
  "stairs",
  "lines",
  "separations",
  "regions",
  "finishRegions",
  "dimensions",
  "notes",
  "serviceNodes",
  "serviceEdges",
  "revisionClouds",
];

/**
 * Whether the plan canvas has something drawn on it. Broader than
 * hasContent() on purpose: a route, a door cut into an underlay, or a
 * property line is a drawing, and the centred "Nothing drawn" hint should
 * go away. It does not include a bare site record (that can exist just to
 * hold an erf number) or a service network with no nodes.
 */
export function hasPlanDrawing(doc) {
  if (!doc || typeof doc !== "object") return false;
  if (doc.rooms?.length || doc.segments?.length || doc.slabs?.length || doc.roofs?.length) return true;
  if (PLAN_MARK_ARRAYS.some((key) => Array.isArray(doc[key]) && doc[key].length > 0)) return true;
  if (doc.site?.propertyLine || doc.site?.buildingLine) return true;
  return false;
}

/** Every array whose contents are work someone did. */
const JOB_CONTENT_ARRAYS = [
  "rooms",
  "segments",
  "slabs",
  "roofs",
  "openings",
  "items",
  "figures",
  "beams",
  "stairs",
  "lines",
  "separations",
  "regions",
  "finishRegions",
  "finishRuns",
  "finishProducts",
  "dimensions",
  "notes",
  "serviceNetworks",
  "serviceNodes",
  "serviceEdges",
  "sheets",
  "levels",
  "revisionClouds",
];

/**
 * Whether a document holds work worth listing and worth importing. Broader
 * than hasContent() on purpose: a job that is so far only a site boundary, or
 * only openings cut into a scanned underlay, is a real job, and treating it as
 * empty is how it gets thrown away.
 *
 * `packId` is deliberately not content - it is set for every document the
 * moment a pack loads, so counting it would make every empty document look used.
 */
export function hasJobContent(doc) {
  if (!doc || typeof doc !== "object") return false;
  if (JOB_CONTENT_ARRAYS.some((key) => Array.isArray(doc[key]) && doc[key].length > 0)) return true;
  if (doc.site) return true;
  if (doc.underlay) return true;
  if (Number.isInteger(doc.floorsRevealed) && doc.floorsRevealed > 0) return true;
  return false;
}

// --- normalisation and v1 migration --------------------------------------

/** Accept a v1 or v2 document and return a valid v2 document. */
/**
 * A scan or photo that has a stored file. Without that id the pixels were
 * never kept, and a placement alone would come back as an empty sheet, so
 * those older underlays are still dropped.
 */
function normalizeFileUnderlay(raw) {
  if (!raw || typeof raw !== "object" || raw.source) return null;
  if (typeof raw.assetId !== "string" || !raw.assetId) return null;
  const finite = (v) => typeof v === "number" && Number.isFinite(v);
  if (![raw.x, raw.y, raw.metresPerPixel, raw.pixelWidth, raw.pixelHeight].every(finite)) return null;
  if (raw.metresPerPixel <= 0 || raw.pixelWidth <= 0 || raw.pixelHeight <= 0) return null;
  return {
    name: typeof raw.name === "string" && raw.name ? raw.name : "underlay",
    assetId: raw.assetId,
    pixelWidth: raw.pixelWidth,
    pixelHeight: raw.pixelHeight,
    x: raw.x,
    y: raw.y,
    metresPerPixel: raw.metresPerPixel,
    opacity: finite(raw.opacity) ? Math.min(1, Math.max(0, raw.opacity)) : 0.55,
    rotation: finite(raw.rotation) ? raw.rotation : 0,
    hidden: Boolean(raw.hidden),
    calibrated: Boolean(raw.calibrated),
    ...(raw.pinned ? { pinned: true } : {}),
  };
}

/** A poly outline worth keeping. Anything else is dropped rather than half-stored. */
function polyField(shape) {
  const points = shape?.kind === "poly" && Array.isArray(shape.points) ? shape.points : null;
  if (!points || points.length < 3) return null;
  const clean = [];
  for (const p of points) {
    const x = Number(p?.[0]);
    const y = Number(p?.[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    clean.push([x, y]);
  }
  return { kind: "poly", points: clean };
}

/**
 * Anchors, overhang and plate height. A roof saved with no `base` keeps none
 * of them: its outline is already the edge. `offset` of 0 is left off the
 * record; readers treat a missing plate as the level.
 */
function roofBearingFields(roof) {
  const offset = Number(roof?.offset);
  const offsetField = Number.isFinite(offset) && offset !== 0 ? { offset } : {};
  const base = polyField(roof?.base);
  if (!base) return offsetField;
  const overhang = Number(roof.overhang);
  return {
    base,
    overhang: Number.isFinite(overhang) && overhang > 0 ? overhang : 0,
    ...offsetField,
  };
}

/**
 * A gable's ridge off the middle (mm from the low wall) and its second slope
 * (degrees). Both are optional; a bad value is dropped, so the roof falls back
 * to a centred ridge and one pitch.
 */
function roofGableFields(roof) {
  const ridge = Number(roof?.ridgeOffset);
  const second = Number(roof?.pitch2);
  return {
    ...(Number.isFinite(ridge) && ridge > 0 ? { ridgeOffset: ridge } : {}),
    ...(Number.isFinite(second) && second > 0 ? { pitch2: Math.min(60, Math.max(5, second)) } : {}),
  };
}

/** A slab or roof follows walls only when it was asked to, and the seed survived. */
function shapeLinkFields(row) {
  const seed = Number.isFinite(row?.seed?.x) && Number.isFinite(row?.seed?.y)
    ? { x: row.seed.x, y: row.seed.y }
    : null;
  const link = row?.link === "footprint" || row?.link === "room" ? row.link : null;
  const bound = row?.bound === true && Boolean(seed) && Boolean(link);
  return { bound, link: bound ? link : null, seed: bound ? seed : null };
}

export function normalizeDoc(raw) {
  const doc = emptyDoc();
  if (!raw || typeof raw !== "object") return doc;

  const isV1 = raw.schema !== DOC_SCHEMA;
  // Both identity keys are optional: every document written before they
  // existed still loads, and keeps the id this call invents for it from then on.
  if (typeof raw.id === "string" && raw.id) doc.id = raw.id;
  doc.name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : null;
  doc.packId = raw.packId ?? null;
  doc.site = raw.site ?? null;
  const underlay = normalizeSatelliteUnderlay(raw.underlay) || normalizeFileUnderlay(raw.underlay);
  if (underlay) doc.underlay = underlay;
  // A multi-page plan set: placements only, never bitmaps. Absent on older documents.
  const sheetSet = normalizeSheetSet(raw.sheetSet);
  if (sheetSet) doc.sheetSet = sheetSet;

  doc.rooms = (raw.rooms || []).map((room) => ({
    id: room.id || nid("r"),
    name: room.name || "Room",
    use: room.use || inferUseFromName(room.name),
    level: room.level || null,
    // A "(plaster)" wall type moves to its bare type; see bare-walls.js.
    wallSku: bareWallId(room.wallSku) || null,
    floorSku: room.floorSku || null,
    ceilingSku: room.ceilingSku || null,
    // This room's wall height in metres; null follows the wall type / level above.
    wallHeight: Number.isFinite(room.wallHeight) && room.wallHeight > 0 ? room.wallHeight : null,
    // Floor offset from the level, millimetres. Absent means on the level.
    ...(Number.isFinite(room.offset) && room.offset !== 0 ? { offset: room.offset } : {}),
    // Sides of this room that do not follow the job's foundation wall setting.
    // Keys are polygon edge indexes. Absent means every side follows the job.
    ...foundationEdgesOf(room),
    // Sides whose foundation wall is not the job's type, by edge index.
    ...foundationSkusOf(room),
    // Sides whose foundation wall is not on the job's offset, by edge index.
    ...foundationOffsetsOf(room),
    // Finish rules: what goes on this room's walls and floor.
    finishes: normalizeRoomFinishes(room.finishes),
    // A bound room keeps the point the user clicked inside the walls. Absent
    // on every room drawn before that, which must keep the polygon it stored.
    bound: room.bound === true,
    seed: Number.isFinite(room.seed?.x) && Number.isFinite(room.seed?.y)
      ? { x: room.seed.x, y: room.seed.y }
      : null,
    status: room.status === "existing" ? "existing" : "planned",
    shape: room.shape
      ? room.shape
      : rectShape(room.rect?.x ?? 0, room.rect?.y ?? 0, room.rect?.w ?? 1, room.rect?.h ?? 1),
  }));

  // v1 called drawn walls "traces".
  doc.segments = (raw.segments || raw.traces || []).map((seg) => {
    const location = normalizeWallLocation(seg.location);
    const arc = normalizeWallArc(seg.arc, seg.x1, seg.y1, seg.x2, seg.y2);
    const fillet = arc ? normalizeFilletLink(seg.fillet) : null;
    return {
      id: seg.id || nid("s"),
      // The line stored is the centreline, so a wall moved to a bare type
      // keeps it and loses its plaster thickness equally on both faces.
      sku: bareWallId(seg.sku),
      level: seg.level ?? null,
      x1: seg.x1,
      y1: seg.y1,
      x2: seg.x2,
      y2: seg.y2,
      status: seg.status === "existing" ? "existing" : "planned",
      top: seg.top === "level-above" ? "level-above" : null,
      // The level a tied top runs to; absent is the next storey up.
      ...(seg.top === "level-above" && typeof seg.topLevel === "string" && seg.topLevel ? { topLevel: seg.topLevel } : {}),
      // Metres above (or below) that level.
      ...(seg.top === "level-above" && Number.isFinite(seg.topOffset) && seg.topOffset !== 0 ? { topOffset: seg.topOffset } : {}),
      ...(typeof seg.foundation === "boolean" ? { foundation: seg.foundation } : {}),
      ...(typeof seg.foundationSku === "string" && seg.foundationSku ? { foundationSku: seg.foundationSku } : {}),
      ...(typeof seg.foundationOffset === "number" && Number.isFinite(seg.foundationOffset) ? { foundationOffset: seg.foundationOffset } : {}),
      ...(location === "exterior" || location === "interior" ? { location } : {}),
      ...(arc ? { arc } : {}),
      ...(fillet ? { fillet } : {}),
      ...baseAttachFields(seg),
    };
  });

  const mapShaped = (rows, prefix) => (rows || []).map((row) => ({
    ...row,
    id: row.id || nid(prefix),
    status: row.status === "existing" ? "existing" : "planned",
    shape: row.shape
      ? row.shape
      : rectShape(row.rect?.x ?? 0, row.rect?.y ?? 0, row.rect?.w ?? 1, row.rect?.h ?? 1),
  }));

  doc.slabs = mapShaped(raw.slabs, "sl").map((row) => {
    const next = { ...row, ...shapeLinkFields(row) };
    // Only an explicit true survives. Anything else is a floor on its storey.
    if (row.atEaves === true) next.atEaves = true;
    else delete next.atEaves;
    if (!(Number.isFinite(row.offset) && row.offset !== 0)) delete next.offset;
    return next;
  });
  doc.roofs = mapShaped(raw.roofs, "rf").map(({ ridgeOffset: _ridge, pitch2: _second, ...roof }) => ({
    ...roof,
    form: roof.form || "flat",
    pitch: Number.isFinite(roof.pitch) ? roof.pitch : 30,
    ridge: roof.ridge === "short" ? "short" : "long",
    ...shapeLinkFields(roof),
    ...roofBearingFields(roof),
    ...roofGableFields({ ridgeOffset: _ridge, pitch2: _second }),
  }));

  doc.openings = (raw.openings || []).map((o) => migrateOpening(o));
  doc.items = (raw.items || []).map((i) => ({ ...i, id: i.id || nid("i") }));
  doc.figures = (Array.isArray(raw.figures) ? raw.figures : [])
    .map((fig) => {
      if (fig?.kind !== "person" && fig?.kind !== "car") return null;
      if (!Number.isFinite(fig.x) || !Number.isFinite(fig.y)) return null;
      const rotation = Number(fig.rotation);
      return {
        id: fig.id || nid("f"),
        kind: fig.kind,
        level: fig.level || null,
        x: fig.x,
        y: fig.y,
        rotation: Number.isFinite(rotation) ? ((rotation % 360) + 360) % 360 : 0,
        // A scale mark, not existing or proposed work, so both plan filters keep it.
        status: "mixed",
      };
    })
    .filter(Boolean);
  doc.beams = (raw.beams || []).map((b) => ({ ...b, id: b.id || nid("b"), ...baseAttachFields(b) }));
  doc.stairs = (raw.stairs || []).map((s) => ({ ...s, id: s.id || nid("st") }));
  // A line with a missing endpoint or an unrecognised `kind` is dropped
  // rather than kept half-formed, the same rule every other malformed
  // object on this page follows - `LINE_KINDS.includes()` rather than
  // trusting whatever string was saved, since "model" vs "annotation" is
  // the one thing that decides whether this line is ever treated as a
  // modelled fact.
  const lineCoord = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  doc.lines = (Array.isArray(raw.lines) ? raw.lines : [])
    .map((l) => {
      const x1 = lineCoord(l?.x1);
      const y1 = lineCoord(l?.y1);
      const x2 = lineCoord(l?.x2);
      const y2 = lineCoord(l?.y2);
      if (!l?.id || [x1, y1, x2, y2].some((v) => v === null) || !LINE_KINDS.includes(l.kind)) return null;
      const style = knownLineStyle(l.style);
      const arrow = knownLineArrow(l.arrow);
      const arc = cleanLineArc(l.arc);
      return {
        id: l.id,
        kind: l.kind,
        level: l.level || null,
        x1, y1, x2, y2,
        status: l.status === "existing" ? "existing" : "planned",
        ...(style ? { style } : {}),
        ...(arrow ? { arrow } : {}),
        ...(arc ? { arc } : {}),
      };
    })
    .filter(Boolean);
  doc.separations = (Array.isArray(raw.separations) ? raw.separations : [])
    .map((l) => {
      const x1 = lineCoord(l?.x1);
      const y1 = lineCoord(l?.y1);
      const x2 = lineCoord(l?.x2);
      const y2 = lineCoord(l?.y2);
      if (!l?.id || [x1, y1, x2, y2].some((v) => v === null)) return null;
      return { id: l.id, separation: true, level: l.level || null, x1, y1, x2, y2, status: l.status === "existing" ? "existing" : "planned" };
    })
    .filter(Boolean);
  doc.regions = (Array.isArray(raw.regions) ? raw.regions : [])
    .map((r) => {
      const shape = r?.shape?.kind === "poly" || r?.shape?.kind === "rect" || r?.shape?.kind === "rects"
        ? r.shape
        : null;
      if (!r?.id || !shape) return null;
      const text = typeof r.text === "string" ? r.text.trim() : "";
      const textDx = typeof r.textDx === "number" && Number.isFinite(r.textDx) ? r.textDx : 0;
      const textDy = typeof r.textDy === "number" && Number.isFinite(r.textDy) ? r.textDy : 0;
      return {
        id: r.id,
        level: r.level || null,
        convention: knownConvention(r.convention),
        status: r.status === "existing" ? "existing" : "planned",
        shape,
        ...(text ? { text } : {}),
        ...(text && textDx ? { textDx } : {}),
        ...(text && textDy ? { textDy } : {}),
      };
    })
    .filter(Boolean);
  doc.dimensions = (Array.isArray(raw.dimensions) ? raw.dimensions : [])
    .map((d) => {
      const x1 = lineCoord(d?.x1);
      const y1 = lineCoord(d?.y1);
      const x2 = lineCoord(d?.x2);
      const y2 = lineCoord(d?.y2);
      if (!d?.id || [x1, y1, x2, y2].some((v) => v === null)) return null;
      if (Math.hypot(x2 - x1, y2 - y1) <= 0) return null;
      return { id: d.id, level: d.level || null, x1, y1, x2, y2, ...cleanDimensionText(d) };
    })
    .filter(Boolean);
  doc.notes = normalizeNotes(raw.notes);
  doc.textStyles = normalizeTextStyles(raw.textStyles);
  Object.assign(doc, normalizeServices(raw, { itemIds: new Set(doc.items.map((i) => i.id)) }));
  doc.groups = Array.isArray(raw.groups) ? raw.groups : [];
  doc.sheets = Array.isArray(raw.sheets) ? raw.sheets : [];
  // A malformed section (missing a cut vector, a non-finite length) is
  // dropped rather than kept half-formed - the same rule a room with no
  // shape follows above. 20 here mirrors section.js's `SECTION_FAR_M`
  // default; this file does not import that module to avoid a cycle
  // (section.js imports `nid` from here).
  const vec2 = (v) => (Array.isArray(v) && Number.isFinite(Number(v[0])) && Number.isFinite(Number(v[1]))
    ? [Number(v[0]), Number(v[1])]
    : null);
  doc.sections = (Array.isArray(raw.sections) ? raw.sections : [])
    .map((s) => {
      const origin = vec2(s?.cut?.origin);
      const along = vec2(s?.cut?.along);
      const look = vec2(s?.cut?.look);
      const length = Number(s?.cut?.length);
      if (!s?.id || !origin || !along || !look || !Number.isFinite(length) || length <= 0) return null;
      const far = Number(s.cut.far);
      const cut = { mode: "section", origin, along, look, length, far: far > 0 ? far : 20 };
      if (s.cut.cutOnly === true) cut.cutOnly = true;
      return {
        id: s.id,
        ...(Number.isInteger(s.number) && s.number > 0 ? { number: s.number } : {}),
        name: typeof s.name === "string" && s.name.trim() ? s.name.trim() : "Section",
        cut,
      };
    })
    .filter(Boolean);
  if (Number.isInteger(raw.sectionCount) && raw.sectionCount > 0) doc.sectionCount = raw.sectionCount;
  // Same drop-rather-than-half-load rule as `sections` above, checked
  // against `direction` instead of a positive `length`: an elevation has no
  // drawn length, so a malformed cut is one with a direction this file does
  // not recognise. Hardcoded rather than imported from elevation.js for the
  // same reason `sections` above does not import section.js - a cycle,
  // since elevation.js imports `nid` from here.
  const ELEVATION_DIRS = new Set(["N", "S", "E", "W"]);
  doc.elevations = (Array.isArray(raw.elevations) ? raw.elevations : [])
    .map((e) => {
      const origin = vec2(e?.cut?.origin);
      const along = vec2(e?.cut?.along);
      const look = vec2(e?.cut?.look);
      const direction = e?.cut?.direction;
      if (!e?.id || !origin || !along || !look || !ELEVATION_DIRS.has(direction)) return null;
      return {
        id: e.id,
        name: typeof e.name === "string" && e.name.trim() ? e.name.trim() : "Elevation",
        cut: { mode: "elevation", direction, label: e.cut.label || direction, origin, along, look, length: 0, far: 0 },
      };
    })
    .filter(Boolean);
  // Same drop-rather-than-half-load rule again, checked against a rectangle
  // instead of a cut vector: a callout with a missing corner or a rectangle
  // too small to be a real crop (rather than a mis-click) is dropped, not
  // kept half-formed. Not imported from callout.js for the same reason
  // `sections`/`elevations` are not - a cycle, since callout.js imports `nid`
  // from here. `0.5` mirrors callout.js's own `CALLOUT_MIN_SIZE_M`.
  const CALLOUT_MIN_SIZE_M = 0.5;
  const calloutNum = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  doc.callouts = (Array.isArray(raw.callouts) ? raw.callouts : [])
    .map((c) => {
      const minX = calloutNum(c?.rect?.minX);
      const minY = calloutNum(c?.rect?.minY);
      const maxX = calloutNum(c?.rect?.maxX);
      const maxY = calloutNum(c?.rect?.maxY);
      if (!c?.id || [minX, minY, maxX, maxY].some((v) => v === null)) return null;
      if (maxX - minX < CALLOUT_MIN_SIZE_M || maxY - minY < CALLOUT_MIN_SIZE_M) return null;
      const scale = Number(c.scale);
      return {
        id: c.id,
        name: typeof c.name === "string" && c.name.trim() ? c.name.trim() : "Callout",
        rect: { minX, minY, maxX, maxY },
        scale: Number.isFinite(scale) && scale > 0 ? scale : null,
        level: typeof c.level === "string" && c.level.trim() ? c.level.trim() : null,
      };
    })
    .filter(Boolean);
  // Same drop-rather-than-half-load rule again, checked against a rectangle
  // instead of a cut vector, mirroring the `callouts` block above - not
  // imported from revision.js for the same reason (a cycle: revision.js
  // imports `nid` from here). A cloud's link is re-validated against the
  // sheets already parsed above rather than trusted verbatim: a `sheetId`
  // that no longer exists, or a `rev` letter that sheet never issued, is
  // dropped back to "unlinked" rather than kept - the same "unknown is
  // never a plausible default" rule applied to a link instead of a fact.
  // `0.3` mirrors revision.js's own `REVISION_CLOUD_MIN_SIZE_M`.
  const REVISION_CLOUD_MIN_SIZE_M = 0.3;
  doc.revisionClouds = (Array.isArray(raw.revisionClouds) ? raw.revisionClouds : [])
    .map((c) => {
      const minX = calloutNum(c?.rect?.minX);
      const minY = calloutNum(c?.rect?.minY);
      const maxX = calloutNum(c?.rect?.maxX);
      const maxY = calloutNum(c?.rect?.maxY);
      if (!c?.id || [minX, minY, maxX, maxY].some((v) => v === null)) return null;
      if (maxX - minX < REVISION_CLOUD_MIN_SIZE_M || maxY - minY < REVISION_CLOUD_MIN_SIZE_M) return null;
      const sheet = doc.sheets.find((s) => s.id === c.sheetId);
      const linked = sheet && typeof c.rev === "string"
        && (sheet.revisions || []).some((r) => r.rev === c.rev);
      return {
        id: c.id,
        level: c.level || null,
        rect: { minX, minY, maxX, maxY },
        note: typeof c.note === "string" ? c.note : "",
        sheetId: linked ? c.sheetId : null,
        rev: linked ? c.rev : null,
      };
    })
    .filter(Boolean);
  // Trimmed to a non-empty string or null, the same rule `doc.name` follows:
  // "" and "  " both mean "not supplied", not a fact worth printing.
  const infoStr = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
  doc.projectInfo = {
    jobNumber: infoStr(raw.projectInfo?.jobNumber),
    clientName: infoStr(raw.projectInfo?.clientName),
    description: infoStr(raw.projectInfo?.description),
  };
  doc.floorsRevealed = Number.isInteger(raw.floorsRevealed) && raw.floorsRevealed >= 0 ? raw.floorsRevealed : 0;
  // Millimetres of finish above the slab top on the ground storey. Null is not stated.
  doc.floorBuildUp = Number.isFinite(raw.floorBuildUp) && raw.floorBuildUp >= 0 ? raw.floorBuildUp : null;
  doc.levelsWithoutCeiling = Array.isArray(raw.levelsWithoutCeiling)
    ? raw.levelsWithoutCeiling.filter((id) => typeof id === "string" && id)
    : [];
  doc.ceilingHeights = {};
  if (raw.ceilingHeights && typeof raw.ceilingHeights === "object") {
    for (const [k, v] of Object.entries(raw.ceilingHeights)) {
      if (typeof v === "number" && v > 0 && v < 20) doc.ceilingHeights[k] = v;
    }
  }
  // Kept as read: absent means an old file, which slab-datum.js converts.
  doc.levelDatum = raw.levelDatum === "slab" ? "slab" : null;
  // Absent on every job minted before starting levels; those keep their stack.
  doc.levelsStart = raw.levelsStart === "pending" || raw.levelsStart === "done" ? raw.levelsStart : null;
  doc.foundationWalls = raw.foundationWalls !== false;
  doc.foundationWallSku = typeof raw.foundationWallSku === "string" && raw.foundationWallSku ? raw.foundationWallSku : null;
  doc.foundationOffset = typeof raw.foundationOffset === "number" && Number.isFinite(raw.foundationOffset) && raw.foundationOffset !== 0
    ? raw.foundationOffset
    : null;
  // `num` rather than `Number(x)`: null and "" both coerce to 0, which would
  // silently turn an unstated floor-to-ceiling into a floor-to-ceiling of zero.
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  doc.levels = (Array.isArray(raw.levels) ? raw.levels : [])
    .filter((l) => l && l.id && num(l.elevation) !== null)
    .map((l) => ({
      id: l.id,
      name: l.name || l.id,
      elevation: num(l.elevation),
      floorToFloor: num(l.floorToFloor),
      floorToCeiling: num(l.floorToCeiling),
      userSupplied: true,
      ...(l.kind === "reference" ? { kind: "reference" } : {}),
      ...(typeof l.parentId === "string" && l.parentId && l.kind !== "reference" ? { parentId: l.parentId } : {}),
    }));

  doc.levelElevations = {};
  if (raw.levelElevations && typeof raw.levelElevations === "object") {
    for (const [k, v] of Object.entries(raw.levelElevations)) if (num(v) !== null) doc.levelElevations[k] = v;
  }

  doc.levelNames = {};
  if (raw.levelNames && typeof raw.levelNames === "object") {
    for (const [k, v] of Object.entries(raw.levelNames)) {
      if (typeof v === "string" && v.trim()) doc.levelNames[k] = v.trim();
    }
  }

  doc.finishProducts = normalizeFinishProducts(raw.finishProducts);
  doc.finishRuns = normalizeFinishRuns(raw.finishRuns);
  doc.finishRegions = normalizeFinishRegions(raw.finishRegions);
  doc.finishPresets = normalizeFinishPresets(raw.finishPresets);
  doc.finishSettings = normalizeFinishSettings(raw.finishSettings);
  doc.materialSettings = normalizeMaterialSettings(raw.materialSettings);

  if (isV1) doc.migratedFrom = raw.schema || "sp.doc/1";
  return doc;
}

/**
 * The two straight walls a fillet arc was made between. `a` meets the arc's
 * first end and `b` its second. Anything malformed is dropped, and the arc
 * stays a free arc.
 */
function normalizeFilletLink(raw) {
  const side = (row) => (row && typeof row.id === "string" && row.id && (row.end === 1 || row.end === 2)
    ? { id: row.id, end: row.end }
    : null);
  const a = side(raw?.a);
  const b = side(raw?.b);
  if (!a || !b || a.id === b.id) return null;
  return { a, b };
}

/**
 * The three attach-related keys every drawn wall and beam carries, made
 * explicit rather than absent so a document written before attach existed
 * states "not attached" instead of leaving the reader to infer it.
 *
 * `baseOffset` is how far above its level datum an unattached object sits, and
 * `height` is a per-object override of the SKU's height. Both exist for
 * Detach: Revit's Detach leaves a wall exactly where it is and only stops the
 * live link, so detach writes the currently resolved elevation and height into
 * these two rather than snapping the object back to the flat level datum.
 * `height: null` means "use the SKU's height", which is every object that has
 * never been attached.
 */
function baseAttachFields(row) {
  return {
    baseAttach: row?.baseAttach ?? null,
    baseOffset: Number.isFinite(row?.baseOffset) ? row.baseOffset : 0,
    height: Number.isFinite(row?.height) ? row.height : null,
  };
}

/**
 * v1 anchored openings to a compass edge of a rectangle. rectPoly() winds
 * counter-clockwise from the south-west corner, so the south and east edges run
 * in the same direction v1 used but north and west run backwards, and their `t`
 * has to be mirrored to keep an opening in the same physical place.
 */
const COMPASS_EDGES = {
  S: { edgeIndex: 0, flip: false },
  E: { edgeIndex: 1, flip: false },
  N: { edgeIndex: 2, flip: true },
  W: { edgeIndex: 3, flip: true },
};

export function migrateOpening(o) {
  const row = { ...o, id: o.id || nid("o") };
  if (row.edgeIndex === undefined && typeof row.edge === "string") {
    const map = COMPASS_EDGES[row.edge.toUpperCase()];
    if (map) {
      row.edgeIndex = map.edgeIndex;
      const t = Number(row.t);
      row.t = map.flip && Number.isFinite(t) ? 1 - t : t;
    }
    delete row.edge;
  }
  // Size overrides: metres, or null meaning "use the type's value".
  row.sill = Number.isFinite(row.sill) && row.sill >= 0 ? row.sill : null;
  row.width = Number.isFinite(row.width) && row.width > 0 ? row.width : null;
  row.height = Number.isFinite(row.height) && row.height > 0 ? row.height : null;
  // A missing rise is a semicircle. A stored rise may be taller than half the
  // current width; drawing caps it, and a later widening brings it back.
  row.rise = Number.isFinite(row.rise) && row.rise > 0 ? row.rise : null;
  // W1 / D3 (marks.js). Missing until the pack is known to say window or door.
  const mark = typeof row.mark === "string" ? row.mark.trim() : "";
  if (mark) row.mark = mark;
  else delete row.mark;
  return row;
}

function inferUseFromName(name) {
  const n = String(name || "").toLowerCase();
  const hit = ROOM_USES.find((u) => n.includes(u.id) || n.includes(u.label.toLowerCase()));
  return hit ? hit.id : "other";
}

export { polyArea, EPS };
