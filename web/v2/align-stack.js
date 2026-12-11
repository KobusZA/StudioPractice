// The pile of sheets shown while Align is on. Each plate is one plan (a split
// page is two). Plates are grouped by floor, with the lowest floor at the
// bottom. A marked plate is shifted so its mark sits on the vertical line
// when that mark lands on the datum's mark, and off the line by the real
// distance when it does not.

const VIEW_W = 320;
const LINE_X = 214;
const KX = 0.22;
const KY = 0.46;
const THICK = 2.5;

function iso(x, y, w, d) {
  return [[x, y], [x + w, y], [x + w + d * KX, y - d * KY], [x + d * KX, y - d * KY]];
}

function facePoint(pts, u, v) {
  const [o, rt, , lf] = pts;
  return [
    o[0] + (rt[0] - o[0]) * u + (lf[0] - o[0]) * v,
    o[1] + (rt[1] - o[1]) * u + (lf[1] - o[1]) * v,
  ];
}

function pathOf(pts) {
  return pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ") + " Z";
}

function down(pts, t) {
  return pts.map(([x, y]) => [x, y + t]);
}

/**
 * `plates` are already top to bottom (highest floor first). Each one carries
 * worldW/worldH in metres, markU/markV in 0..1, delta in metres from the
 * datum mark (0 when unmarked or already on it), and flags.
 */
export function layoutAlignPlates(plates) {
  const list = plates || [];
  const maxW = Math.max(1, ...list.map((p) => p.worldW || 1));
  const sc = 118 / maxW;
  let y = 18;
  const rows = [];
  let lastFloor = null;
  const gap = list.length > 8 ? 10 : 20;
  for (const plate of list) {
    if (plate.floor !== lastFloor) {
      if (lastFloor != null) y += 6;
      rows.push({ kind: "floor", floor: plate.floor, y });
      y += 18;
      lastFloor = plate.floor;
    }
    const w = Math.max(36, (plate.worldW || 1) * sc);
    const d = Math.min(52, Math.max(18, (plate.worldH || 1) * sc * 0.42));
    const rise = d * KY;
    const baseY = y + rise;
    const pts = iso(0, baseY, w, d);
    const u = plate.marked ? plate.markU : 0.5;
    const v = plate.marked ? plate.markV : 0.5;
    const at = facePoint(pts, u, v);
    const target = LINE_X + (plate.marked ? (plate.delta || 0) * sc : 0);
    const dx = target - at[0];
    const moved = pts.map(([px, py]) => [px + dx, py]);
    const mark = facePoint(moved, u, v);
    rows.push({
      kind: "plate",
      key: plate.key,
      label: plate.label,
      marked: Boolean(plate.marked),
      datum: Boolean(plate.datum),
      active: Boolean(plate.active),
      pulse: Boolean(plate.pulse),
      pts: moved,
      mark,
      thick: THICK,
    });
    y += rise + THICK + gap;
  }
  const marked = rows.filter((r) => r.kind === "plate" && r.marked);
  const line = marked.length
    ? { x: LINE_X, y0: marked[0].mark[1] - 8, y1: marked[marked.length - 1].mark[1] + 8 }
    : null;
  return { width: VIEW_W, height: Math.max(120, y + 8), line, rows, sc };
}

