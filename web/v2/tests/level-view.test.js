import { test } from "node:test";
import assert from "node:assert/strict";

import {
  lookDownLevelId,
  lookUpLevelId,
  ghostContext,
  isolateShows,
  floorsAvailableToAdd,
  canRemoveFloor,
  topRevealedStorey,
  floorsRevealedAfterRemove,
  floorRemovalTarget,
  floorWork,
  floorRemovalMessage,
  applyFloorRemoval,
  visibleLevels,
  mergedLevels,
  validateLevelInsert,
  parseLevelMm,
  insertLevel,
  buildHouseStations,
  levelAllowsCeiling,
  roofEavesElevation,
  inspectorStations,
  selectedInspectorStationId,
  applyLevelElevations,
  validateLevelEdit,
  setLevelElevation,
  applyLevelNames,
  validateLevelRename,
  setLevelName,
  storeyLevels,
  levelDisplayName,
  stationDisplay,
  sectionMm,
  railLabelYs,
  slabRuns,
  levelsStack,
  levelsStackSvg,
  LEVELS_LIST_FROM,
  sectionPartShown,
  planShowableLevels,
  fadedPlanLevels,
  togglePlanLevel,
} from "../level-view.js";
import { ribbonItems } from "../ribbon.js";
import { normalizeDoc, emptyDoc } from "../model.js";

const levels = [
  { id: "00 FOUNDATION", elevation: -0.6 },
  { id: "01 GFL", elevation: 0 },
  { id: "02 L1", elevation: 3 },
  { id: "03 L2", elevation: 6 },
];

test("the plan list offers storeys top to bottom, without splits or reference levels", () => {
  const withExtras = [
    ...levels,
    { id: "NGL", elevation: -0.3, kind: "reference" },
    { id: "GF step", elevation: -0.17, parentId: "01 GFL" },
  ];
  assert.deepEqual(planShowableLevels(withExtras).map((l) => l.id), ["03 L2", "02 L1", "01 GFL", "00 FOUNDATION"]);
});

test("with no pick, the plan fades the neighbour the ghost always showed", () => {
  assert.deepEqual(fadedPlanLevels(levels, "02 L1"), [{ levelId: "01 GFL", look: "down" }]);
  assert.deepEqual(fadedPlanLevels(levels, "00 FOUNDATION"), [{ levelId: "01 GFL", look: "up" }]);
});

test("a pick fades exactly the levels picked, lowest first, never the active one", () => {
  const faded = fadedPlanLevels(levels, "02 L1", { shown: ["03 L2", "00 FOUNDATION", "02 L1"] });
  assert.deepEqual(faded.map((f) => f.levelId), ["00 FOUNDATION", "03 L2"]);
});

test("an empty pick shows the active level alone, and so does isolating it", () => {
  assert.deepEqual(fadedPlanLevels(levels, "02 L1", { shown: [] }), []);
  assert.deepEqual(fadedPlanLevels(levels, "02 L1", { isolate: true }), []);
  assert.deepEqual(fadedPlanLevels(levels, "02 L1", { isolate: true, shown: ["03 L2"] }), []);
});

test("ticking a level starts from what the plan was already showing", () => {
  assert.deepEqual(togglePlanLevel(levels, "02 L1", null, "03 L2", true), ["01 GFL", "03 L2"]);
  assert.deepEqual(togglePlanLevel(levels, "02 L1", null, "01 GFL", false), []);
  assert.deepEqual(togglePlanLevel(levels, "02 L1", ["03 L2"], "03 L2", false), []);
  assert.deepEqual(togglePlanLevel(levels, "02 L1", [], "02 L1", true), []);
});

test("look-down is the storey immediately below, not every level under the cut", () => {
  assert.equal(lookDownLevelId(levels, "02 L1"), "01 GFL");
  assert.equal(lookDownLevelId(levels, "01 GFL"), "00 FOUNDATION");
  assert.equal(lookDownLevelId(levels, "00 FOUNDATION"), null);
});

test("look-up is the storey immediately above", () => {
  assert.equal(lookUpLevelId(levels, "01 GFL"), "02 L1");
  assert.equal(lookUpLevelId(levels, "03 L2"), null);
});

test("a foundation cut ghosts the ground floor above, not an empty look-down", () => {
  assert.deepEqual(ghostContext(levels, "00 FOUNDATION"), { levelId: "01 GFL", look: "up" });
});

test("an occupied floor still ghosts the storey below, not the one above", () => {
  assert.deepEqual(ghostContext(levels, "01 GFL"), { levelId: "00 FOUNDATION", look: "down" });
  assert.deepEqual(ghostContext(levels, "02 L1"), { levelId: "01 GFL", look: "down" });
});

test("the top storey has nothing above and still ghosts the floor below", () => {
  assert.deepEqual(ghostContext(levels, "03 L2"), { levelId: "02 L1", look: "down" });
});

