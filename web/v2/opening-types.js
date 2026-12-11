// Sized catalogue rows (Window-Fixed — 600 x 900mm, and the rest) are one type
// now. A drawing saved against the old id keeps the width, height and sill it
// was drawn at, and points at the size-free type.

const MM = 1000;

/** Old id → size-free type, and the millimetres that id drew. */
const SIZED_OPENING_TYPES = {
  TSP_WIN_2150_X_1500MM: { id: "TSP_WIN_CASEMENT_TRIPLE_SIDE_TRANSOM", width: 2150, height: 1500, sill: 900 },
  TSP_WIN_1650X_1650MM: { id: "TSP_WIN_FIXED", width: 1635, height: 1650, sill: 900 },
  TSP_WIN_600_X_900MM: { id: "TSP_WIN_FIXED", width: 600, height: 900, sill: 900 },
  TSP_WIN_900_X_1650MM: { id: "TSP_WIN_FIXED", width: 900, height: 1650, sill: 900 },
  TSP_WIN_900_X_900MM: { id: "TSP_WIN_FIXED", width: 900, height: 900, sill: 1200 },
  TSP_DOR_1800_X_2100MM: { id: "TSP_DOR_DOUBLE_SLIDING", width: 1800, height: 2100 },
  TSP_DOR_4800_X_2100MM: { id: "TSP_DOR_GARAGE_EMBOSSED_PANEL", width: 4800, height: 2100 },
  TSP_DOR_850_X_2100MM: { id: "TSP_DOR_INTERIOR_SINGLE_4_PANEL_WOOD", width: 850, height: 2100 },
  TSP_DOR_900_X_2000MM: { id: "TSP_DOR_INTERIOR_SINGLE_4_PANEL_WOOD", width: 900, height: 2000 },
  TSP_DOR_900_X_2100MM: { id: "TSP_DOR_INTERIOR_SINGLE_4_PANEL_WOOD", width: 900, height: 2100 },
  TSP_DOR_850_X_2100MM_2: { id: "TSP_DOR_INTERIOR_SINGLE_POCKET_2_PANEL_WOOD", width: 850, height: 2100 },
  TSP_DOR_900_X_2400MM: { id: "TSP_DOR_PASSAGE_SINGLE_TWO_LITE_NARROW", width: 900, height: 2400 },
};

function metres(mm) {
  return mm / MM;
}

function hasLength(value) {
  return Number.isFinite(value) && value > 0;
}

/**
 * Point openings saved against a sized catalogue id at the size-free type.
 * Width, height and sill already stored on the opening stay. Where the opening
 * has none, the old catalogue size is written on, so the drawing does not jump
 * to the type's starting size. Returns true when anything changed.
 */
export function migrateSizedOpeningTypes(doc) {
  let changed = false;
  for (const opening of doc?.openings || []) {
    const from = SIZED_OPENING_TYPES[opening?.sku];
    if (!from) continue;
    opening.sku = from.id;
    if (!hasLength(opening.width)) opening.width = metres(from.width);
    if (!hasLength(opening.height)) opening.height = metres(from.height);
    if (from.sill != null && !(Number.isFinite(opening.sill) && opening.sill >= 0)) opening.sill = metres(from.sill);
    changed = true;
  }
  return changed;
}