function esc(text) {
  return String(text ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function shortName(name) {
  const text = String(name ?? "");
  return text.length > 18 ? `${text.slice(0, 17)}…` : text;
}

/** One line beside a page. Duplicate names in the same PDF get -1, -2, in stack order. */
function pageLines(groups) {
  const labels = [];
  for (const group of groups || []) {
    for (const sheet of group.sheets || []) labels.push(sheet.label || "");
  }
  const totals = new Map();
  for (const label of labels) totals.set(label, (totals.get(label) || 0) + 1);
  const used = new Map();
  return (sheet) => {
    const label = sheet.label || "";
    let suffix = "";
    if (totals.get(label) > 1) {
      const n = (used.get(label) || 0) + 1;
      used.set(label, n);
      suffix = `-${n}`;
    }
    const head = sheet.pageNo ? `${sheet.pageNo} ` : "";
    return `${head}${shortName(label)}${suffix}`;
  };
}

/** Draw `bitmap` (the coarse page) into a small data URL, cropped when the plate is one region. */
export function plateThumb(bitmap, plate) {
  if (!bitmap || typeof document === "undefined") return null;
  const crop = plate.crop;
  const fullW = plate.sheetPixelWidth || plate.pixelWidth || bitmap.width;
  const fullH = plate.sheetPixelHeight || plate.pixelHeight || bitmap.height;
  const sx = crop ? (crop.x / fullW) * bitmap.width : 0;
  const sy = crop ? (crop.y / fullH) * bitmap.height : 0;
  const sw = crop ? (crop.w / fullW) * bitmap.width : bitmap.width;
  const sh = crop ? (crop.h / fullH) * bitmap.height : bitmap.height;
  const k = Math.min(1, 220 / Math.max(sw, 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * k));
  canvas.height = Math.max(1, Math.round(sh * k));
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  if (!crop && plate.holes?.length) {
    const kx = canvas.width / fullW;
    const ky = canvas.height / fullH;
    g.fillStyle = "#e7e2d6";
    for (const hole of plate.holes) g.fillRect(hole.x * kx, hole.y * ky, hole.w * kx, hole.h * ky);
  }
  return { url: canvas.toDataURL("image/png"), w: canvas.width, h: canvas.height };
}

function plateSvg(row, thumb) {
  const pts = row.pts;
  const bot = down(pts, row.thick);
  const stroke = row.active ? "#011C40" : "#243044";
  const sw = row.active ? 1.8 : 1.1;
  const face = pathOf(pts);
  const id = `ap-${esc(row.key)}`;
  const o = pts[0];
  const rt = pts[1];
  const lf = pts[3];
  let image = "";
  if (thumb?.url) {
    const ax = rt[0] - o[0];
    const ay = rt[1] - o[1];
    const bx = lf[0] - o[0];
    const by = lf[1] - o[1];
    const m = `matrix(${ax / thumb.w} ${ay / thumb.w} ${bx / thumb.h} ${by / thumb.h} ${o[0]} ${o[1]})`;
    image = `<image href="${thumb.url}" width="${thumb.w}" height="${thumb.h}" preserveAspectRatio="none" transform="${m}" clip-path="url(#${id})" opacity="${row.active ? 1 : 0.82}"/>`;
  }
  const cross = row.marked
    ? `<g stroke="#941519" stroke-width="1.2" fill="none"><path d="M${(row.mark[0] - 4).toFixed(1)} ${row.mark[1].toFixed(1)} h8 M${row.mark[0].toFixed(1)} ${(row.mark[1] - 4).toFixed(1)} v8"/><circle cx="${row.mark[0].toFixed(1)}" cy="${row.mark[1].toFixed(1)}" r="2.4"/></g>`
    : "";
  const classes = ["align-plate", row.active ? "is-on" : "", row.pulse ? "is-next" : ""].filter(Boolean).join(" ");
  return `<g class="${classes}" data-key="${esc(row.key)}" role="listitem" tabindex="0" aria-label="${esc(row.label)}${row.marked ? ", marked" : ""}${row.datum ? ", stays put" : ""}">
    <clipPath id="${id}"><path d="${face}"/></clipPath>
    <path d="${pathOf([pts[1], pts[2], bot[2], bot[1]])}" fill="#c5ced8" stroke="${stroke}" stroke-width="0.6"/>
    <path d="${pathOf([pts[0], pts[1], bot[1], bot[0]])}" fill="#d5dde6" stroke="${stroke}" stroke-width="0.6"/>
    <path class="align-plate-face" d="${face}" fill="${row.active ? "#f4f7fb" : "#fbfcfe"}" stroke="${stroke}" stroke-width="${sw}"/>
    ${image}
    ${cross}
  </g>`;
}

function labelSvg(row) {
  const y = row.mark[1].toFixed(1);
  const name = shortName(row.label);
  let x = 8;
  const parts = [];
  if (row.datum) {
    parts.push(`<text x="${x}" y="${y}" fill="#011C40" font-family="Source Sans 3, Segoe UI, sans-serif" font-size="12">●</text>`);
    x += 14;
  }
  if (row.marked) {
    parts.push(`<g class="align-release" data-release="${esc(row.key)}" data-key="${esc(row.key)}" role="button" tabindex="0" aria-label="Release ${esc(row.label)}">
      <title>Release ${esc(row.label)}</title>
      <rect x="${x - 3}" y="${(row.mark[1] - 12).toFixed(1)}" width="16" height="16" fill="transparent"/>
      <text x="${x}" y="${y}" fill="#941519" font-family="Source Sans 3, Segoe UI, sans-serif" font-size="13" font-weight="700">✓</text>
    </g>`);
    x += 16;
  } else {
    parts.push(`<text x="${x}" y="${y}" fill="#5c6b7a" font-family="Source Sans 3, Segoe UI, sans-serif" font-size="12">○</text>`);
    x += 16;
  }
  parts.push(`<text class="align-plate-label" data-key="${esc(row.key)}" x="${x}" y="${y}" fill="#011C40" font-family="Source Sans 3, Segoe UI, sans-serif" font-size="12" font-weight="${row.active ? 700 : 600}">${esc(name)}</text>`);
  return parts.join("");
}

export function renderAlignStack(host, model) {
  if (!host) return;
  const layout = layoutAlignPlates(model.plates);
  const thumbOf = model.thumb || (() => null);
  const parts = [`<svg viewBox="0 0 ${layout.width} ${layout.height}" role="list" aria-label="Sheets to align">`];
  if (layout.line) {
    parts.push(`<line class="align-mark-line" x1="${layout.line.x}" y1="${layout.line.y0.toFixed(1)}" x2="${layout.line.x}" y2="${layout.line.y1.toFixed(1)}" stroke="#941519" stroke-width="1" stroke-dasharray="3 3" opacity="0.7"/>`);
  }
  for (const row of layout.rows) {
    if (row.kind === "floor") {
      parts.push(`<text x="8" y="${(row.y + 12).toFixed(1)}" fill="#5c6b7a" font-family="Source Sans 3, Segoe UI, sans-serif" font-size="11" font-weight="700">${esc(row.floor)}</text>`);
    } else {
      const plate = model.plates.find((p) => p.key === row.key);
      parts.push(plateSvg(row, plate ? thumbOf(plate) : null));
    }
  }
  for (const row of layout.rows) if (row.kind === "plate") parts.push(labelSvg(row));
  if (!layout.rows.length) {
    parts.push(`<text x="16" y="36" fill="#5c6b7a" font-family="Source Sans 3, Segoe UI, sans-serif" font-size="13">No sheets to line up.</text>`);
  }
  parts.push("</svg>");
  const sig = `${model.signature}|${layout.height}`;
  if (host.dataset.sig === sig) {
    paintAlignStackHover(host, model.hoverKey);
    return;
  }
  host.dataset.sig = sig;
  host.innerHTML = parts.join("");
  host.querySelector("svg")?.addEventListener("click", (event) => {
    const release = event.target.closest("[data-release]");
    if (release) {
      model.onRelease?.(release.dataset.release);
      return;
    }
    const node = event.target.closest("[data-key]");
    if (node) model.onPick?.(node.dataset.key);
  });
  host.querySelector("svg")?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const release = event.target.closest("[data-release]");
    if (release) {
      event.preventDefault();
      model.onRelease?.(release.dataset.release);
      return;
    }
    const node = event.target.closest("[data-key]");
    if (!node) return;
    event.preventDefault();
    model.onPick?.(node.dataset.key);
  });
  host.querySelector("svg")?.addEventListener("pointerover", (event) => {
    const node = event.target.closest("[data-key]");
    model.onHover?.(node?.dataset.key || null);
  });
  host.querySelector("svg")?.addEventListener("pointerleave", () => model.onHover?.(null));
  paintAlignStackHover(host, model.hoverKey);
}