test("unordered pack levels still sort by elevation", () => {
  const shuffled = [levels[2], levels[0], levels[3], levels[1]];
  assert.equal(lookDownLevelId(shuffled, "02 L1"), "01 GFL");
});

test("an unknown or empty stack has nothing to ghost", () => {
  assert.equal(lookDownLevelId(levels, "missing"), null);
  assert.equal(lookDownLevelId([], "01 GFL"), null);
});

test("show-only-this-level drops the neighbour and keeps the tracing sheet on every cut", () => {
  for (const kind of ["floor", "foundation", "ceiling", "roof"]) {
    assert.equal(isolateShows(kind, "ghost"), false);
    assert.equal(isolateShows(kind, "underlay"), true);
    assert.equal(isolateShows(kind, "site"), true);
  }
});

test("a floor plan keeps the whole storey when showing only this level", () => {
  for (const role of ["floor", "ceiling", "roof", "room", "wall", "beam", "line", "opening", "item"]) {
    assert.equal(isolateShows("floor", role), true);
    assert.equal(isolateShows("foundation", role), true);
  }
});

test("a ceiling plan keeps the ceiling and its walls, not the floor or the roof", () => {
  for (const role of ["ceiling", "wall", "opening", "beam", "line"]) {
    assert.equal(isolateShows("ceiling", role), true);
  }
  for (const role of ["floor", "roof", "room", "item"]) {
    assert.equal(isolateShows("ceiling", role), false);
  }
});

test("a roof plan keeps only the roof", () => {
  assert.equal(isolateShows("roof", "roof"), true);
  for (const role of ["floor", "ceiling", "room", "wall", "beam", "line", "opening", "item"]) {
    assert.equal(isolateShows("roof", role), false);
  }
});

test("this level only is the Levels panel tick, not a ribbon button", () => {
  assert.equal(ribbonItems().has("level-isolate"), false);
});

// A job that has revealed nothing shows only the ground floor and its
// foundation, even against a four-level TSP pack that also defines 02 L1
// and 03 L2.
test("a job that revealed nothing shows only the ground floor and its foundation, not every template storey", () => {
  const shown = visibleLevels(levels, 0);
  assert.deepEqual(shown.map((l) => l.id), ["00 FOUNDATION", "01 GFL"]);
});

test("revealed storeys come on one at a time, in order", () => {
  assert.deepEqual(visibleLevels(levels, 1).map((l) => l.id), ["00 FOUNDATION", "01 GFL", "02 L1"]);
  assert.deepEqual(visibleLevels(levels, 2).map((l) => l.id), ["00 FOUNDATION", "01 GFL", "02 L1", "03 L2"]);
});

test("there is no cap on revealed storeys beyond what the template defines", () => {
  const fiveLevels = [
    ...levels,
    { id: "04 L3", elevation: 9 },
  ];
  assert.deepEqual(
    visibleLevels(fiveLevels, 3).map((l) => l.id),
    ["00 FOUNDATION", "01 GFL", "02 L1", "03 L2", "04 L3"]
  );
  assert.deepEqual(visibleLevels(fiveLevels, 99).map((l) => l.id), visibleLevels(fiveLevels, 3).map((l) => l.id));
});

test("Remove floor hides the top added storey and never the ground floor", () => {
  assert.equal(canRemoveFloor(levels, 0), false);
  assert.equal(topRevealedStorey(levels, 0), null);
  assert.equal(topRevealedStorey(levels, 1).id, "02 L1");
  assert.equal(topRevealedStorey(levels, 2).id, "03 L2");
  assert.equal(floorsRevealedAfterRemove(levels, 2), 1);
  assert.equal(floorsRevealedAfterRemove(levels, 1), 0);
  assert.equal(floorsRevealedAfterRemove(levels, 99), 1, "a counter past the template drops to the storey on screen, then hides it");
  const target = floorRemovalTarget(levels, 2, { activeLevelId: "01 GFL" });
  assert.equal(target.kind, "revealed");
  assert.equal(target.level.id, "03 L2");
  assert.equal(floorRemovalTarget(levels, 0), null);
});

test("Remove floor on an empty storey only lowers the counter", () => {
  const doc = emptyDoc();
  doc.floorsRevealed = 1;
  doc.segments = [{ id: "g", level: "01 GFL" }];
  const target = floorRemovalTarget(levels, doc.floorsRevealed);
  assert.equal(floorWork(doc, levels, target.levelIds).empty, true);
  applyFloorRemoval(doc, target);
  assert.equal(doc.floorsRevealed, 0);
  assert.deepEqual(doc.segments.map((s) => s.id), ["g"]);
});

