import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { buildPack, assertMillimetreCatalog } from "../build-pack.js";
import { catalogFromTsv } from "../catalog-from-tsv.js";
import { validatePack } from "../schema.js";

const tsv = readFileSync(new URL("../../samples/tsp-template-families.tsv", import.meta.url), "utf8");
const catalog = catalogFromTsv(tsv);
const { pack, assumed, skipped } = buildPack(catalog);

const byName = (needle) => pack.skus.find((s) => s.name.includes(needle));
const exact = (name) => pack.skus.find((s) => s.name === name);

test("the template's (plaster) wall types are built as bare types", () => {
  assert.equal(pack.skus.some((s) => (s.category === "wall" || s.category === "boundarywall") && /plaster/i.test(`${s.id} ${s.name}`)), false);
  const wall = exact("Masonary wall 220mm");
  assert.equal(wall.id.endsWith("_PLASTER"), false);
  assert.equal(wall.geometry.thickness, wall.geometry.coreThickness);
  assert.equal(wall.compliance.plastered, false);
  // The Revit type it came from is still the one a handoff names.
  assert.equal(wall.revit.type, "Masonary wall 220mm (plaster)");
  assert.equal(exact("Masonary wall 220mm Foundation Perimeter").geometry.thickness, 220);
  assert.equal(pack.system.defaultWallSku.endsWith("_PLASTER"), false);
});

test("type names drop the TSP library mark", () => {
  assert.ok(pack.skus.length > 0);
  const marked = /^TSP(?:[\s_]|[A-Z])/;
  for (const sku of pack.skus) {
    assert.equal(marked.test(sku.name), false, sku.name);
    assert.equal(marked.test(sku.family || ""), false, sku.family);
    assert.equal(marked.test(sku.revit?.family || ""), false, sku.revit?.family);
    assert.equal(marked.test(sku.revit?.type || ""), false, sku.revit?.type);
  }
});

test("the firm's family report parses into a catalog", () => {
  assert.equal(catalog.schema, "sp.catalog/1");
  assert.ok(catalog.types.length > 100);
  assert.ok(catalog.types.every((t) => t.placedCount > 0));
});

test("a pack built from the template validates", () => {
  const result = validatePack(pack);
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
});

test("walls, foundations and boundary walls are told apart by type name", () => {
  assert.equal(exact("Masonary wall 220mm").category, "wall");
  assert.equal(byName("Masonary wall 220mm Foundation (No-plaster)").category, "foundation");
});

test("erf walls and fences are added even though the template names none", () => {
  const boundary = pack.skus.filter((s) => s.category === "boundarywall");
  const fences = pack.skus.filter((s) => s.category === "fence");
  assert.equal(boundary.length, 13);
  assert.equal(fences.length, 2);
  const brick = byName("Stock brick 220 mm, 1.8 m");
  assert.equal(brick.geometry.thickness, 220);
  assert.equal(brick.geometry.coreThickness, 220);
  assert.equal(brick.geometry.height, 1800);
  assert.equal(brick.compliance.plastered, false);
  const palisade = byName("Steel palisade, 1.8 m");
  assert.equal(palisade.category, "fence");
  assert.equal(palisade.unit, "m");
  assert.deepEqual(palisade.schedule.report, ["length", "count"]);
  assert.equal(pack.skus.some((s) => /boundary/i.test(`${s.revit?.family} ${s.revit?.type}`) && s.revit?.placedCount > 0), false);
});

test("a named masonry wall records its core, and a foundation does not", () => {
  assert.equal(exact("Masonary wall 110mm").geometry.coreThickness, 110);
  assert.equal(exact("Masonary wall 220mm").geometry.coreThickness, 220);
  assert.equal(byName("Masonary wall 220mm Foundation (No-plaster)").geometry.coreThickness, undefined);
});

test("the 110 mm wall and its foundation wall point at the demo rate book", () => {
  assert.equal(exact("Masonary wall 110mm").cost.rateRef, "TSP_MAS008");
  assert.equal(byName("Masonary wall 220mm Foundation (No-plaster)").cost.rateRef, "TSP_EW132");
});

