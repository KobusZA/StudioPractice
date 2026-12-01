import { test } from "node:test";
import assert from "node:assert/strict";

import {
  addLevelPlan,
  applyLevelReveal,
  applyStartingLevels,
  nextLevelSuggestion,
  validateAddLevel,
} from "../add-level.js";
import { applyLevelElevations, applyLevelNames, mergedLevels, visibleLevels } from "../level-view.js";
import { emptyDoc, normalizeDoc } from "../model.js";

const template = [
  { id: "00 FOUNDATION", name: "00 FOUNDATION", elevation: -0.6, floorToFloor: 0.6 },
  { id: "01 GFL", name: "01 GFL", elevation: 0, floorToFloor: 3 },
  { id: "02 L1", name: "02 L1", elevation: 3, floorToFloor: 3 },
  { id: "03 L2", name: "03 L2", elevation: 6, floorToFloor: 2.8 },
];

function seen(doc, levels = template) {
  return applyLevelNames(applyLevelElevations(mergedLevels(levels, doc.levels), doc.levelElevations || {}), doc.levelNames || {});
}

test("a new job starts with L0 at 0 and L1 at +3 000, foundation kept", () => {
  const doc = emptyDoc();
  assert.equal(doc.levelsStart, "pending");
  assert.equal(applyStartingLevels(doc, template), true);
  assert.equal(doc.levelsStart, "done");
  const shown = visibleLevels(seen(doc), doc.floorsRevealed);
  assert.deepEqual(shown.map((l) => [l.id, l.name, l.elevation]), [
    ["00 FOUNDATION", "00 FOUNDATION", -0.6],
    ["01 GFL", "L0", 0],
    ["02 L1", "L1", 3],
  ]);
  assert.equal(applyStartingLevels(doc, template), false, "it runs once");
});

test("a template whose second storey is not at 3 000 is moved there; one with none gets its own L1", () => {
  const tall = template.map((l) => (l.id === "02 L1" ? { ...l, elevation: 3.2 } : l));
  const doc = emptyDoc();
  applyStartingLevels(doc, tall);
  assert.equal(doc.levelElevations["02 L1"], 3);

  const single = emptyDoc();
  applyStartingLevels(single, template.slice(0, 2));
  assert.deepEqual(single.levels.map((l) => [l.id, l.elevation, l.userSupplied]), [["L1", 3, true]]);
  assert.equal(single.floorsRevealed, 0);
});

test("an existing job keeps the levels it had", () => {
  const old = normalizeDoc({ floorsRevealed: 2, levelNames: { "01 GFL": "Ground" } });
  assert.equal(old.levelsStart, null);
  assert.equal(applyStartingLevels(old, template), false);
  assert.equal(old.floorsRevealed, 2);
  assert.deepEqual(old.levelNames, { "01 GFL": "Ground" });
  assert.equal(normalizeDoc({ levelsStart: "done" }).levelsStart, "done");
  assert.equal(normalizeDoc({ levelsStart: "pending" }).levelsStart, "pending");
});

test("Add level suggests the template's next storey, named the way the job names its levels", () => {
  const doc = emptyDoc();
  applyStartingLevels(doc, template);
  assert.deepEqual(nextLevelSuggestion(seen(doc), doc.floorsRevealed), { name: "L2", elevation: 6, templateId: "03 L2" });
  assert.deepEqual(nextLevelSuggestion(template, 1), { name: "03 L2", elevation: 6, templateId: "03 L2" });
});

test("past the template's storeys, Add level suggests the top storey plus its floor-to-floor", () => {
  assert.deepEqual(nextLevelSuggestion(template, 2), { name: "L3", elevation: 8.8, templateId: null });
  const own = mergedLevels(template.slice(0, 2), [{ id: "Loft", name: "Loft", elevation: 3, userSupplied: true }]);
  assert.deepEqual(nextLevelSuggestion(own, 0), { name: "L2", elevation: 6, templateId: null }, "an unknown floor-to-floor is 3 000");
});

test("taking the suggestion reveals the template storey; a typed name or height is laid over it", () => {
  const doc = emptyDoc();
  applyStartingLevels(doc, template);
  const levels = seen(doc);
  const spec = { name: "L2", elevation: 6.3 };
  const plan = addLevelPlan(levels, doc.floorsRevealed, spec);
  assert.deepEqual(plan, { kind: "reveal", levelId: "03 L2" });
  assert.equal(validateAddLevel(levels, plan, spec).ok, true);
  applyLevelReveal(doc, levels, plan, spec);
  assert.equal(doc.floorsRevealed, 2);
  assert.equal(doc.levelNames["03 L2"], "L2");
  assert.equal(doc.levelElevations["03 L2"], 6.3);
  assert.deepEqual(doc.levels, [], "no level of the job's own was made");
});

test("a split, a reference, or a height below the top storey is a level of the job's own", () => {
  assert.equal(addLevelPlan(template, 1, { name: "Mezz", elevation: 1.5 }).kind, "insert");
  assert.equal(addLevelPlan(template, 1, { name: "Step", elevation: 6, parentId: "02 L1" }).kind, "insert");
  assert.equal(addLevelPlan(template, 1, { name: "NGL", elevation: 6, kind: "reference" }).kind, "insert");
  assert.equal(addLevelPlan(template, 2, { name: "L3", elevation: 9 }).kind, "insert", "the template has nothing left");
});

test("the revealed storey is not a clash with itself, but other levels still are", () => {
  const plan = addLevelPlan(template, 1, { name: "03 L2", elevation: 6 });
  assert.equal(validateAddLevel(template, plan, { name: "03 L2", elevation: 6 }).ok, true);
  const clash = validateAddLevel(template, plan, { name: "02 L1", elevation: 6 });
  assert.equal(clash.ok, false);
  assert.match(clash.message, /already exists/);
});