test("Remove floor deletes work on that storey and leaves the ground floor", () => {
  const doc = emptyDoc();
  doc.floorsRevealed = 2;
  doc.segments = [{ id: "g", level: "01 GFL" }, { id: "a", level: "02 L1" }, { id: "b", level: "03 L2" }];
  doc.openings = [{ id: "og", wallId: "g" }, { id: "ob", wallId: "b" }];
  doc.items = [{ id: "plug", wallId: "b" }, { id: "keep", wallId: "g" }];
  doc.groups = [{ id: "grp", members: [{ kind: "segment", id: "g" }, { kind: "segment", id: "b" }] }];
  doc.sheetSet = {
    pages: [{ index: 3, levelId: "03 L2", role: "plan", placement: { x: 1 }, verified: true, anchor: { x: 2 } }],
    activeByLevel: { "03 L2": 3 },
    ceilingHeights: { "03 L2": 2.6 },
  };
  doc.levelElevations = { "03 L2": 6.2, "01 GFL": 0.1 };
  doc.levelNames = { "03 L2": "Second", "01 GFL": "Ground" };
  doc.levels = [{ id: "Garage", name: "Garage", elevation: 5.8, parentId: "03 L2", userSupplied: true }];
  const merged = mergedLevels(levels, doc.levels);
  const target = floorRemovalTarget(merged, doc.floorsRevealed, { activeLevelId: "01 GFL" });
  const work = floorWork(doc, merged, target.levelIds);
  assert.equal(work.empty, false);
  assert.deepEqual(work.gone, ["1 wall", "1 opening", "1 placed item"]);
  assert.equal(work.sheets, 1);
  assert.deepEqual(work.splits, ["Garage"]);
  assert.equal(work.ceiling, true);
  assert.equal(work.elevation, true);
  assert.match(floorRemovalMessage("03 L2", work), /1 wall, 1 opening and 1 placed item on it will be deleted/);
  assert.match(floorRemovalMessage("03 L2", work), /1 sheet comes off this floor and stays in the sheet list/);
  assert.match(floorRemovalMessage("03 L2", work), /Garage is a split of this floor/);
  assert.match(floorRemovalMessage("03 L2", work), /The ground floor stays/);
  applyFloorRemoval(doc, target);
  assert.equal(doc.floorsRevealed, 1);
  assert.deepEqual(doc.segments.map((s) => s.id), ["g", "a"]);
  assert.deepEqual(doc.openings.map((o) => o.id), ["og"]);
  assert.deepEqual(doc.items.map((i) => i.id), ["keep"]);
  assert.deepEqual(doc.groups, []);
  assert.equal(doc.sheetSet.pages[0].levelId, null);
  assert.equal(doc.sheetSet.pages[0].placement, null);
  assert.equal(doc.sheetSet.pages[0].role, "unused");
  assert.equal(doc.sheetSet.ceilingHeights["03 L2"], undefined);
  assert.equal(doc.levelElevations["03 L2"], undefined);
  assert.equal(doc.levelElevations["01 GFL"], 0.1);
  assert.equal(doc.levelNames["03 L2"], undefined);
  assert.equal(doc.levelNames["01 GFL"], "Ground");
  assert.deepEqual(doc.levels, []);
});

test("standing on an inserted level removes that level and not a revealed floor", () => {
  const doc = emptyDoc();
  doc.floorsRevealed = 1;
  doc.levels = [{ id: "Mezz", name: "Mezz", elevation: 1.5, userSupplied: true }];
  doc.levelNames = { Mezz: "Mezzanine" };
  doc.segments = [{ id: "m", level: "Mezz" }, { id: "up", level: "02 L1" }];
  const merged = mergedLevels(levels, doc.levels);
  const target = floorRemovalTarget(merged, doc.floorsRevealed, { activeLevelId: "Mezz" });
  assert.equal(target.kind, "inserted");
  assert.equal(target.level.id, "Mezz");
  applyFloorRemoval(doc, target);
  assert.equal(doc.floorsRevealed, 1, "the revealed template storey stays");
  assert.deepEqual(doc.levels, []);
  assert.equal(doc.levelNames.Mezz, undefined);
  assert.deepEqual(doc.segments.map((s) => s.id), ["up"]);
});

test("remove floor is a ribbon command beside add floor", () => {
  const item = ribbonItems().get("remove-floor");
  assert.equal(item?.command, "remove-floor");
  assert.equal(item?.label, "Remove level");
  assert.equal(item?.group, "Levels");
});

test("floorsAvailableToAdd counts the template's storeys above the ground floor", () => {
  assert.equal(floorsAvailableToAdd(levels), 2);
  assert.equal(floorsAvailableToAdd([{ id: "01 GFL", elevation: 0 }]), 0);
});

test("a pack with no storeys at all (elevation never >= 0) is returned as-is", () => {
  const onlyFoundations = [{ id: "B2", elevation: -6 }, { id: "B1", elevation: -3 }];
  assert.deepEqual(visibleLevels(onlyFoundations, 0).map((l) => l.id), ["B2", "B1"]);
});

// --- Insert level: the template is the default stack, not the limit -------

test("the ribbon has one Add level and no separate Insert level", () => {
  const item = ribbonItems().get("add-floor");
  assert.equal(item?.label, "Add level");
  assert.equal(item?.todo, undefined);
  assert.equal(ribbonItems().has("levels"), false);
});