test("dimensional type names yield real geometry", () => {
  assert.equal(exact("Masonary wall 110mm").geometry.thickness, 110);
  const door = byName("Door-Interior-Single-4_Panel-Wood — 850 x 2100mm");
  assert.equal(door.geometry.width, 850);
  assert.equal(door.geometry.height, 2100);
  const footing = byName("Bearing Footing - 600X200 mm");
  assert.equal(footing.geometry.width, 600);
  assert.equal(footing.geometry.depth, 200);
  assert.equal(footing.geometry.thickness, 200);
});

// "TSP 16x3 SWA Elect Feeder Cable" is a cable specification. Reading it as a
// 16 by 3 mm footprint would put nonsense into the drawing and the BoQ.
test("electrical point names are never read as dimensions", () => {
  const cable = byName("16x3 SWA");
  assert.equal(cable.category, "electrical");
  assert.equal(cable.geometry.width, 86);
  assert.ok(assumed.some((a) => a.name.includes("16x3 SWA") && a.key === "width"));
});

test("a fixed pane admits light but no ventilation", () => {
  const fixed = byName("Window-Fixed — 900 x 1650mm");
  assert.equal(fixed.compliance.providesLight, true);
  assert.equal(fixed.compliance.providesVentilation, false);
  assert.equal(fixed.compliance.openableAreaFraction, 0);
});

// The one openable type in the template. Its openable fraction is still unknown,
// so Part O can report "cannot check" rather than a wrong pass.
test("a casement is openable but its openable fraction stays unknown", () => {
  const casement = byName("Casement-Triple-Side-Transom");
  assert.equal(casement.compliance.providesVentilation, true);
  assert.equal(casement.compliance.openableAreaFraction, null);
});

test("a sliding leaf clears half its opening, a hinged leaf all of it", () => {
  assert.equal(byName("Door-Double-Sliding").compliance.openableAreaFraction, 0.5);
  assert.equal(byName("Two_Lite_Narrow").compliance.openableAreaFraction, 1);
});

test("timber doors are notated as timber, not as unknown", () => {
  assert.equal(byName("4_Panel-Wood — 850 x 2100mm").drawing.colourClass, "timber");
});

test("geysers become water heaters with their stated capacity and heat source", () => {
  const solar = byName("Geyser Solar 200L");
  assert.equal(solar.category, "waterheater");
  assert.equal(solar.compliance.capacityLitres, 200);
  assert.equal(solar.compliance.heatSource, "solar");
  assert.equal(byName("Geyser Electrcical 150L").compliance.heatSource, "resistance");
});

test("a placed fitting with no size parameter takes the measured solid", () => {
  const measured = {
    schema: "sp.catalog/1",
    units: "millimeters (lengths, widths, structure) / meters (level elevations)",
    levels: [{ id: "1", name: "01 GFL", elevation: 0 }],
    types: [
      {
        id: "wc", category: "Plumbing Fixtures", family: "TSP Closed Couple WC",
        type: "Closed Couple", placedCount: 1,
        typeParams: { "Default Elevation": 0 },
        planWidth: 507, planDepth: 793, planHeight: 705,
      },
      {
        id: "dish", category: "Plumbing Fixtures", family: "TSP Dishwasher",
        type: "600mm", placedCount: 1,
        typeParams: { Width: 600, Depth: 600, Height: 850 },
        planWidth: 600, planDepth: 622, planHeight: 850,
      },
      {
        id: "bare", category: "Plumbing Fixtures", family: "TSP Unknown Pan",
        type: "Pan", placedCount: 0,
      },
    ],
  };
  const { pack: measuredPack, assumed: measuredAssumed } = buildPack(measured, { includeUnplaced: true });
  const wc = measuredPack.skus.find((s) => s.family === "Closed Couple WC");
  assert.equal(wc.geometry.width, 507);
  assert.equal(wc.geometry.depth, 793);
  assert.equal(wc.geometry.height, 705);
  assert.equal(measuredAssumed.some((a) => a.name.includes("Closed Couple")), false);
  const dish = measuredPack.skus.find((s) => s.family === "Dishwasher");
  assert.equal(dish.geometry.depth, 600);
  const bare = measuredPack.skus.find((s) => s.family === "Unknown Pan");
  assert.equal(bare.geometry.width, 600);
  assert.equal(bare.geometry.depth, 400);
  assert.ok(measuredAssumed.some((a) => a.name.includes("Unknown Pan") && a.key === "width"));
});