/**
 * One stack of every sheet in a PDF. Levels run highest first; each level name
 * sits on the left with a bracket over that level's sheets. Sheets with no
 * level are the last bracket. Nothing here shifts a plate onto an alignment
 * line: that is the align tool's stack.
 */
export function layoutPageStack(groups) {
  const rows = [];
  const lineOf = pageLines(groups);
  let y = 18;
  for (const group of groups || []) {
    const sheets = group.sheets || [];
    if (!sheets.length) continue;
    const top = y;
    for (const sheet of sheets) {
      const aspect = (sheet.pixelHeight || 1) / Math.max(1, sheet.pixelWidth || 1);
      const d = Math.min(54, Math.max(24, 108 * aspect * 0.5));
      const rise = d * KY;
      const pts = iso(PLATE_X, y + rise, PLATE_W, d);
      rows.push({
        kind: "plate",
        key: sheet.key,
        label: sheet.label,
        line: lineOf(sheet),
        roleText: sheet.roleText || "",
        pageNo: sheet.pageNo || "",
        hidden: Boolean(sheet.hidden),
        active: Boolean(sheet.active),
        pts,
        thick: THICK,
      });
      y += rise + THICK + (sheets.length > 8 ? 12 : 18);
    }
    rows.push({
      kind: "bracket",
      name: group.name,
      unused: Boolean(group.unused),
      y0: top + 2,
      y1: y - (sheets.length > 8 ? 12 : 18) + THICK,
    });
    y += 8;
  }
  return { width: STACK_W, height: Math.max(72, y + 6), rows };
}

const STACK_W = 340;
const PLATE_W = 112;
const PLATE_X = 188;