test("an inserted level joins the template stack in elevation order", () => {
  const own = insertLevel([], { name: "04 L3", elevation: 9 });
  const merged = mergedLevels(levels, own);
  assert.deepEqual(merged.map((l) => l.id), ["00 FOUNDATION", "01 GFL", "02 L1", "03 L2", "04 L3"]);
  assert.equal(merged.at(-1).userSupplied, true);
});

test("an inserted level states no floor-to-ceiling rather than borrowing a neighbour's", () => {
  const [level] = insertLevel([], { name: "01A MEZZ", elevation: 1.4 });
  assert.equal(level.floorToCeiling, null);
  assert.equal(level.floorToFloor, null);
  assert.equal(level.elevation, 1.4, "the elevation is a supplied fact, so it is a real number");
});

test("an inserted level is always visible, without consuming a template reveal", () => {
  const own = insertLevel([], { name: "04 L3", elevation: 9 });
  const merged = mergedLevels(levels, own);
  assert.deepEqual(
    visibleLevels(merged, 0).map((l) => l.id),
    ["00 FOUNDATION", "01 GFL", "04 L3"],
    "the user asked for this storey, so it is not something to reveal later"
  );
  assert.equal(floorsAvailableToAdd(merged), 2, "the template still has two storeys left to reveal");
});

test("a comma followed by exactly three digits is a thousands separator in a level height", () => {
  assert.equal(parseLevelMm("3,000"), 3000);
  assert.equal(parseLevelMm("-1,250"), -1250);
  assert.equal(parseLevelMm("12,345,678"), 12345678);
  assert.equal(parseLevelMm("3,000.5"), 3000.5);
  assert.equal(parseLevelMm("3 000"), 3000);
  assert.equal(parseLevelMm(" 3000 mm "), 3000);
});

test("any other comma in a level height is a decimal point, and plain numbers are untouched", () => {
  assert.equal(parseLevelMm("3,5"), 3.5);
  assert.equal(parseLevelMm("3,25"), 3.25);
  assert.equal(parseLevelMm("3,0000"), 3);
  assert.equal(parseLevelMm("3000"), 3000);
  assert.equal(parseLevelMm("-650"), -650);
  assert.equal(parseLevelMm("0"), 0);
});

test("unreadable level heights are null, never a guess", () => {
  assert.equal(parseLevelMm(""), null);
  assert.equal(parseLevelMm("   "), null);
  assert.equal(parseLevelMm("abc"), null);
  assert.equal(parseLevelMm("3,00,0"), null);
  assert.equal(parseLevelMm(null), null);
  assert.equal(parseLevelMm(undefined), null);
});

test("insert level refuses each bad spec for its own distinct reason", () => {
  assert.match(validateLevelInsert(levels, { name: "  ", elevation: 9 }).message, /^Name the level/);
  assert.match(validateLevelInsert(levels, { name: "04 L3", elevation: "" }).message, /elevation in millimetres above the ground floor, e\.g\. 6000/);
  assert.match(validateLevelInsert(levels, { name: "02 l1", elevation: 9 }).message, /already exists/);
  assert.match(validateLevelInsert(levels, { name: "04 L3", elevation: 3 }).message, /cannot share an elevation/);
  assert.equal(validateLevelInsert(levels, { name: "04 L3", elevation: 9 }).ok, true);
});

test("there is no cap on how many levels a document may insert", () => {
  let own = [];
  for (let i = 0; i < 6; i += 1) {
    const spec = { name: `EXTRA ${i}`, elevation: 9 + i * 3 };
    assert.equal(validateLevelInsert(mergedLevels(levels, own), spec).ok, true, `level ${i} refused`);
    own = insertLevel(own, spec);
  }
  assert.equal(mergedLevels(levels, own).length, 10);
});

test("a document's own levels survive a round trip and are never mistaken for the template's", () => {
  const doc = emptyDoc();
  assert.deepEqual(doc.levels, [], "a fresh document has inserted nothing");
  doc.levels = insertLevel(doc.levels, { name: "04 L3", elevation: 9 });
  const round = normalizeDoc(JSON.parse(JSON.stringify(doc)));
  assert.deepEqual(round.levels, [
    { id: "04 L3", name: "04 L3", elevation: 9, floorToFloor: null, floorToCeiling: null, userSupplied: true },
  ]);
});

test("a pre-insert-level document normalises to an empty own-level stack", () => {
  const round = normalizeDoc({ schema: "sp.doc/2", rooms: [], segments: [] });
  assert.deepEqual(round.levels, []);
});

