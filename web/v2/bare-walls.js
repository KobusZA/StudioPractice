// Bare walls. A wall type is the masonry alone, 110 or 220 mm, drawn and
// measured at that thickness. Plaster is a finish on the faces (finish-model.js
// puts it on both by default), never part of a type: the firm does not want a
// type per combination of wall and finish.
//
// The template (the Revit export) still names its types "(plaster)" and states
// the overall thickness, core plus 10 mm each side. `bareWallSku` turns those
// into bare types when the pack is built, and `bareWallId` moves a saved job's
// references over when it loads. Pure: no pack or document is read here.

/** Template and boundary walls that were renamed when plaster left the type. */
export const BARE_WALL_IDS = {
  TSP_WAL_MASONARY_WALL_110MM_PLASTER: "TSP_WAL_MASONARY_WALL_110MM",
  TSP_WAL_MASONARY_WALL_220MM_PLASTER: "TSP_WAL_MASONARY_WALL_220MM",
  TSP_WAL_POOL_MASONRY_WALL_220MM_PLAS: "TSP_WAL_POOL_MASONRY_WALL_220MM",
  TSP_BND_BRICK_220_PLASTER_1800: "TSP_BND_BRICK_220_1800",
};

/** The bare type a saved wall type id moves to. Any other id stays as it is. */
export function bareWallId(id) {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(BARE_WALL_IDS, id) ? BARE_WALL_IDS[id] : id;
}

/**
 * True when a wall of this type takes the default plaster on both faces: a
 * masonry type that states its core, or an older type flagged plastered. A
 * type that states neither (a precast panel, face brick) is left bare.
 * Geometry may be in metres or millimetres; only its sign matters here.
 */
export function takesDefaultPlaster(sku) {
  if (!sku) return false;
  return sku.compliance?.plastered === true || sku.geometry?.coreThickness > 0;
}

const PLASTER_NAME = /\s*\((?:with\s+)?plaster(?:ed)?\)/i;

/**
 * A template wall type as a bare type, in the millimetres the pack file states.
 * - a masonry wall that states its core: drawn at the core, no "(plaster)" in
 *   the name or id, and flagged not plastered;
 * - a foundation wall named "(plaster)": the same, at the core its name states
 *   (the 220 the firm gave for every foundation wall).
 * Anything else comes back as it is, so running it twice changes nothing.
 */
export function bareWallSku(sku) {
  if (!sku || typeof sku !== "object") return sku;
  const g = sku.geometry || {};

  if (sku.category === "wall" && g.coreThickness > 0 && sku.compliance?.plastered === true) {
    return {
      ...sku,
      id: bareWallId(sku.id) !== sku.id ? bareWallId(sku.id) : sku.id.replace(/_PLAS(?:TER)?$/, ""),
      name: String(sku.name || "").replace(PLASTER_NAME, "").trim(),
      geometry: { ...g, thickness: g.coreThickness },
      compliance: { ...sku.compliance, plastered: false },
    };
  }

  if (sku.category === "foundation" && PLASTER_NAME.test(sku.name || "")) {
    const core = /(?<![\d.])(110|220)\s*(?:mm)?(?![\d])/i.exec(sku.name)?.[1];
    if (!core) return sku;
    const mm = Number(core);
    return {
      ...sku,
      name: sku.name.replace(PLASTER_NAME, "").trim(),
      geometry: { ...g, thickness: mm, ...(g.width > 0 ? { width: mm } : {}) },
    };
  }

  return sku;
}