function pagePlateSvg(row, thumb) {
  const pts = row.pts;
  const bot = down(pts, row.thick);
  const stroke = row.active ? "#011C40" : "#243044";
  const sw = row.active ? 1.8 : 1.1;
  const face = pathOf(pts);
  const id = `sp-${esc(row.key)}`;
  const o = pts[0];
  const rt = pts[1];
  const lf = pts[3];
  let image = "";
  if (thumb?.url) {
    const ax = rt[0] - o[0];
    const ay = rt[1] - o[1];
    const bx = lf[0] - o[0];
    const by = lf[1] - o[1];
    const m = `matrix(${ax / thumb.w} ${ay / thumb.w} ${bx / thumb.h} ${by / thumb.h} ${o[0]} ${o[1]})`;
    image = `<image href="${thumb.url}" width="${thumb.w}" height="${thumb.h}" preserveAspectRatio="none" transform="${m}" clip-path="url(#${id})" opacity="${row.hidden ? 0.35 : 0.95}"/>`;
  }
  const dash = row.hidden ? ' stroke-dasharray="4 2.5"' : "";
  return `<g class="sheet-plate${row.active ? " is-on" : ""}${row.hidden ? " is-hidden" : ""}" data-key="${esc(row.key)}" role="listitem" tabindex="0" aria-label="${esc(row.label)}, page ${esc(row.pageNo)}, ${esc(row.roleText)}">
    <clipPath id="${id}"><path d="${face}"/></clipPath>
    <path d="${pathOf([pts[1], pts[2], bot[2], bot[1]])}" fill="#c5ced8" stroke="${stroke}" stroke-width="0.6"/>
    <path d="${pathOf([pts[0], pts[1], bot[1], bot[0]])}" fill="#d5dde6" stroke="${stroke}" stroke-width="0.6"/>
    <path d="${face}" fill="${row.active ? "#f4f7fb" : "#fbfcfe"}" stroke="${stroke}" stroke-width="${sw}"${dash}/>
    ${image}
    <path d="${face}" fill="${row.active ? "rgba(1,28,64,0.06)" : "none"}" stroke="${stroke}" stroke-width="${sw}"${dash}/>
  </g>`;
}

function pageLabelSvg(row) {
  const y = ((row.pts[0][1] + row.pts[3][1]) / 2).toFixed(1);
  return `<g class="sheet-plate-label" data-key="${esc(row.key)}" tabindex="0">
    <text x="128" y="${y}" text-anchor="middle" dominant-baseline="middle" fill="${row.active ? "#941519" : "#011C40"}" font-family="Source Sans 3, Segoe UI, sans-serif" font-size="11" font-weight="${row.active ? 700 : 600}">${esc(row.line)}</text>
  </g>`;
}

function bracketSvg(row) {
  const stroke = row.unused ? "#8a93a3" : "#011C40";
  const dash = row.unused ? ' stroke-dasharray="3 3"' : "";
  const mid = (row.y0 + row.y1) / 2;
  return `<g aria-hidden="true">
    <path d="M72 ${row.y0.toFixed(1)} H64 V${row.y1.toFixed(1)} H72" fill="none" stroke="${stroke}" stroke-width="1.6"${dash}/>
    <text x="58" y="${mid.toFixed(1)}" text-anchor="end" dominant-baseline="middle" fill="${stroke}" font-family="Source Sans 3, Segoe UI, sans-serif" font-size="11" font-weight="700">${esc(row.name)}</text>
  </g>`;
}

/** Draw the page stack. `model.thumb(sheet)` supplies a cropped plate image. Clicks call `model.onPick(key)`. */
export function renderPageStack(host, model) {
  if (!host) return;
  const layout = layoutPageStack(model.groups);
  const thumbOf = model.thumb || (() => null);
  const parts = [`<svg class="sheet-page-svg" viewBox="-8 0 338 ${layout.height}" role="list" aria-label="Sheets in this PDF">`];
  for (const row of layout.rows) {
    if (row.kind === "bracket") parts.push(bracketSvg(row));
    else {
      const sheet = (model.sheets || []).find((item) => item.key === row.key);
      parts.push(pagePlateSvg(row, sheet ? thumbOf(sheet) : null));
    }
  }
  for (const row of layout.rows) if (row.kind === "plate") parts.push(pageLabelSvg(row));
  if (!layout.rows.length) {
    parts.push(`<text x="16" y="36" fill="#5c6b7a" font-family="Source Sans 3, Segoe UI, sans-serif" font-size="13">No sheets in this PDF.</text>`);
  }
  parts.push("</svg>");
  const sig = `${model.signature}|${layout.height}`;
  if (host.dataset.sig === sig && host.querySelector("svg")) return;
  host.dataset.sig = sig;
  host.innerHTML = parts.join("");
  const svg = host.querySelector("svg");
  svg?.addEventListener("click", (event) => {
    const node = event.target.closest("[data-key]");
    if (node) model.onPick?.(node.dataset.key);
  });
  svg?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const node = event.target.closest("[data-key]");
    if (!node) return;
    event.preventDefault();
    model.onPick?.(node.dataset.key);
  });
}

export function paintAlignStackHover(host, key) {
  if (!host) return;
  host.querySelectorAll(".align-plate").forEach((el) => {
    el.classList.toggle("is-hover", Boolean(key) && el.dataset.key === key);
  });
}