const namedLevels = [
  { id: "00 FOUNDATION", name: "00 FOUNDATION", elevation: -0.6, floorToFloor: 0.6, floorToCeiling: 2.902 },
  { id: "01 GFL", name: "01 GFL", elevation: 0, floorToFloor: 3, floorToCeiling: 2.902 },
  { id: "02 L1", name: "02 L1", elevation: 3, floorToFloor: 3, floorToCeiling: 2.902 },
  { id: "03 L2", name: "03 L2", elevation: 6, floorToFloor: 2.8, floorToCeiling: 2.902 },
];

test("a fresh document's cuts are foundation, ground floor and its ceiling — not every template storey, and not a roof stop", () => {
  const stations = buildHouseStations(visibleLevels(namedLevels, 0));
  assert.deepEqual(stations.map((s) => s.label), [
    "00 FOUNDATION",
    "01 GFL · floor",
    "01 GFL · ceiling",
  ]);
  assert.equal(stations.some((s) => s.kind === "roof"), false);
  assert.equal(roofEavesElevation(namedLevels[1]), 3.12);
});

test("a ceiling plan is offered for a storey, and not for a foundation, a reference, or a level marked open", () => {
  const gfl = namedLevels[1];
  const fdn = namedLevels[0];
  assert.equal(levelAllowsCeiling(gfl, []), true);
  assert.equal(levelAllowsCeiling(fdn, []), false);
  assert.equal(levelAllowsCeiling({ id: "NGL", kind: "reference", elevation: -0.3 }, []), false);
  assert.equal(levelAllowsCeiling(gfl, ["01 GFL"]), false);
});

test("a storey with no floor-to-floor still has an eaves height for a floor drawn there earlier", () => {
  const lone = [{ id: "04 L3", name: "04 L3", elevation: 9, floorToFloor: null }];
  assert.equal(roofEavesElevation(lone[0]), 9.12);
  assert.equal(buildHouseStations(lone).some((s) => s.kind === "roof"), false);
});

test("the inspector lists those cuts, not the four template storey names", () => {
  const stations = inspectorStations(buildHouseStations(visibleLevels(namedLevels, 0)), namedLevels, "01 GFL");
  assert.deepEqual(stations.map((s) => s.label), [
    "00 FOUNDATION",
    "01 GFL · floor",
    "01 GFL · ceiling",
  ]);
});

test("an object on a storey that is not yet revealed still has a matching inspector row", () => {
  const stations = inspectorStations(buildHouseStations(visibleLevels(namedLevels, 0)), namedLevels, "02 L1");
  assert.ok(stations.some((s) => s.levelId === "02 L1" && s.kind === "floor"));
  assert.ok(stations.some((s) => s.label === "02 L1 · ceiling"));
  assert.equal(stations.filter((s) => s.kind === "roof").length, 0);
});

test("the inspector stays on the active cut when that cut belongs to the object's storey", () => {
  const stations = buildHouseStations(visibleLevels(namedLevels, 0));
  assert.equal(selectedInspectorStationId(stations, "01 GFL", "01 GFL::ceiling"), "01 GFL::ceiling");
  assert.equal(selectedInspectorStationId(stations, "01 GFL", "roof"), "01 GFL::floor");
  assert.equal(selectedInspectorStationId(stations, "00 FOUNDATION", "01 GFL::floor"), "00 FOUNDATION::floor");
});

test("the Levels panel spells out level names and keeps the number as a code", () => {
  assert.deepEqual(levelDisplayName(namedLevels[0]), { code: "00", name: "Foundation" });
  assert.deepEqual(levelDisplayName(namedLevels[1]), { code: "01", name: "Ground floor" });
  assert.deepEqual(levelDisplayName(namedLevels[2]), { code: "02", name: "First floor" });
  assert.deepEqual(levelDisplayName(namedLevels[3]), { code: "03", name: "Second floor" });
  assert.deepEqual(levelDisplayName({ id: "Garage", name: "Garage" }), { code: "", name: "Garage" });
  const stations = buildHouseStations(visibleLevels(namedLevels, 0));
  assert.deepEqual(stations.map((s) => stationDisplay(s, namedLevels)), [
    { code: "00", name: "Foundation" },
    { code: "01", name: "Ground floor · floor" },
    { code: "01", name: "Ground floor · ceiling" },
  ]);
});

test("section heights use a true minus, a thin-space separator and an optional plus", () => {
  assert.equal(sectionMm(-0.6), "\u2212600");
  assert.equal(sectionMm(0, true), "0");
  assert.equal(sectionMm(2.902, true), "+2\u202f902");
  assert.equal(sectionMm(3.12), "3\u202f120");
  assert.equal(sectionMm(NaN), "—");
});