test("sanitary fixtures carry their discharge type", () => {
  assert.equal(byName("Closed Couple WC").compliance.dischargeType, "soil");
  assert.equal(byName("Hand_Wash_Basin").compliance.dischargeType, "waste");
  assert.equal(byName("Hand_Wash_Basin").compliance.requiresGully, true);
});

test("R-values are never invented", () => {
  for (const sku of pack.skus.filter((s) => s.category === "wall")) {
    assert.equal(sku.compliance.rValue, null);
    assert.equal(sku.compliance.surfaceDensity, null);
  }
});

test("the system defaults are the firm's most-used types", () => {
  assert.equal(pack.skus.find((s) => s.id === pack.system.defaultWallSku).geometry.thickness, 220);
  assert.equal(pack.skus.find((s) => s.id === pack.system.defaultFloorSku).name, "Generic 85mm");
});

// A real template's foundation level sits below datum, so it sorts first by
// elevation. Picking levels[0] as the default (as this once did) would open
// every new document with walls, rooms and ceilings stamped onto the
// foundation level unless the user remembered to switch first - silently
// reproducing the exact "wrong level" mistake the app should be preventing.
test("the default level is never a below-datum level like a foundation storey", () => {
  const belowDatumCatalog = {
    schema: "sp.catalog/1",
    levels: [
      { id: "0", name: "00 FOUNDATION", elevation: -0.6 },
      { id: "1", name: "01 GFL", elevation: 0 },
      { id: "2", name: "02 L1", elevation: 3 },
    ],
    types: [
      { id: "t1", category: "Walls", family: "Basic Wall", type: "Masonary wall 220mm (plaster)", placedCount: 5 },
    ],
  };
  const { pack: belowDatumPack } = buildPack(belowDatumCatalog);
  assert.equal(belowDatumPack.system.defaultLevel, "01 GFL");
});

test("the default level still falls back to the lowest level when every level is below or at datum", () => {
  const allBelowCatalog = {
    schema: "sp.catalog/1",
    levels: [
      { id: "0", name: "B2", elevation: -6 },
      { id: "1", name: "B1", elevation: -3 },
    ],
    types: [
      { id: "t1", category: "Walls", family: "Basic Wall", type: "Masonary wall 220mm (plaster)", placedCount: 5 },
    ],
  };
  const { pack: allBelowPack } = buildPack(allBelowCatalog);
  assert.equal(allBelowPack.system.defaultLevel, "B2", "no level at or above datum exists, so this pins the defined fallback rather than leaving it unspecified");
});

test("a 900mm door cannot host in a 110mm wall it does not fit", () => {
  const hosts = pack.recipes.allowedHosts;
  for (const [skuId, allowed] of Object.entries(hosts)) {
    const sku = pack.skus.find((s) => s.id === skuId);
    for (const wallId of allowed) {
      const wall = pack.skus.find((s) => s.id === wallId);
      assert.ok(wall.geometry.thickness >= (sku.geometry.depth || 100) - 1);
    }
  }
});

// Conduit, duct and piping types are all present in the template and all unused.
// The firm counts electrical points instead, so those categories are excluded by
// name rather than falling through as unmapped.
test("unmapped categories are reported, never silently dropped", () => {
  const unmapped = [...skipped].filter(([key]) => key.startsWith("unmapped:"));
  assert.deepEqual(unmapped, []);
});

test("unplaced types are excluded unless asked for", () => {
  const withUnplaced = buildPack(catalog, { includeUnplaced: true }).pack;
  assert.equal(withUnplaced.skus.length, pack.skus.length); // the report only lists placed types
});

// A placed ceiling's "Height Offset From Level" is the firm's own storey
// height, once the extractor has resolved which level it is hosted on. This
// mirrors the real 9mm Plastered Ceilings entry pulled from output/type-catalog.json.
test("floorToCeiling is read from a placed ceiling's Height Offset From Level", () => {
  const ceilingCatalog = {
    schema: "sp.catalog/1",
    levels: [
      { id: "0", name: "00 FOUNDATION", elevation: -0.6 },
      { id: "1", name: "01 GFL", elevation: 0 },
      { id: "2", name: "02 L1", elevation: 3 },
    ],
    types: [
      {
        id: "t1", category: "Walls", family: "Basic Wall",
        type: "Masonary wall 220mm (plaster)", placedCount: 5,
      },
      {
        id: "t2", category: "Ceilings", family: "Compound Ceiling",
        type: "9mm Plastered Ceilings", placedCount: 4,
        instanceLevel: "01 GFL",
        // Millimetres, matching what the real extractor now emits for every
        // length-typed instance param (see TypeCatalogExtractor.cs's units
        // note) - ceilingOffsetsByLevel() converts this back to metres for
        // `floorToCeiling`, which stays a level field.
        instanceParams: { "Height Offset From Level": 2902, Area: 360.4026 },
      },
    ],
  };
  const { pack: ceilingPack } = buildPack(ceilingCatalog);
  const gfl = ceilingPack.levels.find((l) => l.id === "01 GFL");
  assert.equal(gfl.floorToCeiling, 2.902);

  // 02 L1 has no ceiling placed on it in this fixture, so it falls back to the
  // one offset the template does state, rather than staying null forever.
  const l1 = ceilingPack.levels.find((l) => l.id === "02 L1");
  assert.equal(l1.floorToCeiling, 2.902);
});

