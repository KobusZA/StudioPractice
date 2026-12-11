// Type window for a door, window or plain opening.
//
// The Plan tab draws the symbol the plan draws. The Elevation tab shows the
// elevation: a crop from the template sheet (branding/Bos Templates.pdf,
// page 1) for a door or window, or the drawn opening and arch. A type with
// no picture keeps the empty Elevation tab.

import { isArchHead, doorAction } from "./openings.js";

const SHEET = {
  single: "type-sheets/single.png",
  double: "type-sheets/double.png",
  sliding: "type-sheets/sliding.png",
  barn: "type-sheets/barn.png",
  pocket: "type-sheets/pocket.png",
  stack: "type-sheets/stack.png",
  "double-stack": "type-sheets/double-stack.png",
  fixed: "type-sheets/fixed.png",
  casement: "type-sheets/casement.png",
  opening: "type-sheets/opening.png",
  arch: "type-sheets/arch.png",
};

function labelOf(sku) {
  return `${sku?.family || ""} ${sku?.name || ""}`;
}

/**
 * Which elevation this type shows. Doors and windows use the template
 * sheet. A plain opening and an arch use the drawn elevations. Null when
 * there is no picture (a garage door, a blank window).
 */
export function sheetDrawingKey(sku) {
  const name = labelOf(sku);
  if (sku?.category === "window") {
    if (/casement/i.test(name)) return "casement";
    if (/fixed|picture/i.test(name)) return "fixed";
    return null;
  }
  if (sku?.category === "opening") return isArchHead(sku) ? "arch" : "opening";
  if (sku?.category !== "door") return null;
  if (/double[\s-]*stack/i.test(name)) return "double-stack";
  if (/\bbarn\b/i.test(name)) return "barn";
  if (/\bstack/i.test(name)) return "stack";
  const action = doorAction(sku);
  if (action === "sliding") return "sliding";
  if (action === "pocket") return "pocket";
  if (action === "garage") return null;
  if (/double/i.test(name)) return "double";
  if (action === "swing") return "single";
  return null;
}

/** URL of the sheet elevation, relative to the planner page. */
export function sheetDrawingSrc(sku) {
  const key = sheetDrawingKey(sku);
  return key ? SHEET[key] : null;
}

/**
 * How this type is drawn on the plan: "swing", "sliding", "pocket",
 * "garage", "window", "opening" or "arch". Null for anything else.
 */
export function openingPlanKind(sku) {
  if (!sku) return null;
  if (sku.category === "window") return "window";
  if (sku.category === "opening") return isArchHead(sku) ? "arch" : "opening";
  if (sku.category === "door") return doorAction(sku);
  return null;
}

function mmText(metres) {
  return `${Math.round((Number(metres) || 0) * 1000)} mm`;
}

/**
 * Draw the plan symbol into a CSS-pixel context. Returns false when this
 * type is not a door, window or opening.
 */
export function paintOpeningPlan(ctx, sku, viewW, viewH) {
  const kind = openingPlanKind(sku);
  if (!kind || !(viewW > 1) || !(viewH > 1)) return false;
  const width = Number(sku.geometry?.width) > 0 ? sku.geometry.width : 0.9;
  const thick = 0.22;
  const side = Math.max(0.4, width * 0.35);
  const span = width + side * 2;
  // Fit the symbol, then draw it a fifth smaller and sit the whole
  // figure (leaf, wall and dimension) in the middle of the frame.
  const padX = 48;
  const marginTop = 52;
  const marginBottom = 76;
  const wallY = Math.max(marginTop + 48, viewH - marginBottom);
  const roomAbove = wallY - marginTop;
  const scaleW = (viewW - padX * 2) / span;
  const scaleH = roomAbove / (kind === "swing" ? width + thick / 2 : thick);
  const scale = (kind === "swing" ? Math.min(scaleW, scaleH) : scaleW) * 0.72;
  const ox = (viewW - span * scale) / 2;
  const risePx = (kind === "swing" ? width : Math.max(thick / 2, kind === "window" ? 0.08 : 0)) * scale;
  const belowPx = (thick / 2) * scale + 42;
  const oy = viewH / 2 + (risePx - belowPx) / 2;
  const xOf = (metres) => ox + metres * scale;
  const yOf = (metres) => oy - metres * scale;

  ctx.clearRect(0, 0, viewW, viewH);
  ctx.save();
  ctx.lineCap = "butt";
  ctx.lineJoin = "round";

  const top = yOf(thick / 2);
  const bot = yOf(-thick / 2);
  const bar = (from, to) => {
    ctx.fillStyle = "#1a1612";
    ctx.fillRect(xOf(from), top, (to - from) * scale, bot - top);
  };
  bar(0, side);
  bar(side + width, span);

  const a = side;
  const b = side + width;
  const ink = kind === "window" ? "#3a5f7a" : "#941519";
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;

  if (kind === "window") {
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(xOf(a), yOf(0));
    ctx.lineTo(xOf(b), yOf(0));
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(xOf((a + b) / 2), yOf(0.08));
    ctx.lineTo(xOf((a + b) / 2), yOf(-0.08));
    ctx.stroke();
  } else if (kind === "swing") {
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(xOf(a), yOf(0));
    ctx.lineTo(xOf(a), yOf(width));
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(xOf(a), yOf(0), width * scale, 0, -Math.PI / 2, true);
    ctx.stroke();
  } else if (kind === "garage" || kind === "sliding" || kind === "pocket") {
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(xOf(a), yOf(0));
    ctx.lineTo(xOf(b), yOf(0));
    ctx.stroke();
    const off = thick * 0.25;
    if (kind === "garage") {
      ctx.setLineDash([6, 4]);
      for (const sign of [1, -1]) {
        ctx.beginPath();
        ctx.moveTo(xOf(a), yOf(sign * off));
        ctx.lineTo(xOf(b), yOf(sign * off));
        ctx.stroke();
      }
      ctx.setLineDash([]);
    } else {
      const mid = (a + b) / 2;
      ctx.beginPath();
      ctx.moveTo(xOf(a), yOf(off));
      ctx.lineTo(xOf(mid), yOf(off));
      ctx.moveTo(xOf(mid), yOf(-off));
      ctx.lineTo(xOf(b), yOf(-off));
      ctx.stroke();
    }
  }

  const labelY = bot + 22;
  ctx.strokeStyle = "#5c5348";
  ctx.fillStyle = "#5c5348";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(xOf(a), labelY);
  ctx.lineTo(xOf(b), labelY);
  ctx.stroke();
  for (const at of [a, b]) {
    ctx.beginPath();
    ctx.moveTo(xOf(at), labelY - 4);
    ctx.lineTo(xOf(at), labelY + 4);
    ctx.stroke();
  }
  ctx.font = '12px "Source Sans 3", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText(mmText(width), xOf((a + b) / 2), labelY + 6);
  ctx.restore();
  return true;
}