test("fewer than ten levels are drawn to scale, and the ground line is the datum", () => {
  assert.equal(levelsStack([]), null);
  assert.equal(LEVELS_LIST_FROM, 10);
  const stack = levelsStack([
    { id: "f", elevation: -0.6, floor: false, run: 0 },
    { id: "gf", elevation: 0, floor: true, run: 0 },
    { id: "l1", elevation: 3, floor: true, run: 1 },
  ], { selectedId: "gf" });
  assert.equal(stack.mode, "draw");
  const [fdn, gf, l1] = stack.items;
  assert.equal(gf.selected, true);
  assert.equal(gf.ground, true);
  assert.equal(fdn.floor, false);
  assert.equal(l1.floor, true);
  assert.ok(fdn.y > gf.y && gf.y > l1.y);
  assert.ok(Math.abs(gf.y - stack.gradeY) < 0.5);
  assert.ok(l1.x > gf.x, "a higher run shifts the floor to the right");
  const labels = stack.items.map((item) => item.labelY).sort((a, b) => a - b);
  for (let i = 1; i < labels.length; i++) assert.ok(labels[i] - labels[i - 1] >= 22 - 0.01);
  const svg = levelsStackSvg(stack);
  const rects = svg.match(/<rect\b[^>]*>/g) || [];
  assert.ok(rects.length > 0);
  assert.ok(rects.every((rect) => rect.includes('fill="transparent"')));
  assert.equal(svg.includes("levels-ov-earth"), false);
  assert.equal(svg.includes("levels-ov-wall"), false);
  assert.match(svg, /class="slab ground on"/);
  assert.match(svg, /class="ref"/);
});

test("a gap offers the halfway height, and 3 m above the top level", () => {
  const stack = levelsStack([
    { id: "a", elevation: 0, floor: true, run: 0 },
    { id: "b", elevation: 3, floor: true, run: 0 },
  ], { selectedId: "a" });
  const heights = stack.gaps.map((gap) => gap.z).sort((a, b) => a - b);
  assert.ok(heights.some((z) => Math.abs(z - 1.5) < 1e-6));
  assert.ok(heights.some((z) => Math.abs(z - 6) < 1e-6));
});

test("ten levels and over are a list, with the ground tick still marked", () => {
  const nine = Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, elevation: i * 3, floor: true, run: 0 }));
  assert.equal(levelsStack(nine, { selectedId: "n0" }).mode, "draw");
  const levels = Array.from({ length: 10 }, (_, i) => ({ id: `l${i}`, elevation: (i - 1) * 3, floor: i !== 9, run: 0 }));
  const stack = levelsStack(levels, { selectedId: "l1" });
  assert.equal(stack.mode, "list");
  const ground = stack.ticks.find((tick) => Math.abs(tick.elevation) < 0.001);
  assert.equal(ground.ground, true);
  assert.equal(ground.id, "l1");
  assert.equal(ground.selected, true);
  assert.ok(stack.ticks[0].y > stack.ticks.at(-1).y);
  const above = stack.gaps.find((gap) => gap.z > levels.at(-1).elevation);
  assert.ok(above);
  assert.ok(Math.abs(above.z - (levels.at(-1).elevation + 3)) < 1e-6);
  const svg = levelsStackSvg(stack);
  const rects = svg.match(/<rect\b[^>]*>/g) || [];
  assert.ok(rects.every((rect) => rect.includes('fill="transparent"')));
  assert.match(svg, /class="tick ground on floor"/);
});

test("a level with no slab stacks on the one below, and uphill shifts right", () => {
  const up = slabRuns(
    [
      { id: "low", elevation: 0 },
      { id: "mid", elevation: 1.5 },
      { id: "high", elevation: 3 },
      { id: "plate", elevation: 6 },
    ],
    [
      { levelId: "low", points: [[0, 0], [8, 0], [8, 4], [0, 4]] },
      { levelId: "high", points: [[12, 0], [20, 0], [20, 4], [12, 4]] },
    ],
  );
  const byId = Object.fromEntries(up.map((row) => [row.id, row]));
  assert.equal(byId.low.floor, true);
  assert.equal(byId.mid.floor, false);
  assert.equal(byId.high.floor, true);
  assert.equal(byId.plate.floor, false);
  assert.ok(byId.high.run > byId.low.run);
  assert.ok(Math.abs(byId.mid.run - byId.low.run) < 1e-9);
  assert.ok(Math.abs(byId.plate.run - byId.high.run) < 1e-9);

  const down = slabRuns(
    [
      { id: "low", elevation: 0 },
      { id: "high", elevation: 3 },
    ],
    [
      { levelId: "low", points: [[12, 0], [20, 0], [20, 4], [12, 4]] },
      { levelId: "high", points: [[0, 0], [8, 0], [8, 4], [0, 4]] },
    ],
  );
  const flipped = Object.fromEntries(down.map((row) => [row.id, row]));
  assert.ok(flipped.high.run > flipped.low.run);
});

test("rail labels spread apart when ticks are close and stay level when they are not", () => {
  assert.deepEqual(railLabelYs([200, 100], 21, 10, 290), [200, 100]);
  const close = railLabelYs([105, 100], 21, 10, 290);
  assert.equal(close[1], 100);
  assert.equal(close[0], 121);
  const crowded = railLabelYs([285, 288], 21, 10, 290);
  assert.ok(crowded[1] <= 290 && crowded[1] - crowded[0] >= 21);
});

