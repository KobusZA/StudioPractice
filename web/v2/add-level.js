// One "Add level" command. The template's storeys are suggestions: the next
// one it defines is offered by name and height, and taking it reveals that
// storey (so its floor-to-ceiling and the rest come with it). Any other name,
// height, split or reference becomes a level of the job's own. There is no
// cap: the template is the default stack, not the limit (PHILOSOPHY.md).
//
// A new job starts L0 = 0 and L1 = +3 000, named the way the architect is
// taught. The foundation below L0 stays.

import {
  floorsShown,
  storeyLevels,
  templateStoreyLevels,
  validateLevelInsert,
  visibleLevels,
} from "./level-view.js";
import { suggestLevelName } from "./section-levels.js";

/** Floor-to-floor offered above the top storey when nothing else says. */
export const DEFAULT_STOREY_HEIGHT_M = 3;

const EPS = 1e-6;

const L_NAME = /^L\d+$/i;

/** The template storey Add level would reveal next, or null. */
export function nextTemplateStorey(levels, floorsRevealed) {
  return templateStoreyLevels(levels)[1 + floorsShown(levels, floorsRevealed)] || null;
}

/**
 * What Add level fills its fields with: `{ name, elevation, templateId }`.
 * The next template storey when there is one above the top storey on screen,
 * otherwise the top storey plus its floor-to-floor (3 000 when unknown).
 * A job named L0, L1… keeps that naming; otherwise the template's name.
 */
export function nextLevelSuggestion(levels, floorsRevealed) {
  const shown = visibleLevels(levels, floorsRevealed);
  const storeys = storeyLevels(shown);
  const top = storeys.at(-1) || null;
  const next = nextTemplateStorey(levels, floorsRevealed);
  const others = (levels || []).filter((l) => l.id !== next?.id);
  const lNaming = storeys.length > 0 && storeys.every((l) => L_NAME.test(String(l.name ?? "")));
  if (next && (!top || next.elevation > top.elevation + EPS)) {
    return {
      name: lNaming ? suggestLevelName(others, next.elevation) : next.name || next.id,
      elevation: next.elevation,
      templateId: next.id,
    };
  }
  const step = Number.isFinite(top?.floorToFloor) && top.floorToFloor > 0 ? top.floorToFloor : DEFAULT_STOREY_HEIGHT_M;
  const elevation = Math.round(((top?.elevation ?? 0) + step) * 1000) / 1000;
  return { name: suggestLevelName(levels, elevation), elevation, templateId: null };
}

/**
 * How a typed level joins the job: `{ kind: "reveal", levelId }` when it is
 * a plain storey that fits where the next template storey would go (above
 * the top storey on screen, below the template storey after it), else
 * `{ kind: "insert" }`. Splits and reference levels are always the job's own.
 */
export function addLevelPlan(levels, floorsRevealed, spec) {
  if (spec?.kind || spec?.parentId) return { kind: "insert" };
  const next = nextTemplateStorey(levels, floorsRevealed);
  if (!next) return { kind: "insert" };
  const elevation = Number(spec?.elevation);
  if (!Number.isFinite(elevation)) return { kind: "insert" };
  const top = storeyLevels(visibleLevels(levels, floorsRevealed)).at(-1);
  const template = templateStoreyLevels(levels);
  const after = template[template.indexOf(next) + 1];
  if (top && elevation <= top.elevation + EPS) return { kind: "insert" };
  if (after && elevation >= after.elevation - EPS) return { kind: "insert" };
  return { kind: "reveal", levelId: next.id };
}

/** Whether `spec` may be added under `plan`, one message per cause. A
 * revealed storey is not checked against itself. */
export function validateAddLevel(levels, plan, spec) {
  const against = plan?.kind === "reveal" ? (levels || []).filter((l) => l.id !== plan.levelId) : levels;
  return validateLevelInsert(against, spec);
}

/**
 * Reveal the template storey `plan` names, laying the typed name and height
 * over it where they differ. Mutates `doc`. `levels` is the stack as seen.
 */
export function applyLevelReveal(doc, levels, plan, spec) {
  const level = (levels || []).find((l) => l.id === plan.levelId);
  if (!doc || !level) return doc;
  doc.floorsRevealed = floorsShown(levels, doc.floorsRevealed) + 1;
  const name = String(spec.name ?? "").trim();
  if (name && name !== level.name) doc.levelNames = { ...(doc.levelNames || {}), [level.id]: name };
  const elevation = Number(spec.elevation);
  if (Number.isFinite(elevation) && Math.abs(elevation - level.elevation) > EPS) {
    doc.levelElevations = { ...(doc.levelElevations || {}), [level.id]: elevation };
  }
  return doc;
}

/**
 * Give a new job its starting levels, once: the ground storey named L0 and
 * the template's next storey shown as L1 at +3 000 (a level of the job's own
 * when the template defines no second storey). Guarded by
 * `doc.levelsStart === "pending"`, which only a newly minted job carries.
 * Returns true when it changed the job. `templateLevels` is the template's
 * stack without the job's overrides.
 */
export function applyStartingLevels(doc, templateLevels) {
  if (!doc || doc.levelsStart !== "pending") return false;
  doc.levelsStart = "done";
  const storeys = templateStoreyLevels(templateLevels);
  const ground = storeys[0];
  if (!ground) return true;
  const names = { ...(doc.levelNames || {}) };
  if (ground.name !== "L0") names[ground.id] = "L0";
  const second = storeys[1];
  if (second) {
    if (second.name !== "L1") names[second.id] = "L1";
    const elevation = ground.elevation + DEFAULT_STOREY_HEIGHT_M;
    if (Math.abs(second.elevation - elevation) > EPS) {
      doc.levelElevations = { ...(doc.levelElevations || {}), [second.id]: elevation };
    }
    doc.floorsRevealed = Math.max(1, doc.floorsRevealed || 0);
  } else if (!(doc.levels || []).some((l) => l.id === "L1")) {
    doc.levels = [
      ...(doc.levels || []),
      {
        id: "L1",
        name: "L1",
        elevation: ground.elevation + DEFAULT_STOREY_HEIGHT_M,
        floorToFloor: null,
        floorToCeiling: null,
        userSupplied: true,
      },
    ];
  }
  doc.levelNames = names;
  return true;
}