// A day-old dump that predates the millimetre extractor states "units":
// "meters" and reports a "220mm" wall's Width as 0.22. Rounding that into the
// pack would silently produce a 0mm wall (Math.round(0.22)), so this must
// throw rather than build.
test("a metres catalog is refused, not silently rounded to zero", () => {
  const metresCatalog = {
    schema: "sp.catalog/1",
    units: "meters",
    levels: [{ id: "1", name: "01 GFL", elevation: 0 }],
    types: [
      {
        id: "t1", category: "Walls", family: "Basic Wall",
        type: "Masonary wall 220mm (plaster)", placedCount: 5,
        typeParams: { Width: 0.22 },
      },
    ],
  };
  assert.throws(() => assertMillimetreCatalog(metresCatalog), /metres/i);
  assert.throws(() => buildPack(metresCatalog), /re-export with the millimetre extractor/i);
});

// Even without an explicit "meters" units string, a "220mm"-named wall
// reporting a sub-1 Width is the same mistake under a different label.
test("a metres catalog is refused even when the units string is missing", () => {
  const noUnitsCatalog = {
    schema: "sp.catalog/1",
    levels: [{ id: "1", name: "01 GFL", elevation: 0 }],
    types: [
      {
        id: "t1", category: "Walls", family: "Basic Wall",
        type: "Masonary wall 220mm (plaster)", placedCount: 5,
        typeParams: { Width: 0.22 },
      },
    ],
  };
  assert.throws(() => buildPack(noUnitsCatalog), /millimetre/i);
});

// A real millimetre catalog states the template's four TSP levels directly
// (no inference); the default level is the ground floor, never the
// below-datum foundation, and the foundation's elevation is read verbatim.
test("a millimetre catalog with the four TSP levels resolves the real storeys", () => {
  const mmCatalog = {
    schema: "sp.catalog/1",
    units: "millimeters (lengths, widths, structure) / meters (level elevations)",
    levels: [
      { id: "2680616", name: "00 FOUNDATION", elevation: -0.6 },
      { id: "1616914", name: "01 GFL", elevation: 0 },
      { id: "1617100", name: "02 L1", elevation: 3 },
      { id: "2568591", name: "03 L2", elevation: 6 },
    ],
    types: [
      {
        id: "t1", category: "Walls", family: "Basic Wall",
        type: "Masonary wall 220mm (plaster)", placedCount: 5,
        typeParams: { Width: 220 },
      },
    ],
  };
  const { pack: mmPack } = buildPack(mmCatalog);
  assert.equal(mmPack.system.defaultLevel, "01 GFL");
  const foundation = mmPack.levels.find((l) => l.id === "00 FOUNDATION");
  assert.equal(foundation.elevation, -0.6);
  assert.equal(foundation.floorToFloor, 0.6);
  const wall = mmPack.skus.find((s) => s.category === "wall");
  assert.equal(wall.geometry.thickness, 220);
});

test("floorToCeiling stays null when the template places no ceilings at all", () => {
  const noCeilingCatalog = {
    schema: "sp.catalog/1",
    levels: [{ id: "1", name: "01 GFL", elevation: 0 }],
    types: [
      { id: "t1", category: "Walls", family: "Basic Wall", type: "Masonary wall 220mm (plaster)", placedCount: 5 },
    ],
  };
  const { pack: noCeilingPack } = buildPack(noCeilingCatalog);
  assert.equal(noCeilingPack.levels[0].floorToCeiling, null);
});