test("with only this cut shown, the section keeps the same slices the plan does", () => {
  const wall = { level: "01 GFL", role: "wall" };
  const ceiling = { level: "01 GFL", role: "ceiling" };
  const floor = { level: "01 GFL", role: "floor" };
  const roof = { level: "01 GFL", role: "roof" };
  const footing = { level: "00 FOUNDATION", role: "foundation" };
  assert.deepEqual([wall, ceiling, floor, roof, footing].map((p) => sectionPartShown("floor", "01 GFL", p)), [true, true, true, false, false]);
  assert.deepEqual([wall, ceiling, floor, roof, footing].map((p) => sectionPartShown("ceiling", "01 GFL", p)), [true, true, false, false, false]);
  assert.deepEqual([wall, ceiling, floor, roof, footing].map((p) => sectionPartShown("roof", "01 GFL", p)), [false, false, false, true, false]);
  assert.deepEqual([wall, footing].map((p) => sectionPartShown("foundation", "00 FOUNDATION", p)), [false, true]);
});

test("level elevation overrides lay over the stack without mutating it", () => {
  const out = applyLevelElevations(levels, { "02 L1": 3.2 });
  assert.equal(out.find((l) => l.id === "02 L1").elevation, 3.2);
  assert.equal(levels.find((l) => l.id === "02 L1").elevation, 3);
  assert.equal(applyLevelElevations(levels, {}), levels);
});

test("a level edit may not pass a neighbour or land on another level", () => {
  assert.equal(validateLevelEdit(levels, "02 L1", 3.2).ok, true);
  assert.match(validateLevelEdit(levels, "02 L1", 6).message, /cannot share/);
  assert.match(validateLevelEdit(levels, "02 L1", 6.5).message, /above/);
  assert.match(validateLevelEdit(levels, "02 L1", -1).message, /below/);
  assert.match(validateLevelEdit(levels, "02 L1", "").message, /millimetres/);
  assert.match(validateLevelEdit(levels, "nope", 1).message, /no longer exists/);
  assert.equal(validateLevelEdit(levels, "00 FOUNDATION", -0.9).ok, true);
});

test("setLevelElevation sets and clears, and normalizeDoc keeps only finite overrides", () => {
  const set = setLevelElevation({}, "02 L1", 3.2);
  assert.deepEqual(set, { "02 L1": 3.2 });
  assert.deepEqual(setLevelElevation(set, "02 L1", null), {});
  assert.deepEqual(emptyDoc().levelElevations, {});
  const doc = normalizeDoc({ ...emptyDoc(), levelElevations: { a: 3, b: "x", c: null } });
  assert.deepEqual(doc.levelElevations, { a: 3 });
});

test("a typed level name shows as typed, and a template name still spells out", () => {
  const renamed = applyLevelNames(namedLevels, { "01 GFL": "GF" });
  assert.equal(renamed.find((l) => l.id === "01 GFL").id, "01 GFL");
  assert.equal(renamed.find((l) => l.id === "01 GFL").name, "GF");
  assert.equal(namedLevels.find((l) => l.id === "01 GFL").name, "01 GFL");
  assert.deepEqual(levelDisplayName(renamed.find((l) => l.id === "01 GFL")), { code: "", name: "GF" });
  assert.deepEqual(levelDisplayName(namedLevels[1]), { code: "01", name: "Ground floor" });
  assert.deepEqual(levelDisplayName({ id: "04 L3", name: "04 L3", userSupplied: true }), { code: "", name: "04 L3" });
  const ground = buildHouseStations(renamed).filter((s) => s.levelId === "01 GFL");
  assert.deepEqual(ground.map((s) => stationDisplay(s, renamed)), [
    { code: "", name: "GF · floor" },
    { code: "", name: "GF · ceiling" },
  ]);
});

test("renaming a level refuses a blank, a long name, and another level's id or name", () => {
  assert.match(validateLevelRename(namedLevels, "01 GFL", "  ").message, /Name the level/);
  assert.match(validateLevelRename(namedLevels, "01 GFL", "x".repeat(41)).message, /40/);
  assert.match(validateLevelRename(namedLevels, "01 GFL", "02 l1").message, /already exists/);
  assert.match(validateLevelRename(namedLevels, "02 L1", "01 GFL").message, /already exists/);
  assert.equal(validateLevelRename(namedLevels, "01 GFL", "Ground").ok, true);
  assert.match(validateLevelRename(namedLevels, "nope", "Ground").message, /no longer exists/);
});

test("clearing a name override restores the template name", () => {
  const set = setLevelName({}, "01 GFL", "  Ground  ");
  assert.deepEqual(set, { "01 GFL": "Ground" });
  assert.equal(applyLevelNames(namedLevels, set).find((l) => l.id === "01 GFL").name, "Ground");
  assert.equal(applyLevelNames(namedLevels, setLevelName(set, "01 GFL", null)).find((l) => l.id === "01 GFL").name, "01 GFL");
  assert.equal(applyLevelNames(namedLevels, {}), namedLevels);
});

test("normalizeDoc keeps only non-empty level names", () => {
  assert.deepEqual(emptyDoc().levelNames, {});
  const doc = normalizeDoc({ ...emptyDoc(), levelNames: { a: " Ground ", b: "  ", c: 3, d: null } });
  assert.deepEqual(doc.levelNames, { a: "Ground" });
});

import { levelAboveRise, defaultWallTop, planLevelOf, onPlanOf, fflLabel, isReferenceLevel } from "../level-view.js";
import { deriveDrawnWalls } from "../walls.js";

const ftf = [
  { id: "00 FOUNDATION", elevation: -0.6, floorToFloor: 0.6 },
  { id: "01 GFL", elevation: 0, floorToFloor: 3 },
  { id: "02 L1", elevation: 3, floorToFloor: 3 },
];

test("wall top rise is the gap to the next real storey, skipping reference and split levels", () => {
  const stack = [...ftf, { id: "NGL", elevation: 0.5, kind: "reference" }, { id: "Garage", elevation: -0.15, parentId: "01 GFL" }];
  assert.equal(levelAboveRise(stack, "01 GFL"), 3);
  assert.equal(levelAboveRise(stack, "02 L1"), null);
  assert.equal(levelAboveRise(applyLevelElevations(stack, { "02 L1": 3.2 }), "01 GFL"), 3.2);
});

test("a full-storey wall type defaults to level-above; others stay fixed", () => {
  assert.equal(defaultWallTop(ftf, "01 GFL", 3), "level-above");
  assert.equal(defaultWallTop(ftf, "01 GFL", 1.97), null);
  assert.equal(defaultWallTop(ftf, "02 L1", 3), null);
});

test("a drawn wall set to level-above follows a level edit; a fixed one does not", () => {
  const pack = {
    system: { wallHeight: 3 },
    levels: applyLevelElevations(ftf, { "02 L1": 3.2 }),
    skus: [{ id: "w", category: "wall", geometry: { thickness: 0.22, height: 3 } }],
  };
  const mk = (id, top) => ({ id, sku: "w", level: "01 GFL", x1: 0, y1: 0, x2: 4, y2: 0, top, baseAttach: null, baseOffset: 0 });
  const walls = deriveDrawnWalls({ segments: [mk("a", "level-above"), mk("b", null)], rooms: [] }, pack);
  assert.equal(walls.find((w) => w.id === "a").height, 3.2);
  assert.equal(walls.find((w) => w.id === "b").height, 3);
});

test("split levels draw on the parent plan and read as FFL; reference levels are not cuts", () => {
  const stack = [...ftf, { id: "Garage", name: "Garage", elevation: -0.15, parentId: "01 GFL", userSupplied: true }, { id: "NGL", elevation: -0.3, kind: "reference" }];
  assert.equal(planLevelOf(stack, "Garage"), "01 GFL");
  assert.equal(onPlanOf(stack, "Garage", "01 GFL"), true);
  assert.equal(onPlanOf(stack, "01 GFL", "Garage"), false);
  assert.equal(fflLabel(stack, "Garage"), "FFL \u22120.150");
  assert.equal(fflLabel(stack, "01 GFL"), null);
  assert.equal(isReferenceLevel(stack[4]), true);
  const ids = buildHouseStations(stack).map((s) => s.levelId);
  assert.ok(!ids.includes("NGL"));
  assert.equal(buildHouseStations(stack).find((s) => s.levelId === "Garage").kind, "floor");
  assert.ok(!storeyLevelIds(stack).includes("Garage") && !storeyLevelIds(stack).includes("NGL"));
});

test("inserting a split or reference level validates parent and persists through normalizeDoc", () => {
  const stack = [...ftf];
  assert.equal(validateLevelInsert(stack, { name: "Garage", elevation: -0.15, parentId: "01 GFL" }).ok, true);
  assert.match(validateLevelInsert(stack, { name: "G", elevation: -0.15, parentId: "zz" }).message, /does not exist/);
  assert.match(validateLevelInsert(stack, { name: "G", elevation: -0.15, parentId: "01 GFL", kind: "reference" }).message, /no parent/);
  const split = insertLevel([], { name: "Garage", elevation: -0.15, parentId: "01 GFL" });
  const ref = insertLevel([], { name: "NGL", elevation: -0.3, kind: "reference" });
  const doc = normalizeDoc({ ...emptyDoc(), levels: [...split, ...ref] });
  assert.equal(doc.levels[0].parentId, "01 GFL");
  assert.equal(doc.levels[1].kind, "reference");
  assert.equal(normalizeDoc({ ...emptyDoc(), segments: [{ id: "s", sku: "w", top: "level-above" }] }).segments[0].top, "level-above");
});
function storeyLevelIds(l) { return storeyLevels(l).map((x) => x.id); }
