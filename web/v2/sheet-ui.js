// DOM for multi-page plan sets: the import dialog, the sheet name and printed
// scale on the plan, the reference panel for elevations and sections, and the
// small status bar ("sharpening", "re-pick the PDF").
//
// ui.js owns the planner state; this module is handed what it needs through
// `ctx` so it never imports underlay.js itself - ui.js imports that module with
// a cache-busting query, and a second import under another URL would be a
// second copy of the bitmaps.

import {
  REFERENCE_DPI,
  PLACEABLE_KINDS,
  PRINTED_SCALES,
  addSource,
  applyRevision,
  matchRevision,
  pagesOfSource,
  pdfPageOf,
  removeSource,
  replaceSource,
  sourceLoss,
  sourceOf,
  applyCorrectionToOthers,
  cleanSheetTitle,
  createSheetSet,
  defaultLevelForKind,
  formatPrintedScale,
  guessPrintedScale,
  cutHoles,
  isPlanPage,
  movePageToLevel,
  movePlansOnLevel,
  pagesForLevel,
  regionsOf,
  regionForLevel,
  moveRegionToLevel,
  removeRegion,
  setRegionLevel,
  setSheetShown,
  setSheetType,
  scaleRecordOf,
  takePageOffLevel,
  parsePrintedScale,
  parseSheetKind,
  placePage,
  recordCalibration,
  setSheetSetHidden,
  unplaceLoss,
  unplacePage,
  referenceDistanceMetres,
  correctionFactor,
  sameSheetGeometry,
  setCeilingHeight,
  setPageScale,
  suggestPrintedScale,
} from "./sheet-set.js";
import { plateThumb, renderPageStack } from "./align-stack.js?v=20261211-sheet-copper";

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

/** Closed field plus an open list, as the second dropdown in red-usage-mock.html. */
const openFieldMenus = new Set();
let fieldMenusBound = false;

function menuChevron() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M2.5 4.5 6 8l3.5-3.5");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.4");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

function closeFieldMenu(menu) {
  const btn = menu.querySelector(".field-menu-btn");
  const list = menu.querySelector(".field-menu-list");
  if (!btn || !list || list.hidden) return;
  btn.setAttribute("aria-expanded", "false");
  list.hidden = true;
  openFieldMenus.delete(menu);
}

function positionFieldMenu(menu) {
  const btn = menu.querySelector(".field-menu-btn");
  const list = menu.querySelector(".field-menu-list");
  if (!btn || !list || list.hidden) return;
  const box = btn.getBoundingClientRect();
  list.style.left = `${box.left}px`;
  list.style.minWidth = `${box.width}px`;
  list.style.top = `${box.bottom + 4}px`;
  const placed = list.getBoundingClientRect();
  if (placed.bottom > window.innerHeight - 8) list.style.top = `${Math.max(8, box.top - placed.height - 4)}px`;
  const wide = list.getBoundingClientRect();
  if (wide.right > window.innerWidth - 8) list.style.left = `${Math.max(8, window.innerWidth - wide.width - 8)}px`;
}

function bindFieldMenus() {
  if (fieldMenusBound || typeof document === "undefined") return;
  fieldMenusBound = true;
  document.addEventListener("pointerdown", (e) => {
    for (const menu of [...openFieldMenus]) {
      if (!menu.contains(e.target)) closeFieldMenu(menu);
    }
  }, true);
  document.addEventListener("scroll", () => {
    for (const menu of openFieldMenus) positionFieldMenu(menu);
  }, true);
  window.addEventListener("resize", () => {
    for (const menu of openFieldMenus) positionFieldMenu(menu);
  });
}

function createFieldMenu(ariaLabel, onChange) {
  bindFieldMenus();
  const label = h("span", { class: "field-menu-label" });
  const btn = h("button", {
    type: "button",
    class: "field-menu-btn",
    "aria-label": ariaLabel,
    "aria-haspopup": "listbox",
    "aria-expanded": "false",
  }, label, menuChevron());
  const list = h("ul", { class: "field-menu-list", role: "listbox", hidden: true });
  const menu = h("div", { class: "field-menu" }, btn, list);
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = btn.getAttribute("aria-expanded") === "true";
    for (const other of [...openFieldMenus]) if (other !== menu) closeFieldMenu(other);
    if (open) {
      closeFieldMenu(menu);
      return;
    }
    btn.setAttribute("aria-expanded", "true");
    list.hidden = false;
    openFieldMenus.add(menu);
    positionFieldMenu(menu);
    list.querySelector("[aria-selected='true']")?.focus();
  });
  const onEscape = (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    closeFieldMenu(menu);
    btn.focus();
  };
  btn.addEventListener("keydown", onEscape);
  list.addEventListener("keydown", onEscape);
  menu.setOptions = (options, value) => {
    const current = options.find((o) => o.value === value);
    label.textContent = current?.text || "";
    list.replaceChildren(...options.map((o) => {
      const opt = h("button", {
        type: "button",
        role: "option",
        "aria-selected": o.value === value ? "true" : "false",
        text: o.text,
      });
      opt.addEventListener("click", (e) => {
        e.stopPropagation();
        closeFieldMenu(menu);
        onChange(o.value);
      });
      return h("li", {}, opt);
    }));
    if (!list.hidden) positionFieldMenu(menu);
  };
  return menu;
}

/**
 * ctx: {
 *   doc(), levels() -> [{id, name, floorToCeiling}], activeLevel(),
 *   mount (element for the status chips),
 *   underlay: { openPdf, renderThumbnail, discardPendingPdf, commitPendingPdf, adoptSheetSet,
 *               ensureSheetBitmap, chooseSheet, hasOpenPdf, sheetSetNeedsPdf,
 *               renderReferencePage, setSharpListener, ensurePageLinework, snapReferencePixel },
 *   pdfSnap: { enabled, setEnabled, available, status, stats },
 *   setStatus(text, tone), changed() (persist, redraw), levelsChanged(), addFloor(), canAddFloor()
 * }
 */
export function createSheetUi(ctx) {
  const api = ctx.underlay;

  // --- status bar -----------------------------------------------------------
  const sharpChip = h("span", { class: "sheet-set-chip", hidden: true, text: "Sharpening…" });
  const repickText = h("span", { text: "Plan PDF not loaded." });
  const repickButton = h("button", { type: "button", text: "Choose PDF…", onclick: () => pickPdfFile(repick) });
  const repickBar = h("div", { class: "sheet-set-repick", hidden: true }, repickText, repickButton);
  // One stack for the PDF, then the editor for the selected sheet.
  const sheetStack = h("div", { class: "sheet-page-stack" });
  const sheetEditor = h("div", { class: "sheet-page-editor" });
  const sheetsChevron = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  sheetsChevron.setAttribute("class", "sheet-set-list-chevron");
  sheetsChevron.setAttribute("viewBox", "0 0 16 16");
  sheetsChevron.setAttribute("width", "13");
  sheetsChevron.setAttribute("height", "13");
  sheetsChevron.setAttribute("aria-hidden", "true");
  const sheetsChevronPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
  sheetsChevronPath.setAttribute("d", "M3.2 5.2h9.6L8 12z");
  sheetsChevronPath.setAttribute("fill", "currentColor");
  sheetsChevron.append(sheetsChevronPath);
  const sheetsToggle = h("button", {
    type: "button",
    class: "sheet-set-list-head",
    "aria-expanded": "true",
    title: "Collapse the sheet list",
    onclick: () => {
      const collapsed = sheetsCard.classList.toggle("is-collapsed");
      sheetsToggle.setAttribute("aria-expanded", String(!collapsed));
      sheetsToggle.title = collapsed ? "Expand the sheet list" : "Collapse the sheet list";
    },
  }, "Sheets", sheetsChevron);
  const sheetsClose = h("button", {
    type: "button",
    class: "sheet-set-list-close",
    title: "Close the sheet list",
    "aria-label": "Close sheet list",
    text: "\u00d7",
    onclick: (e) => {
      e.stopPropagation();
      setListVisible(false);
    },
  });
  const sheetsHead = h("div", { class: "sheet-set-list-bar" }, sheetsToggle, sheetsClose);
  const sheetsCard = h("div", { class: "sheet-set-card", hidden: true }, sheetsHead, sheetStack, sheetEditor);
  const loadChip = h("span", { class: "sheet-set-chip", hidden: true });
  const uploadText = h("span", { text: "Saving plan file…" });
  const retryButton = h("button", { type: "button", text: "Retry", hidden: true });
  const uploadChip = h("span", { class: "sheet-set-chip is-upload", hidden: true, role: "status" }, uploadText, retryButton);
  const chips = h("div", { class: "sheet-set-chips" }, repickBar, loadChip, uploadChip, sharpChip);
  const bar = h("div", { class: "sheet-set-status" }, chips, sheetsCard);

  // --- saving the plan file ---------------------------------------------------
  // The sheet is already on screen; this only tracks the upload behind it.
  let uploading = false;
  let uploadFailed = false;
  window.addEventListener("beforeunload", (e) => {
    if (!uploading && !uploadFailed) return;
    e.preventDefault();
    e.returnValue = "The plan file is not on the project yet.";
  });

  /**
   * Run `run(onProgress)` (resolves with the stored id, null on failure, undefined
   * when there was nothing to store) behind a "Saving plan file…" chip. On failure
   * the chip offers Retry; the caller has already put the explanation in the status line.
   */
  async function trackUpload(run) {
    uploading = true;
    uploadFailed = false;
    retryButton.hidden = true;
    uploadText.textContent = "Saving plan file…";
    uploadChip.hidden = false;
    let result;
    try {
      result = await run((pct) => {
        uploadText.textContent = `Saving plan file… ${pct}%`;
      });
    } catch {
      result = null;
    }
    uploading = false;
    if (result === null) {
      uploadFailed = true;
      uploadText.textContent = "Plan file not saved.";
      retryButton.hidden = false;
      retryButton.onclick = () => trackUpload(run);
    } else {
      uploadChip.hidden = true;
      ctx.changed();
    }
    return result;
  }

  /** What replacing the current underlay would throw away, in words. Empty when there is nothing there. */
  function underlayLoss() {
    const doc = ctx.doc();
    const set = doc.sheetSet;
    if (set) {
      const placed = set.pages.filter((p) => p.placement);
      const parts = [`${placed.length} placed sheet${placed.length === 1 ? "" : "s"}`];
      const verified = placed.filter((p) => p.verified).length;
      const marks = set.pages.filter((p) => p.anchor).length;
      const heights = Object.keys(set.ceilingHeights || {}).length;
      if (verified) parts.push(`${verified} scale check${verified === 1 ? "" : "s"}`);
      if (marks) parts.push(`${marks} alignment mark${marks === 1 ? "" : "s"}`);
      if (heights) parts.push(`${heights} ceiling height${heights === 1 ? "" : "s"}`);
      const names = (set.sources || []).map((s) => s.name);
      return { what: names.length > 1 ? `${names.length} plan files (${names.join(", ")})` : (names[0] || set.pdfName || "The current plan set"), parts };
    }
    if (doc.underlay) {
      const satellite = doc.underlay.source?.type === "satellite";
      return { what: satellite ? "The satellite view" : (doc.underlay.name || "The current image"), parts: [satellite ? "its placement" : "its scale and position"] };
    }
    return null;
  }

  /** Ask before an import takes the place of anything already on the plan. Resolves true to go ahead. */
  async function confirmReplace() {
    const loss = underlayLoss();
    if (!loss) return true;
    const list = loss.parts.length > 1 ? `${loss.parts.slice(0, -1).join(", ")} and ${loss.parts.at(-1)}` : loss.parts[0];
    const choice = await ask({
      title: "Replace the current underlay?",
      message: `${loss.what} will be replaced. This takes off ${list}. Your walls and the rest of the drawing are not affected.`,
      choices: [{ id: "no", label: "Keep current", primary: true }, { id: "yes", label: "Replace" }],
    });
    return choice === "yes";
  }
  const toastHost = h("div", { class: "sheet-set-toasts" });
  const nowCard = h("aside", { class: "sheet-now", hidden: true, "aria-label": "This sheet" });
  ctx.mount?.append(nowCard, bar, toastHost);

  /** An in-page question instead of window.confirm. Resolves with the id of the chosen button. */
  function ask({ title, message, choices }) {
    return new Promise((resolve) => {
      const card = h("div", { class: "sheet-set-toast", role: "alertdialog", "aria-label": title });
      let settled = false;
      const dismiss = () => (choices.find((c) => c.id === "cancel") || choices.find((c) => c.primary) || choices[0])?.id;
      const done = (id) => {
        if (settled) return;
        settled = true;
        document.removeEventListener("keydown", onKey, true);
        card.remove();
        resolve(id);
      };
      // Capture runs before the plan's own keys, so Escape answers this
      // question and does not also cancel a drawing.
      const onKey = (ev) => {
        if (!card.isConnected) {
          document.removeEventListener("keydown", onKey, true);
          return;
        }
        if (ev.key !== "Escape") return;
        ev.preventDefault();
        ev.stopPropagation();
        done(dismiss());
      };
      document.addEventListener("keydown", onKey, true);
      card.append(
        h("strong", { text: title }),
        h("p", { text: message }),
        h("div", { class: "sheet-set-toast-actions" },
          choices.map((c) => h("button", { type: "button", class: c.primary ? "primary" : undefined, text: c.label, onclick: () => done(c.id) })))
      );
      toastHost.replaceChildren(card);
      card.querySelector("button.primary, button")?.focus();
    });
  }

  /** A short note that fades on its own. */
  function note(text) {
    const card = h("div", { class: "sheet-set-toast is-note", text });
    toastHost.replaceChildren(card);
    setTimeout(() => card.remove(), 5000);
  }
  /** A note with one button, for "removed - Undo". Goes away on its own, or when the button is used. */
  function toast(text, { actionLabel, onAction, ms = 8000 } = {}) {
    const card = h("div", { class: "sheet-set-toast is-note has-action" }, h("span", { text }));
    if (actionLabel && onAction) {
      card.append(h("button", { type: "button", class: "primary", text: actionLabel, onclick: () => {
        card.remove();
        onAction();
      } }));
    }
    toastHost.replaceChildren(card);
    setTimeout(() => card.remove(), ms);
    return () => card.remove();
  }
  api.setSharpListener((busy) => {
    sharpChip.hidden = !busy;
  });

  function pickPdfFile(handler) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/pdf";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file) handler(file);
    });
    input.click();
  }

  /** Reopen the PDF for a saved sheet set; placements are already in the document. */
  async function repick(file) {
    const doc = ctx.doc();
    ctx.setStatus(`Reading ${file.name}…`, "ok");
    const result = await api.openPdf(file);
    if (!result.ok) {
      ctx.setStatus(result.message, "warn");
      return;
    }
    // Any file the drawing is still waiting for may be the one chosen: the first whose pages match.
    const waiting = api.sourcesNeedingFile(doc);
    const target = waiting.find((s) => sameSheetGeometry(pagesOfSource(doc.sheetSet, s.id), result.pages));
    if (!target) {
      api.discardPendingPdf();
      ctx.setStatus("That PDF has different pages from the ones this drawing was set up with. Choose the original file, or import again.", "warn");
      return;
    }
    api.attachSourceFile(doc, target.id, ctx.activeLevel());
    // Choosing the file is also how a drawing saved before files were stored
    // gains one. The id has to be on the document before the save below.
    api.ensureSheetBitmap(doc)?.then(() => ctx.changed());
    ctx.setStatus(`${target.name} loaded. Sheets are back in place.`, "ok");
    ctx.changed();
    trackUpload((onProgress) => ctx.rememberPdf?.(target.id, onProgress));
  }

  // --- import dialog --------------------------------------------------------

  let dialog = null;

  function closeDialog({ discard = true } = {}) {
    if (discard) api.discardPendingPdf();
    dialog?.remove();
    dialog = null;
  }

  async function openPicker() {
    pickPdfFile((file) => openImport(file));
  }

  /**
   * Read a PDF and ask what its pages are. `mode`:
   *   add      - another file beside the ones already on the drawing (the ordinary path once there is a set),
   *   new      - the first file, or one replacing an image or satellite view,
   *   replace  - swap one source's pages for this file (`sourceId`),
   *   revision - a new revision of one source, keeping placements (`sourceId`).
   */
  async function openImport(file, { mode = null, sourceId = null } = {}) {
    const doc = ctx.doc();
    const chosen = mode || (doc.sheetSet ? "add" : "new");
    ctx.setStatus(`Reading ${file.name}…`, "ok");
    const result = await api.openPdf(file);
    if (!result.ok) {
      ctx.setStatus(result.message, "warn");
      return;
    }
    ctx.setStatus(`${file.name}: ${result.pages.length} page${result.pages.length === 1 ? "" : "s"}.`, "ok");
    if (chosen === "revision") showRevisionDialog(result, sourceId);
    else showImportDialog(result, { mode: chosen, sourceId });
  }

  function showImportDialog(result, { mode = "new", sourceId = null } = {}) {
    // Replace any dialog still open, but keep the PDF openPdf just handed us.
    closeDialog({ discard: false });
    const levels = () => ctx.levels();
    const doc0Source = () => ctx.doc().sheetSet?.sources?.find((s) => s.id === sourceId);
    const rows = result.pages.map((p) => {
      const kind = p.title ? parseSheetKind(p.title) : "other";
      const role = PLACEABLE_KINDS.includes(kind) ? "plan" : kind === "elevations" ? "elevation" : kind === "sections" ? "section" : "unused";
      return {
        index: p.index,
        label: p.title ? cleanSheetTitle(p.title) : `Page ${p.index + 1}`,
        kind,
        role,
        levelId: role === "plan" ? defaultLevelForKind(kind, levels()) : null,
        printedScale: guessPrintedScale(kind),
        pixelWidth: p.pixelWidth,
        pixelHeight: p.pixelHeight,
        thumb: null,
      };
    });

    const body = h("div", { class: "sheet-set-rows" });
    const notice = h("div", { class: "sheet-set-notice", hidden: true });
    const importButton = h("button", { type: "button", class: "primary", text: "Import", onclick: doImport });

    /** One control: Plan on <floor>, Elevation, Section, or Don't use. */
    function useAsSelect(row) {
      const select = h("select", { "aria-label": "Use as" },
        levels().map((l) => h("option", { value: `plan:${l.id}`, text: `Plan on ${l.name || l.id}` })),
        row.role === "plan" && !row.levelId ? h("option", { value: "plan:", text: "Plan (no floor yet)" }) : null,
        h("option", { value: "elevation", text: "Elevation" }),
        h("option", { value: "section", text: "Section" }),
        h("option", { value: "other", text: "Other" }),
        h("option", { value: "unused", text: "Don't use" }));
      select.value = row.role === "plan" ? `plan:${row.levelId || ""}` : row.role;
      select.addEventListener("change", () => {
        const v = select.value;
        if (v.startsWith("plan:")) {
          row.role = "plan";
          row.levelId = v.slice(5) || null;
        } else {
          row.role = v;
          row.levelId = null;
        }
        refreshNotice();
      });
      return select;
    }

    function paintRows() {
      body.replaceChildren(
        ...rows.map((row) => {
          const thumb = h("img", { class: "sheet-set-thumb", alt: "", src: row.thumb || undefined });
          row.thumbEl = thumb;
          const slot = h("div", {
            class: row.thumb ? "sheet-set-thumb-slot" : "sheet-set-thumb-slot is-loading",
            "aria-busy": row.thumb ? "false" : "true",
            "aria-label": row.thumb ? undefined : "Loading page preview",
          }, thumb, h("span", { class: "sheet-set-thumb-spin", "aria-hidden": "true" }));
          row.thumbSlot = slot;
          const scale = h("input", { type: "text", class: "sheet-set-scale", list: "sheet-set-scales", value: formatPrintedScale(row.printedScale), "aria-label": "Printed scale" });
          scale.addEventListener("change", () => {
            const n = parsePrintedScale(scale.value);
            if (n) row.printedScale = n;
            scale.value = formatPrintedScale(row.printedScale);
          });
          const label = h("input", { type: "text", class: "sheet-set-label", value: row.label, "aria-label": "Sheet name" });
          label.addEventListener("input", () => {
            row.label = label.value;
          });
          return h("div", { class: "sheet-set-row-item" },
            slot,
            h("div", { class: "sheet-set-fields" },
              h("div", {}, label),
              h("div", {}, useAsSelect(row), scale)));
        })
      );
    }

    /** A plan whose floor does not exist yet: offer to add the floor instead of silently dropping it. */
    function refreshNotice() {
      const missing = rows.filter((r) => r.role === "plan" && !r.levelId);
      notice.replaceChildren();
      notice.hidden = !missing.length;
      if (!missing.length) return;
      notice.append(`${missing.map((r) => r.label).join(", ")} has no floor to go on yet. `);
      if (ctx.canAddFloor()) {
        notice.append(h("button", { type: "button", text: "+ Add level", onclick: () => {
          ctx.addFloor();
          for (const r of rows) if (r.role === "plan" && !r.levelId) r.levelId = defaultLevelForKind(r.kind, levels()) || levels().at(-1)?.id || null;
          paintRows();
          refreshNotice();
        } }));
      } else {
        notice.append("No more floors can be added; pick a floor instead.");
      }
    }

    async function doImport() {
      const doc = ctx.doc();
      const placed = rows.filter((r) => r.role === "plan" && r.levelId);
      const refs = rows.filter((r) => r.role === "elevation" || r.role === "section" || r.role === "other");
      if (rows.some((r) => r.role === "plan" && !r.levelId)) {
        ctx.setStatus("Give each plan a floor, or choose Don't use for it.", "warn");
        return;
      }
      if (!placed.length && !refs.length) {
        ctx.setStatus("Use at least one page as a plan, elevation, section or other.", "warn");
        return;
      }
      const plans = `${placed.length} plan${placed.length === 1 ? "" : "s"}`;

      if (mode === "add" && doc.sheetSet) {
        // The ordinary path: nothing already on the drawing is touched.
        ctx.pushUndo?.("Added sheets");
        const { source } = addSource(doc.sheetSet, { name: result.name }, rows);
        closeDialog({ discard: false });
        api.attachSourceFile(doc, source.id, ctx.activeLevel());
        api.ensureSheetBitmap(doc)?.then(() => ctx.changed());
        listSignature = "";
        ctx.setStatus(
          `${result.name} added${placed.length ? `: ${plans} placed at the printed scale. Where a floor already had a sheet, the new ones wait behind it in the Sheets list` : ""}. Scale is unverified until you check it.`,
          "ok"
        );
        setListVisible(true);
        ctx.changed();
        ctx.revealSheet?.();
        trackUpload((onProgress) => ctx.rememberPdf?.(source.id, onProgress));
        return;
      }

      if (mode === "replace" && doc.sheetSet) {
        const oldSource = doc.sheetSet.sources?.find((s) => s.id === sourceId);
        if (!oldSource) {
          closeDialog();
          return;
        }
        const loss = sourceLoss(doc.sheetSet, sourceId);
        const list = loss.length > 1 ? `${loss.slice(0, -1).join(", ")} and ${loss.at(-1)}` : loss[0];
        const choice = await ask({
          title: "Replace this file?",
          message: `${oldSource.name} will be replaced by ${result.name}.${list ? ` This takes off ${list}.` : ""} The other plan files and your walls are not affected.`,
          choices: [{ id: "no", label: "Keep current", primary: true }, { id: "yes", label: "Replace" }],
        });
        if (choice !== "yes") return;
        ctx.pushUndo?.("Replaced sheets");
        replaceSource(doc.sheetSet, sourceId, { name: result.name }, rows);
        closeDialog({ discard: false });
        api.attachSourceFile(doc, sourceId, ctx.activeLevel());
        api.ensureSheetBitmap(doc)?.then(() => ctx.changed());
        listSignature = "";
        ctx.setStatus(`${oldSource.name} replaced by ${result.name}: ${plans} placed at the printed scale. Scale is unverified until you check it.`, "ok");
        ctx.changed();
        ctx.fitSheet?.();
        ctx.revealSheet?.();
        trackUpload((onProgress) => ctx.rememberPdf?.(sourceId, onProgress));
        return;
      }

      if (!(await confirmReplace())) return;
      const set = createSheetSet(result.name, rows);
      closeDialog({ discard: false });
      api.adoptSheetSet(doc, set, ctx.activeLevel());
      api.ensureSheetBitmap(doc)?.then(() => ctx.changed());
      ctx.setStatus(
        `${plans} placed at the printed scale. Scale is unverified - use Set scale on a known dimension to check it.`,
        "ok"
      );
      setListVisible(true);
      ctx.changed();
      ctx.fitSheet?.();
      ctx.revealSheet?.();
      // The sheet is on screen; the file goes up behind it.
      trackUpload((onProgress) => ctx.rememberPdf?.(set.sources[0].id, onProgress));
    }

    const scales = h("datalist", { id: "sheet-set-scales" }, PRINTED_SCALES.map((s) => h("option", { value: `1:${s}` })));
    const heading = mode === "add" ? `Add ${result.name}`
      : mode === "replace" ? `Replace ${doc0Source()?.name ?? "file"} with ${result.name}`
        : `Import ${result.name}`;
    const panel = h("div", { class: "panel library-panel sheet-set-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": "sheet-set-title" },
      h("header", {},
        h("h2", { id: "sheet-set-title", title: heading, text: heading }),
        h("span", { class: "sheet-set-count", text: `${rows.length} pages` }),
        h("button", { type: "button", text: "Cancel", onclick: () => closeDialog() }),
        importButton),
      h("p", { class: "sheet-set-help", text: "Choose what each page is used for, and the scale printed on it." }),
      notice,
      body,
      scales);
    dialog = h("div", { class: "library-overlay sheet-set-overlay" }, panel);
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) closeDialog();
    });
    document.body.append(dialog);
    paintRows();
    refreshNotice();

    // Thumbnails arrive one at a time so the dialog opens at once.
    (async () => {
      for (const row of rows) {
        if (!dialog) return;
        row.thumb = await api.renderThumbnail(row.index);
        if (!row.thumbEl?.isConnected) continue;
        if (row.thumb) row.thumbEl.src = row.thumb;
        row.thumbSlot?.classList.remove("is-loading");
        row.thumbSlot?.setAttribute("aria-busy", "false");
        row.thumbSlot?.removeAttribute("aria-label");
      }
    })();
  }

  /**
   * A new revision of a file, matched to the pages it replaces. A page the new
   * file still has, at the same size, is kept silently (placement, scale check,
   * alignment mark, floor, role). Everything else is a row to decide.
   */
  function showRevisionDialog(result, sourceId) {
    closeDialog({ discard: false });
    const doc = ctx.doc();
    const set = doc.sheetSet;
    const source = set?.sources?.find((s) => s.id === sourceId);
    if (!source) {
      api.discardPendingPdf();
      return;
    }
    const match = matchRevision(set, sourceId, result.pages);
    const newLabel = (n) => {
      const page = result.pages.find((q) => q.index === n);
      return page?.title ? cleanSheetTitle(page.title) : `Page ${n + 1}`;
    };
    const choices = new Map(match.rows.map((r) => [r.page.index, r.newIndex]));
    const auto = match.rows.filter((r) => r.auto);
    const asked = match.rows.filter((r) => !r.auto);

    const apply = h("button", { type: "button", class: "primary", text: "Load revision", onclick: () => doApply() });
    const list = h("div", { class: "sheet-set-rows" });
    for (const row of asked) {
      const select = h("select", { "aria-label": `New page for ${row.page.label}` },
        h("option", { value: "", text: "Drop" }),
        result.pages.map((n) => h("option", { value: String(n.index), text: newLabel(n.index) })));
      select.value = row.newIndex === null ? "" : String(row.newIndex);
      select.addEventListener("change", () => {
        choices.set(row.page.index, select.value === "" ? null : Number(select.value));
      });
      list.append(h("div", { class: "sheet-set-row-item" },
        h("div", { class: "sheet-set-fields" },
          h("div", {}, h("strong", { text: row.page.label }),
            h("span", { class: "sheet-set-count", text: row.newIndex === null ? " has no match in the new file" : " changed size" })),
          h("div", {}, "becomes ", select))));
    }
    if (!asked.length) list.append(h("p", { class: "sheet-set-help", text: "Every sheet has a matching page at the same size." }));

    const summary = [`${auto.length} sheet${auto.length === 1 ? "" : "s"} kept as they are`];
    if (match.unmatched.length) summary.push(`${match.unmatched.length} new page${match.unmatched.length === 1 ? "" : "s"} will arrive under Not on a floor`);

    async function doApply() {
      const chosen = new Map(choices);
      const dropping = match.rows.filter((r) => !Number.isInteger(chosen.get(r.page.index)));
      const lost = dropping.flatMap((r) => unplaceLoss(r.page).map((what) => `${r.page.label}: ${what}`));
      if (dropping.length) {
        const choice = await ask({
          title: "Drop sheets?",
          message: `${dropping.map((r) => r.page.label).join(", ")} ${dropping.length === 1 ? "has" : "have"} no page in ${result.name} and will come off the plan${lost.length ? `, taking ${lost.join("; ")}` : ""}.`,
          choices: [{ id: "no", label: "Go back", primary: true }, { id: "yes", label: "Drop them" }],
        });
        if (choice !== "yes") return;
      }
      ctx.pushUndo?.("Imported sheets");
      const outcome = applyRevision(set, sourceId, { name: result.name }, result.pages, chosen);
      closeDialog({ discard: false });
      api.attachSourceFile(doc, sourceId, ctx.activeLevel());
      api.ensureSheetBitmap(doc)?.then(() => ctx.changed());
      listSignature = "";
      ctx.setStatus(
        `${result.name} loaded over ${source.name}: ${outcome.kept.length} sheet${outcome.kept.length === 1 ? "" : "s"} kept${outcome.dropped.length ? `, ${outcome.dropped.length} dropped` : ""}${outcome.added.length ? `, ${outcome.added.length} new page${outcome.added.length === 1 ? "" : "s"} not on a floor` : ""}.`,
        "ok"
      );
      ctx.changed();
      ctx.revealSheet?.();
      trackUpload((onProgress) => ctx.rememberPdf?.(sourceId, onProgress));
    }

    const heading = `Load ${result.name} as a new revision of ${source.name}`;
    const panel = h("div", { class: "panel library-panel sheet-set-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": "sheet-set-title" },
      h("header", {},
        h("h2", { id: "sheet-set-title", title: heading, text: heading }),
        h("button", { type: "button", text: "Cancel", onclick: () => closeDialog() }),
        apply),
      h("p", { class: "sheet-set-help", text: `${summary.join(". ")}.` }),
      list);
    dialog = h("div", { class: "library-overlay sheet-set-overlay" }, panel);
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) closeDialog();
    });
    document.body.append(dialog);
  }

  /**
   * After a two-point calibration: record the plot correction, then say what it
   * means. A result near 100% is just a confirmation. A result far from it most
   * often means the printed scale was wrong (a site plan guessed as 1:500 that
   * is really 1:100), so that is offered first; applying the factor to other
   * sheets is for a genuinely reduced plot.
   */
  async function afterCalibration() {
    const doc = ctx.doc();
    const index = doc.underlay?.sheetPage;
    const set = doc.sheetSet;
    if (!set || !Number.isInteger(index)) return;
    const page = set.pages.find((p) => p.index === index);
    // A cut is checked on its own. The page and the other cuts keep their scale.
    const regionId = doc.underlay?.regionId || null;
    const factor = recordCalibration(set, index, doc.underlay.metresPerPixel, { regionId });
    if (!factor || !page) return;
    const sheet = scaleRecordOf(page, regionId);
    const pct = (factor * 100).toFixed(1);
    const others = [];
    for (const p of set.pages) {
      if (p.placement && !p.verified && !(p.index === index && !regionId)) others.push(p);
      for (const r of p.regions || []) if (r.placement && !r.verified && r.id !== regionId) others.push(r);
    }

    if (Math.abs(factor - 1) <= 0.02) {
      note(`Scale verified: ${sheet.label} matches 1:${sheet.printedScale} (${pct}%).`);
      ctx.changed();
      return;
    }

    const suggested = suggestPrintedScale(sheet.printedScale, factor);
    const choices = [];
    let message = `${sheet.label} measured ${pct}% of its printed 1:${sheet.printedScale} size.`;
    if (suggested) {
      message += ` That is almost exactly 1:${suggested}, so the printed scale is probably wrong rather than the plot.`;
      choices.push({ id: "fix", label: `Set to 1:${suggested}`, primary: true });
    }
    if (others.length) {
      message += ` Apply ${pct}% to ${others.length === 1 ? "the other unverified sheet" : `the other ${others.length} unverified sheets`} too? Each keeps its own printed scale.`;
      choices.push({ id: "apply", label: "Apply to other sheets", primary: !suggested });
    }
    choices.push({ id: "keep", label: "This sheet only" });

    const choice = await ask({ title: "Scale checked", message, choices });
    if (choice === "fix") {
      sheet.printedScale = suggested;
      set.scaleCorrection = correctionFactor(suggested, doc.underlay.metresPerPixel);
      ctx.setStatus(`${sheet.label} set to 1:${suggested} and verified.`, "ok");
    } else if (choice === "apply") {
      applyCorrectionToOthers(set, factor, index, { exceptRegionId: regionId });
      ctx.setStatus(`Applied ${pct}% to ${others.length} other sheet${others.length === 1 ? "" : "s"}. They stay unverified until you check each.`, "ok");
    }
    ctx.changed();
  }

  const floorName = (id) => ctx.levels().find((l) => l.id === id)?.name || id || "no floor";
  const realLevelIds = () => ctx.levels().map((l) => l.id);

  /** Go to a page: a plan page switches floor and shows that sheet; an elevation or section opens the reference panel.
   * Fitting is off by default so a zoomed-in overlay check stays where it is. Import still fits the new sheet. */
  function goToPage(page, { fit = false, regionId = null } = {}) {
    const doc = ctx.doc();
    if (isPlanPage(page)) {
      // The page itself unless a cut is asked for. A page off every level shows a cut of it instead.
      const region = regionId
        ? page.regions?.find((r) => r.id === regionId)
        : page.levelId ? null : regionForLevel(page, ctx.activeLevel()) || page.regions?.find((r) => r.levelId) || null;
      const levelId = region?.levelId || page.levelId;
      const changedFloor = levelId && levelId !== ctx.activeLevel();
      ctx.goToLevel?.(levelId);
      api.chooseSheet(doc, page.index, region?.id);
      if (doc.sheetSet?.hidden) doc.sheetSet.hidden = false;
      api.ensureSheetBitmap(doc)?.then(() => ctx.changed());
      ctx.changed();
      if (changedFloor) ctx.setStatus(`Now on ${floorName(levelId)}.`, "ok");
      if (fit) ctx.fitSheet?.();
      // Choosing a sheet from the list selects it on the plan, the same as
      // importing one does - otherwise a click here shows the sheet but
      // leaves it unselectable until the next import (e.g. after an Esc
      // deselected whatever sheet was selected before).
      ctx.revealSheet?.();
    } else {
      openReference(page.index);
    }
  }

  /** Move one plan page to another floor. The view follows only when that page is the one on screen. */
  function activeRegion(page = editedPage()) {
    if (!page) return null;
    const id = ctx.doc().underlay?.regionId;
    return id ? page.regions?.find((r) => r.id === id) || null : null;
  }

  function moveRegion(page, region, levelId) {
    const doc = ctx.doc();
    const set = doc.sheetSet;
    if (!set || !region || !levelId || levelId === region.levelId) return;
    const showing = ctx.doc().underlay?.regionId === region.id;
    ctx.pushUndo?.(`Moved ${region.label}`);
    const result = moveRegionToLevel(set, page.index, region.id, levelId, { follow: showing, levelIds: realLevelIds() });
    if (!result.ok) {
      ctx.setStatus(result.reason || "That plan could not be moved.", "warn");
      return;
    }
    if (showing) {
      ctx.goToLevel?.(levelId);
      api.chooseSheet(doc, page.index, region.id);
      api.ensureSheetBitmap(doc)?.then(() => ctx.changed());
      ctx.setStatus(`${region.label} is now on ${floorName(levelId)}.`, "ok");
    } else {
      ctx.setStatus(`${region.label} moved to ${floorName(levelId)}. The view stays where it was.`, "ok");
    }
    listSignature = "";
    ctx.changed();
  }

  /** Move the whole page. Its cuts stay on their own levels. */
  function moveSheet(page, levelId) {
    const doc = ctx.doc();
    const set = doc.sheetSet;
    if (!set || !levelId || levelId === page.levelId) return;
    const showing = doc.underlay?.sheetPage === page.index && !doc.underlay?.regionId;
    ctx.pushUndo?.(`Moved sheet ${page.label}`);
    const result = movePageToLevel(set, page.index, levelId, { follow: showing, levelIds: realLevelIds() });
    if (!result.ok) {
      ctx.setStatus(result.reason || "That sheet could not be moved.", "warn");
      return;
    }
    if (showing) {
      ctx.goToLevel?.(levelId);
      api.chooseSheet(doc, page.index);
      api.ensureSheetBitmap(doc)?.then(() => ctx.changed());
      ctx.setStatus(`${page.label} is now on ${floorName(levelId)}.`, "ok");
    } else {
      ctx.setStatus(`${page.label} moved to ${floorName(levelId)}. The view stays where it was.`, "ok");
    }
    listSignature = "";
    ctx.changed();
  }

  /** Move every plan page of a floor. More than one asks first. */
  async function moveFloor(fromId, toId, sourceId = null) {
    const doc = ctx.doc();
    const set = doc.sheetSet;
    if (!set || !toId || fromId === toId) return;
    const pages = pagesForLevel(set, fromId).filter((p) => isPlanPage(p) && (!sourceId || p.sourceId === sourceId));
    if (!pages.length) return;
    if (pages.length > 1) {
      const choice = await ask({
        title: "Move sheets?",
        message: `Move ${pages.length} sheets from ${floorName(fromId)} to ${floorName(toId)}? Their place on the plan stays the same.`,
        choices: [{ id: "no", label: "Cancel" }, { id: "yes", label: "Move", primary: true }],
      });
      if (choice !== "yes") return;
    }
    ctx.pushUndo?.("Moved sheets");
    const result = movePlansOnLevel(set, fromId, toId, { levelIds: realLevelIds(), sourceId });
    if (!result.ok) return;
    if (result.showing !== null) {
      ctx.goToLevel?.(toId);
      api.chooseSheet(doc, result.showing);
      api.ensureSheetBitmap(doc)?.then(() => ctx.changed());
    }
    ctx.setStatus(`${result.moved.length} sheet${result.moved.length === 1 ? "" : "s"} moved from ${floorName(fromId)} to ${floorName(toId)}.`, "ok");
    listSignature = "";
    ctx.changed();
  }

  /** Type only. The sheet stays in its level bracket, and the level on screen stays. */
  function assignRole(page, role, region = null) {
    const set = ctx.doc().sheetSet;
    if (!set) return;
    const before = region ? (region.role || "plan") : page.role;
    if (before === role) return;
    ctx.pushUndo?.("Changed sheet");
    if (!setSheetType(set, page.index, role, { regionId: region?.id }).ok) return;
    if (!region && role === "plan" && page.levelId && !page.placement) {
      placePage(set, page.index, page.levelId, { levelIds: realLevelIds(), follow: false });
    }
    ctx.setStatus(`${region?.label || page.label} is ${TYPE_LABEL[role] || role}.`, "ok");
    listSignature = "";
    refPanel?.refresh?.();
    ctx.changed();
  }

  /** Pages that could go on `levelId`: off the plan first, then plan pages
   * parked on another floor (moving one of those empties that floor). Used
   * by the ribbon's Adjust bar and the Sheets panel on an empty floor. */
  function placeableFor(levelId) {
    const set = ctx.doc().sheetSet;
    if (!set) return { unplaced: [], elsewhere: [] };
    const unplaced = set.pages.filter((p) => !isPlanPage(p) && (p.role === "unused" || p.role === "other"));
    const elsewhere = set.pages.filter((p) => isPlanPage(p) && p.levelId !== levelId);
    return { unplaced, elsewhere };
  }

  /** Put an off-plan page or a plan page from another floor onto `levelId`. */
  function placeOrMoveHere(page, levelId) {
    if (isPlanPage(page)) moveSheet(page, levelId);
    else placeSheet(page, levelId);
  }

  function placeSheet(page, levelId) {
    const doc = ctx.doc();
    const set = doc.sheetSet;
    if (!set || !levelId) return;
    ctx.pushUndo?.("Placed sheet");
    const result = placePage(set, page.index, levelId, { levelIds: realLevelIds(), follow: true });
    if (!result.ok) {
      ctx.setStatus("That sheet could not be placed.", "warn");
      return false;
    }
    ctx.goToLevel?.(levelId);
    api.chooseSheet(doc, page.index);
    api.ensureSheetBitmap(doc)?.then(() => ctx.changed());
    ctx.setStatus(`${page.label} placed on ${floorName(levelId)} at its printed scale. Scale is unverified - use Set scale to check it.`, "ok");
    listSignature = "";
    ctx.changed();
    return true;
  }

  function dropRegion(page, region) {
    const doc = ctx.doc();
    const set = doc.sheetSet;
    if (!set || !region) return;
    const showing = doc.underlay?.regionId === region.id;
    ctx.pushUndo?.(`Deleted cut ${region.label}`);
    const result = removeRegion(set, page.index, region.id);
    if (!result.ok) return;
    if (pickedKey === region.id) pickedKey = `p${page.index}`;
    if (showing && page.levelId) {
      ctx.goToLevel?.(page.levelId);
      api.chooseSheet(doc, page.index);
      api.ensureSheetBitmap(doc)?.then(() => ctx.changed());
    }
    ctx.setStatus(`${region.label} is back on ${page.label}. The other cuts stay.`, "ok");
    listSignature = "";
    ctx.changed();
  }

  async function unplaceSheet(page) {
    const doc = ctx.doc();
    const set = doc.sheetSet;
    if (!set) return;
    const loss = unplaceLoss(page);
    if (loss.length) {
      const choice = await ask({
        title: "Take this sheet off the plan?",
        message: `${page.label} will lose ${loss.join(" and ")}. It stays under Not used.`,
        choices: [{ id: "no", label: "Keep it", primary: true }, { id: "yes", label: "Take off the plan" }],
      });
      if (choice !== "yes") return;
    }
    ctx.pushUndo?.(`Took sheet ${page.label} off the plan`);
    if (!unplacePage(set, page.index).ok) return;
    ctx.setStatus(`${page.label} is off the plan.`, "ok");
    listSignature = "";
    ctx.changed();
  }

  /** The stack and its editor. Rebuilt only when something they show has changed. Opacity is left out so the slider keeps its place. */
  let listSignature = "";
  /** Key of the sheet the editor is about: `p` + page index, or a region's id. */
  let pickedKey = null;

  const TYPE_LABEL = { plan: "Floor plan", elevation: "Elevation", section: "Section", other: "Other", unused: "Not used" };

  function beginRename(name, page, region, labelText) {
    if (!name?.isConnected) return;
    const input = h("input", { type: "text", class: "sheet-set-list-name", value: labelText, "aria-label": "Sheet name" });
    const finish = (commit) => {
      if (!input.isConnected) return;
      const next = input.value.trim();
      if (commit && next && next !== labelText) {
        ctx.pushUndo?.(`Renamed sheet ${labelText} to ${next}`);
        if (region) region.label = next;
        else page.label = next;
        if (page.placement && !region) page.placement.name = `${sourceOf(ctx.doc().sheetSet, page)?.name ?? ctx.doc().sheetSet?.pdfName} - ${next}`;
        listSignature = "";
        ctx.changed();
        return;
      }
      input.replaceWith(name);
    };
    input.addEventListener("click", (ev) => ev.stopPropagation());
    input.addEventListener("dblclick", (ev) => ev.stopPropagation());
    input.addEventListener("mousedown", (ev) => ev.stopPropagation());
    input.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") {
        ev.preventDefault();
        finish(true);
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        input.value = labelText;
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));
    name.replaceWith(input);
    input.focus();
    input.select();
  }
  // Closed until a PDF is imported or the Sheet list button opens it: day-to-day work is on Modify | Sheet.
  let listShown = false;
  /** True while the list lives in the Levels panel's Sheets tab instead of floating on the plan. */
  let docked = false;
  /** Show or hide the sheets list (a ribbon command); with no value, toggle. */
  function setListVisible(visible = !listShown) {
    listShown = Boolean(visible);
    syncList();
    ctx.onListVisible?.(listShown);
    return listShown;
  }

  function pageFileOpen(page) {
    if (page.sourceId) return Boolean(api.isSourceOpen?.(page.sourceId));
    return Boolean(api.hasOpenPdf?.());
  }

  /** Drawn on the plan right now. The whole-set hide covers every eye.
   *  The page is the sheet on screen only when the underlay is that page. A cut on screen draws the page when `shown`. */
  function pageDrawn(set, page, showing, showingRegion = null) {
    if (!set || !page || set.hidden || !isPlanPage(page)) return false;
    if (page.index === showing && !showingRegion) return !page.suppressed;
    return Boolean(page.shown);
  }

  /** The eye is on, this floor is drawing the sheet, and its pixels are not ready yet. */
  function eyeWaiting(set, page, showing) {
    if (!pageDrawn(set, page, showing)) return false;
    const current = Number.isInteger(showing) ? set.pages.find((q) => q.index === showing) : null;
    if (!current?.levelId || page.levelId !== current.levelId) return false;
    if (api.isPageBitmapReady?.(page.index)) return false;
    return pageFileOpen(page);
  }

  function paintEye(button, waiting) {
    button.classList.toggle("is-busy", waiting);
    button.setAttribute("aria-busy", waiting ? "true" : "false");
  }

  function openSelect(select) {
    select.focus();
    try {
      select.showPicker?.();
    } catch {
      // Not allowed without a gesture in some browsers; focus is enough.
    }
  }

  function levelSelect(label, current, onPick, placeholder) {
    const select = h("select", { "aria-label": label, class: "sheet-set-list-select" },
      placeholder ? h("option", { value: "", text: placeholder }) : null,
      ctx.levels().map((l) => h("option", { value: l.id, text: l.name || l.id })));
    if (current && !ctx.levels().some((l) => l.id === current)) select.append(h("option", { value: current, text: current }));
    select.value = current || "";
    select.addEventListener("change", () => {
      const v = select.value;
      if (v) onPick(v);
    });
    for (const type of ["click", "dblclick", "keydown"]) select.addEventListener(type, (e) => e.stopPropagation());
    return select;
  }

  // The selected sheet's own settings. They open from Modify | Sheet as a small menu under the button.
  let sheetMenuEl = null;
  let sheetMenuKind = "";

  function closeSheetMenu() {
    if (!sheetMenuEl) return;
    sheetMenuEl.remove();
    sheetMenuEl = null;
    sheetMenuKind = "";
    document.removeEventListener("pointerdown", onSheetMenuOutside, true);
    document.removeEventListener("keydown", onSheetMenuKey, true);
  }

  function onSheetMenuOutside(e) {
    if (sheetMenuEl && !sheetMenuEl.contains(e.target) && !e.target.closest?.(`[data-function="${sheetMenuKind}"]`)) closeSheetMenu();
  }

  function onSheetMenuKey(e) {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    closeSheetMenu();
  }

  function openSheetMenu(kind, anchor, label, ...content) {
    closeSheetMenu();
    const el = h("div", { class: "sheet-menu", role: "menu", "aria-label": label }, ...content);
    document.body.append(el);
    sheetMenuEl = el;
    sheetMenuKind = kind;
    const box = anchor.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(box.left, window.innerWidth - el.offsetWidth - 4))}px`;
    el.style.top = `${Math.min(box.bottom + 2, window.innerHeight - el.offsetHeight - 4)}px`;
    document.addEventListener("pointerdown", onSheetMenuOutside, true);
    document.addEventListener("keydown", onSheetMenuKey, true);
    el.querySelector("button, input")?.focus();
  }

  function menuButton(text, onPick, { current = false } = {}) {
    const b = h("button", { type: "button", role: "menuitem", class: `sheet-menu-item${current ? " is-current" : ""}`, text });
    if (current) b.setAttribute("aria-current", "true");
    b.addEventListener("click", () => {
      closeSheetMenu();
      onPick();
    });
    return b;
  }

  /** The plan sheet being edited: the one this floor is showing. */
  function editedPage() {
    const doc = ctx.doc();
    const set = doc.sheetSet;
    const index = doc.underlay?.sheetPage;
    const page = set && Number.isInteger(index) ? set.pages.find((q) => q.index === index) : null;
    return page && isPlanPage(page) ? page : null;
  }

  function sheetAction(kind, anchorEl, source) {
    if (kind === "sheet-replace" || kind === "sheet-revision") {
      const set = ctx.doc().sheetSet;
      source = source || (set?.sources || []).find((s) => s.id === editedPage()?.sourceId) || set?.sources?.[0];
      if (!source) {
        ctx.setStatus("Import a PDF first.", "warn");
        return;
      }
      pickPdfFile((file) => openImport(file, { mode: kind === "sheet-replace" ? "replace" : "revision", sourceId: source.id }));
      return;
    }
    const page = editedPage();
    if (!page) {
      ctx.setStatus("Select a sheet on this floor first.", "warn");
      return;
    }
    if (sheetMenuEl && sheetMenuKind === kind) {
      closeSheetMenu();
      return;
    }
    closeSheetMenu();
    const anchor = document.querySelector(`[data-function="${kind}"]`) || anchorEl || document.body;
    const set = ctx.doc().sheetSet;
    if (kind === "sheet-zoom") {
      goToPage(page, { fit: true, regionId: activeRegion(page)?.id || null });
    } else if (kind === "sheet-split") {
      beginSplit(page);
    } else if (kind === "sheet-untrace") {
      takeOffPlan(page);
    } else if (kind === "sheet-opacity") {
      const target = activeRegion(page)?.placement || page.placement;
      const shown = () => `${Math.round((target?.opacity ?? 0.55) * 100)}%`;
      const readout = h("span", { class: "sheet-menu-value", text: shown() });
      const slider = h("input", {
        type: "range", min: "5", max: "100", step: "5",
        class: "sheet-menu-slider",
        "aria-label": "Sheet opacity",
        value: String(Math.round((target?.opacity ?? 0.55) * 100)),
      });
      let undone = false;
      slider.addEventListener("input", () => {
        if (!undone) {
          ctx.pushUndo?.("Set sheet opacity");
          undone = true;
        }
        if (target) target.opacity = Math.min(1, Math.max(0.05, Number(slider.value) / 100));
        // Opacity belongs to this sheet. A cut does not copy it onto the page or another cut.
        readout.textContent = shown();
        ctx.changed();
      });
      slider.addEventListener("change", () => {
        undone = false;
      });
      openSheetMenu(kind, anchor, "Sheet opacity", h("div", { class: "sheet-menu-row" }, slider, readout));
    } else if (kind === "sheet-floor") {
      const region = activeRegion(page);
      const current = region?.levelId || page.levelId;
      openSheetMenu(kind, anchor, "Move this sheet to", h("div", { class: "sheet-menu-title", text: region ? "Move this plan to" : "Move this sheet to" }),
        ...ctx.levels().map((l) => menuButton(l.name || l.id, () => (region ? moveRegion(page, region, l.id) : moveSheet(page, l.id)), { current: l.id === current })));
    } else if (kind === "sheet-move-all") {
      const many = (set.sources || []).length > 1;
      openSheetMenu(kind, anchor, "Move every sheet on this floor to", h("div", { class: "sheet-menu-title", text: `Move all of ${floorName(page.levelId)} to` }),
        ...ctx.levels().filter((l) => l.id !== page.levelId).map((l) => menuButton(l.name || l.id, () => moveFloor(page.levelId, l.id, many ? page.sourceId : null))));
    } else if (kind === "sheet-use-as") {
      openSheetMenu(kind, anchor, "Use this page as", h("div", { class: "sheet-menu-title", text: "Show beside the plan as" }),
        menuButton("Elevation", () => assignRole(page, "elevation")),
        menuButton("Section", () => assignRole(page, "section")),
        menuButton("Other", () => assignRole(page, "other")));
    }
  }

  /** Take the edited sheet off the plan: a cut is deleted, and its rectangle shows on the page again. A page asks first. */
  function takeOffPlan(page) {
    const region = activeRegion(page);
    if (region) dropRegion(page, region);
    else unplaceSheet(page);
  }

  /**
   * The Floor field. Other sheets on the old floor make this a question, not
   * two buttons: only this sheet, or the whole floor. A cut has no floor-mates
   * to ask about.
   */
  async function changeFloor(page, region, toId) {
    const set = ctx.doc().sheetSet;
    const from = region?.levelId || page.levelId;
    if (!set || !toId || toId === from) return;
    if (region) {
      moveRegion(page, region, toId);
      return;
    }
    const mates = from ? pagesForLevel(set, from).filter((p) => isPlanPage(p) && p.index !== page.index && p.levelId === from) : [];
    if (!mates.length) {
      moveSheet(page, toId);
      return;
    }
    const choice = await ask({
      title: "Move which sheets?",
      message: `${page.label} is on ${floorName(from)} with ${mates.length === 1 ? "another sheet" : `${mates.length} other sheets`} (${mates.map((p) => p.label).join(", ")}). Move only ${page.label} to ${floorName(toId)}, or everything on ${floorName(from)}?`,
      choices: [
        { id: "no", label: "Cancel" },
        { id: "one", label: "Only this sheet", primary: true },
        { id: "all", label: `All ${mates.length + 1} sheets` },
      ],
    });
    if (choice === "one") moveSheet(page, toId);
    else if (choice === "all") {
      const many = (set.sources || []).length > 1;
      await moveFloor(from, toId, many ? page.sourceId : null);
    } else {
      listSignature = "";
      ctx.changed();
    }
  }

  function svgIcon(parts) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("aria-hidden", "true");
    for (const part of parts) {
      const node = document.createElementNS("http://www.w3.org/2000/svg", part.tag);
      for (const [k, v] of Object.entries(part.attrs)) node.setAttribute(k, v);
      svg.append(node);
    }
    return svg;
  }

  const stroke = { fill: "none", stroke: "currentColor", "stroke-width": "1.4", "stroke-linecap": "round", "stroke-linejoin": "round" };
  const eyeOpenIcon = () => svgIcon([
    { tag: "path", attrs: { ...stroke, d: "M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" } },
    { tag: "circle", attrs: { ...stroke, cx: "8", cy: "8", r: "2" } },
  ]);
  const eyeShutIcon = () => svgIcon([
    { tag: "path", attrs: { ...stroke, d: "M6.2 3.8A6.6 6.6 0 0 1 8 3.5c4.1 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.7 2.2M4 5.1A11 11 0 0 0 1.5 8S3.9 12.5 8 12.5a6.4 6.4 0 0 0 3.1-.8" } },
    { tag: "path", attrs: { ...stroke, d: "M2 2l12 12" } },
  ]);
  const moreIcon = () => svgIcon([
    { tag: "circle", attrs: { fill: "currentColor", cx: "3.5", cy: "8", r: "1.3" } },
    { tag: "circle", attrs: { fill: "currentColor", cx: "8", cy: "8", r: "1.3" } },
    { tag: "circle", attrs: { fill: "currentColor", cx: "12.5", cy: "8", r: "1.3" } },
  ]);

  /** The "..." on a sheet: zoom to it, or rename it. The file's own "..." does replace and remove. */
  function moreButton(page, name, region) {
    const button = h("button", {
      type: "button",
      class: "sheet-set-list-more",
      "data-function": "sheet-more",
      "aria-label": "More for this sheet",
      title: "Zoom to, rename",
    }, moreIcon());
    for (const type of ["dblclick", "keydown"]) button.addEventListener(type, (e) => e.stopPropagation());
    button.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!page) return;
      if (sheetMenuEl && sheetMenuKind === "sheet-more") {
        closeSheetMenu();
        return;
      }
      openSheetMenu("sheet-more", button, "More for this sheet",
        menuButton(isPlanPage(page) ? "Zoom to" : "Open", () => goToPage(page, { fit: true, regionId: region?.id })),
        menuButton("Rename", () => beginRename(name, page, region, region?.label || page.label)));
    });
    return button;
  }

  /** The "..." on a file: replace it, or take it off the drawing. New revision is still wired, and hidden. */
  function fileMenuButton(source) {
    const button = h("button", {
      type: "button",
      class: "sheet-set-list-more",
      "data-function": "file-more",
      "aria-label": "More for this file",
      title: "Replace the file, or remove it",
    }, moreIcon());
    for (const type of ["dblclick", "keydown"]) button.addEventListener(type, (e) => e.stopPropagation());
    button.addEventListener("click", (e) => {
      e.stopPropagation();
      if (sheetMenuEl && sheetMenuKind === "file-more") {
        closeSheetMenu();
        return;
      }
      const many = (ctx.doc().sheetSet?.sources || []).length > 1;
      const revision = menuButton("New revision\u2026", () => sheetAction("sheet-revision", button, source));
      revision.hidden = true;
      openSheetMenu("file-more", button, "More for this file",
        menuButton("Replace file\u2026", () => sheetAction("sheet-replace", button, source)),
        revision,
        h("div", { class: "sheet-menu-rule", role: "separator" }),
        many
          ? menuButton("Remove file\u2026", () => removeSourceFile(source))
          : menuButton("Remove\u2026", () => ctx.removeSheet?.()));
    });
    return button;
  }

  /**
   * Hand the sheets list to a host (the Sheets tab of the Levels panel), or
   * give it back. Docked, the list is "shown" for as long as the tab is.
   * Returns true when that changed, so the caller can redraw what reads it.
   */
  function dockList(host) {
    if (host) {
      const was = listShown;
      docked = true;
      listShown = true;
      sheetsCard.classList.add("is-docked");
      if (sheetsCard.parentElement !== host) host.replaceChildren(sheetsCard);
      syncList();
      return !was;
    }
    if (!docked) return false;
    const was = listShown;
    docked = false;
    listShown = false;
    sheetsCard.classList.remove("is-docked");
    bar.append(sheetsCard);
    syncList();
    return was;
  }

  /** One row per page, and one per cut. The page stays in the list after it is cut. */
  function sheetItems(pages) {
    const items = [];
    for (const page of pages) {
      items.push({
        key: `p${page.index}`,
        page,
        region: null,
        order: page.index,
        levelId: page.levelId || null,
        role: page.role || "unused",
        label: page.label,
      });
      (regionsOf(page) || []).forEach((region, i) => {
        items.push({
          key: region.id,
          page,
          region,
          order: page.index + (i + 1) / 100,
          levelId: region.levelId || null,
          role: region.role || "plan",
          label: region.label || page.label,
        });
      });
    }
    items.sort((a, b) => a.order - b.order || String(a.key).localeCompare(String(b.key)));
    return items;
  }

  function itemDrawn(set, item, showingIndex, showingRegion) {
    const { page, region } = item;
    if (region) {
      if ((region.role || "plan") !== "plan" || !region.levelId) return false;
      return region.id === showingRegion ? !region.suppressed : Boolean(region.shown);
    }
    return pageDrawn(set, page, showingIndex, showingRegion);
  }

  function presentSheet(set, item, showingIndex, showingRegion) {
    const crop = item.region?.crop || item.region?.placement?.crop || null;
    return {
      key: item.key,
      label: item.label,
      roleText: TYPE_LABEL[item.role] || item.role,
      pageNo: String(pdfPageOf(item.page) + 1),
      hidden: item.role === "plan" && Boolean(item.levelId) && !itemDrawn(set, item, showingIndex, showingRegion),
      active: item.key === pickedKey,
      pixelWidth: crop?.w || item.page.pixelWidth,
      pixelHeight: crop?.h || item.page.pixelHeight,
      crop,
      holes: crop ? [] : cutHoles(item.page),
      sheetPixelWidth: item.page.pixelWidth,
      sheetPixelHeight: item.page.pixelHeight,
      pageIndex: item.page.index,
    };
  }

  function groupsFor(set, items, showingIndex, showingRegion) {
    const levels = [...ctx.levels()].reverse();
    const known = new Set(levels.map((l) => l.id));
    const groups = [];
    const take = (list) => list.map((item) => presentSheet(set, item, showingIndex, showingRegion));
    for (const level of levels) {
      const sheets = items.filter((item) => item.levelId === level.id);
      if (sheets.length) groups.push({ name: level.name || level.id, sheets: take(sheets) });
    }
    for (const item of items) {
      if (!item.levelId || known.has(item.levelId)) continue;
      known.add(item.levelId);
      const sheets = items.filter((other) => other.levelId === item.levelId);
      groups.push({ name: floorName(item.levelId), sheets: take(sheets) });
    }
    const unused = items.filter((item) => !item.levelId);
    if (unused.length) groups.push({ name: "Not used", unused: true, sheets: take(unused) });
    return groups;
  }

  async function setItemLevel(item, toId) {
    const { page, region } = item;
    const doc = ctx.doc();
    const set = doc.sheetSet;
    const showing = region
      ? doc.underlay?.regionId === region.id
      : doc.underlay?.sheetPage === page.index && !doc.underlay?.regionId;
    if (!toId) {
      ctx.pushUndo?.("Changed sheet");
      if (region) {
        const result = setRegionLevel(set, page.index, region.id, null);
        if (!result.ok) {
          ctx.setStatus(result.reason || "That sheet could not be moved.", "warn");
          return;
        }
      } else {
        const result = takePageOffLevel(set, page.index);
        if (!result.ok) {
          ctx.setStatus(result.reason || "That sheet stays on its level.", "warn");
          return;
        }
      }
      ctx.setStatus(`${item.label} is under Not used. The view stays on ${floorName(ctx.activeLevel())}.`, "ok");
      listSignature = "";
      ctx.changed();
      return;
    }
    if (region) {
      ctx.pushUndo?.(`Moved ${item.label}`);
      const result = setRegionLevel(set, page.index, region.id, toId, { follow: showing, levelIds: realLevelIds() });
      if (!result.ok) {
        ctx.setStatus(result.reason || "That sheet could not be moved.", "warn");
        return;
      }
      if (showing) {
        ctx.goToLevel?.(toId);
        api.chooseSheet(doc, page.index, region.id);
        api.ensureSheetBitmap(doc)?.then(() => ctx.changed());
      }
      ctx.setStatus(showing
        ? `${item.label} is now on ${floorName(toId)}.`
        : `${item.label} moved to ${floorName(toId)}. The view stays where it was.`, showing ? "ok" : "ok");
      listSignature = "";
      ctx.changed();
      return;
    }
    if (isPlanPage(page)) {
      await changeFloor(page, null, toId);
      return;
    }
    if (page.role === "elevation" || page.role === "section" || page.role === "other") {
      ctx.pushUndo?.("Changed sheet");
      page.levelId = toId;
      ctx.setStatus(`${page.label} is listed on ${floorName(toId)}.`, "ok");
      listSignature = "";
      ctx.changed();
      return;
    }
    ctx.pushUndo?.("Placed sheet");
    const result = placePage(set, page.index, toId, { levelIds: realLevelIds(), follow: showing });
    if (!result.ok) {
      ctx.setStatus("That sheet could not be placed.", "warn");
      return;
    }
    if (showing) {
      ctx.goToLevel?.(toId);
      api.chooseSheet(doc, page.index);
      api.ensureSheetBitmap(doc)?.then(() => ctx.changed());
    }
    ctx.setStatus(`${page.label} is on ${floorName(toId)}.`, "ok");
    listSignature = "";
    ctx.changed();
  }

  function setItemShown(item, on) {
    const doc = ctx.doc();
    const set = doc.sheetSet;
    const visible = itemDrawn(set, item, doc.underlay?.sheetPage, doc.underlay?.regionId || null);
    if (visible === on) return;
    ctx.pushUndo?.("Changed sheet");
    if (on && set.hidden) setSheetSetHidden(set, false);
    const result = setSheetShown(set, item.page.index, on, {
      regionId: item.region?.id || null,
      currentRegionId: doc.underlay?.regionId || null,
      currentIndex: doc.underlay?.sheetPage,
    });
    if (!result.ok) {
      ctx.setStatus(result.reason || "That sheet cannot be hidden.", "warn");
      listSignature = "";
      syncList();
      return;
    }
    listSignature = "";
    ctx.changed();
  }

  function fillEditor(item) {
    if (!item) {
      sheetEditor.replaceChildren(h("p", { class: "sheet-page-editor-empty", text: "Select a sheet to edit it." }));
      return;
    }
    const { page, region } = item;
    const placement = region?.placement || page.placement;
    const pageNo = pdfPageOf(page) + 1;
    const title = h("p", {
      class: "sheet-page-editor-title",
      text: region ? `${item.label} · part of page ${pageNo}` : `${item.label} · page ${pageNo}`,
      title: "Double-click to rename",
    });
    title.addEventListener("dblclick", (event) => {
      event.stopPropagation();
      beginRename(title, page, region, item.label);
    });
    const levelOptions = ctx.levels().map((l) => ({ value: l.id, text: l.name || l.id }));
    if (item.levelId && !levelOptions.some((o) => o.value === item.levelId)) levelOptions.push({ value: item.levelId, text: item.levelId });
    levelOptions.push({ value: "", text: "Not used" });
    const level = createFieldMenu("Level", (value) => setItemLevel(item, value));
    level.classList.add("is-block");
    level.setOptions(levelOptions, item.levelId || "");
    const type = createFieldMenu("Type", (value) => assignRole(page, value, region));
    type.classList.add("is-block");
    type.setOptions(
      Object.entries(TYPE_LABEL).map(([value, text]) => ({ value, text })),
      TYPE_LABEL[item.role] ? item.role : "other",
    );
    const traced = item.role === "plan" && Boolean(item.levelId) && Boolean(placement);
    const visible = traced && itemDrawn(ctx.doc().sheetSet, item, ctx.doc().underlay?.sheetPage, ctx.doc().underlay?.regionId || null);
    const visOption = (value, text, on) => h("label", {},
      h("input", {
        type: "radio",
        name: `sheet-vis-${item.key}`,
        value,
        checked: on ? true : null,
        disabled: traced ? null : true,
      }),
      h("span", { text }));
    const visibleChoice = h("div", {
      class: "track",
      role: "radiogroup",
      "aria-label": "Visible",
      title: traced
        ? "Shown draws this sheet on its floor. Hidden takes it off. The level on screen stays."
        : "A sheet is shown once it is a floor plan on a level.",
    }, visOption("shown", "Shown", visible), visOption("hidden", "Hidden", !visible));
    visibleChoice.addEventListener("change", (event) => {
      if (event.target?.type !== "radio") return;
      setItemShown(item, event.target.value === "shown");
    });
    const opacity = Math.round((placement?.opacity ?? 0.55) * 100);
    const readout = h("span", { class: "sheet-set-prop-value", text: `${opacity}%` });
    const slider = h("input", {
      type: "range", min: "5", max: "100", step: "5",
      class: "sheet-set-list-opacity",
      "aria-label": "Opacity",
      value: String(opacity),
      disabled: placement ? null : true,
    });
    let undone = false;
    slider.addEventListener("input", () => {
      if (!placement) return;
      if (!undone) {
        ctx.pushUndo?.("Set sheet opacity");
        undone = true;
      }
      placement.opacity = Math.min(1, Math.max(0.05, Number(slider.value) / 100));
      readout.textContent = `${slider.value}%`;
      ctx.changed();
    });
    slider.addEventListener("change", () => { undone = false; });
    let act = null;
    if (region) {
      act = h("button", { type: "button", class: "sheet-page-act", text: "Delete", title: "Delete this cut. Its rectangle shows on the page again." });
      act.addEventListener("click", () => dropRegion(page, region));
    } else if (isPlanPage(page)) {
      act = h("button", {
        type: "button",
        class: "sheet-page-act",
        text: "Cut",
        disabled: page.levelId ? null : true,
        title: page.levelId ? "Click two corners around a drawing. Mark as many as you need, then Enter. Esc cancels." : "Put this page on a level before cutting it.",
      });
      act.addEventListener("click", () => beginSplit(page));
    }
    const field = (label, control) => h("div", { class: "sheet-page-field" },
      h("span", { class: "sheet-set-prop-label", text: label }),
      control);
    const box = h("div", { class: "sheet-page-editor-grid" },
      title,
      field("Level", level),
      field("Type", type),
      field("Visible", visibleChoice),
      field("Opacity", h("span", { class: "sheet-set-prop-slider" }, slider, readout)),
      act ? field(region ? "Cut" : "Page", act) : null);
    for (const typeName of ["click", "dblclick", "keydown", "mousedown", "pointerdown"]) {
      box.addEventListener(typeName, (event) => event.stopPropagation());
    }
    sheetEditor.replaceChildren(box);
  }

  function syncList() {
    const doc = ctx.doc();
    const set = doc.sheetSet;
    sheetsCard.hidden = !set || !listShown;
    if (!set) {
      listSignature = "";
      sheetStack.replaceChildren();
      sheetEditor.replaceChildren();
      return;
    }
    const items = sheetItems(set.pages);
    if (!items.some((item) => item.key === pickedKey)) {
      const regionId = doc.underlay?.regionId;
      const index = doc.underlay?.sheetPage;
      if (regionId && items.some((item) => item.key === regionId)) pickedKey = regionId;
      else if (Number.isInteger(index) && items.some((item) => item.key === `p${index}`)) pickedKey = `p${index}`;
      else pickedKey = items[0]?.key || null;
    }
    const showing = doc.underlay?.sheetPage;
    const showingRegion = doc.underlay?.regionId || null;
    const levels = ctx.levels();
    const ready = set.pages.map((page) => (api.requestPageImage?.(page.index) ? "1" : "0")).join("");
    const sig = JSON.stringify([
      docked,
      showing,
      showingRegion,
      pickedKey,
      ready,
      Boolean(set.hidden),
      levels.map((l) => [l.id, l.name]),
      ctx.activeLevel(),
      set.pages.map((p) => [p.index, p.label, p.levelId, p.role, p.shown, p.suppressed, p.sourceId,
        (p.regions || []).map((r) => [r.id, r.levelId, r.label, r.role || "plan", r.shown, r.suppressed])]),
      (set.sources || []).map((s) => [s.id, s.name]),
    ]);
    if (sig === listSignature) return;
    listSignature = sig;

    const sources = set.sources || [];
    const fileSlot = docked ? document.getElementById("v2-sheets-file") : null;
    const showingSource = sources.find((s) => pagesOfSource(set, s.id).some((p) => p.index === showing)) || sources[0];
    if (fileSlot) {
      if (showingSource) {
        const own = pagesOfSource(set, showingSource.id);
        const count = sheetItems(own).length;
        const countText = count === own.length
          ? `${own.length} page${own.length === 1 ? "" : "s"}`
          : `${own.length} pages · ${count} sheets`;
        fileSlot.replaceChildren(h("div", { class: "levels-sheets-file-row" },
          h("strong", { class: "levels-sheets-file-name", title: showingSource.name, text: showingSource.name }),
          h("span", { class: "sheet-set-list-count", text: countText })));
      } else fileSlot.replaceChildren();
    }
    const footSlot = docked ? document.getElementById("v2-sheets-foot") : null;
    if (footSlot) {
      if (showingSource) {
        const manyFiles = sources.length > 1;
        const act = (text, onClick, cls) => {
          const b = h("button", { type: "button", class: cls || "", text });
          b.addEventListener("click", (e) => { e.stopPropagation(); onClick(b); });
          return b;
        };
        const revision = act("New revision\u2026", (b) => sheetAction("sheet-revision", b, showingSource));
        revision.hidden = true;
        footSlot.replaceChildren(
          act("Replace file\u2026", (b) => sheetAction("sheet-replace", b, showingSource)),
          revision,
          act(manyFiles ? "Remove file\u2026" : "Remove\u2026",
            () => (manyFiles ? removeSourceFile(showingSource) : ctx.removeSheet?.()), "is-danger"));
      } else footSlot.replaceChildren();
    }

    const hosts = [];
    if (!sources.length) {
      sheetStack.replaceChildren(h("p", { class: "sheet-set-list-empty", text: "No plan file yet." }));
    } else {
      const nodes = [];
      for (const source of sources) {
        const own = pagesOfSource(set, source.id);
        if (sources.length > 1) {
          nodes.push(h("div", { class: "sheet-set-list-source" },
            h("div", { class: "sheet-set-list-source-top" },
              h("strong", { class: "sheet-set-list-source-name", title: source.name, text: source.name }),
              fileMenuButton(source))));
        }
        const host = h("div", { class: "sheet-page-stack-host" });
        nodes.push(host);
        hosts.push({ host, source, own });
      }
      sheetStack.replaceChildren(...nodes);
    }
    for (const { host, own } of hosts) {
      const ownItems = sheetItems(own);
      const sheets = [];
      const groups = groupsFor(set, ownItems, showing, showingRegion);
      for (const group of groups) sheets.push(...group.sheets);
      renderPageStack(host, {
        groups,
        sheets,
        signature: sig,
        thumb: (sheet) => {
          const bmp = api.requestPageImage?.(sheet.pageIndex, () => {
            listSignature = "";
            syncList();
          });
          return bmp ? plateThumb(bmp, sheet) : null;
        },
        onPick: (key) => {
          const item = items.find((entry) => entry.key === key);
          if (!item) return;
          pickedKey = key;
          if (item.region && item.levelId && item.role === "plan") goToPage(item.page, { regionId: item.region.id });
          else if (!item.region && isPlanPage(item.page) && item.levelId) goToPage(item.page);
          else if (item.role === "elevation" || item.role === "section" || item.role === "other") {
            listSignature = "";
            openReference(item.page.index);
            syncList();
          } else {
            listSignature = "";
            syncList();
          }
        },
      });
    }
    fillEditor(items.find((item) => item.key === pickedKey) || null);
  }

  /** Take one file and its pages off the drawing. Names what goes; the last file is removed with Remove… instead. */
  async function removeSourceFile(source) {
    const doc = ctx.doc();
    const set = doc.sheetSet;
    if (!set || (set.sources || []).length < 2) return;
    const loss = sourceLoss(set, source.id);
    const list = loss.length > 1 ? `${loss.slice(0, -1).join(", ")} and ${loss.at(-1)}` : loss[0];
    const choice = await ask({
      title: "Remove this file?",
      message: `${source.name} comes off the drawing${list ? `, taking ${list}` : ""}. The other plan files and your walls are not affected.`,
      choices: [{ id: "no", label: "Keep it", primary: true }, { id: "yes", label: "Remove file" }],
    });
    if (choice !== "yes") return;
    ctx.pushUndo?.(`Removed ${source.name}`);
    // Close the file while the renderer still knows which pages are its.
    api.dropSourceFile?.(source.id);
    if (!removeSource(set, source.id).ok) return;
    listSignature = "";
    ctx.setStatus(`${source.name} removed.`, "ok");
    ctx.changed();
  }

  // Page Up / Page Down step through the plan pages of the floor on screen, and stop at its ends.
  window.addEventListener("keydown", (e) => {
    if ((e.key !== "PageUp" && e.key !== "PageDown") || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const target = e.target;
    if (target?.closest?.("input, textarea, select, [contenteditable='true']") || dialog) return;
    const doc = ctx.doc();
    const set = doc.sheetSet;
    const current = set?.pages.find((p) => p.index === doc.underlay?.sheetPage);
    if (!set || !current || !isPlanPage(current)) return;
    const floor = doc.underlay?.levelId || current.levelId;
    const pieces = [];
    for (const page of pagesForLevel(set, floor)) {
      if (page.levelId === floor) pieces.push({ page, region: null });
      const regions = regionsOf(page)?.filter((region) => region.levelId === floor && (!region.role || region.role === "plan"));
      for (const region of regions || []) pieces.push({ page, region });
    }
    if (pieces.length < 2) return;
    const at = pieces.findIndex((piece) => piece.page.index === current.index && (piece.region?.id || null) === (doc.underlay?.regionId || null));
    const next = pieces[at + (e.key === "PageDown" ? 1 : -1)];
    e.preventDefault();
    if (next) {
      pickedKey = next.region?.id || `p${next.page.index}`;
      goToPage(next.page, { regionId: next.region?.id });
    }
  });

  let nowKey = "";
  let nowBits = null;

  /** Cut starts here, from the whole page. The boxes are marked on the plan. A page that has cuts can be cut again. */
  function beginSplit(page) {
    if (!page) return;
    if (!isPlanPage(page) || !page.levelId) {
      ctx.setStatus("Put this page on a level before cutting it.", "warn");
      return;
    }
    pickedKey = `p${page.index}`;
    if (ctx.doc().underlay?.sheetPage !== page.index || ctx.doc().underlay?.regionId) goToPage(page);
    ctx.startSplitPage?.();
  }

  function ensureNow() {
    if (nowBits) return nowBits;
    const name = h("span", { class: "sheet-now-name" });
    // Typed scale (1:100, or just 100). This is the only copy: the Adjust bar does not repeat the name or the scale.
    const scale = h("input", {
      type: "text",
      class: "sheet-now-scale",
      autocomplete: "off",
      "aria-label": "Printed scale",
      title: "The scale printed on this sheet. Measurements use it.",
    });
    const keepKeys = (event) => event.stopPropagation();
    scale.addEventListener("keydown", keepKeys);
    scale.addEventListener("pointerdown", keepKeys);
    scale.addEventListener("change", () => {
      const doc = ctx.doc();
      const n = parsePrintedScale(scale.value);
      const index = doc.underlay?.sheetPage;
      if (n && Number.isInteger(index) && setPageScale(doc.sheetSet, index, n, { regionId: doc.underlay?.regionId || null })) ctx.changed();
      else syncNow();
    });
    scale.addEventListener("blur", () => syncNow());
    const status = h("span", { class: "sheet-now-status" });
    const scaleBtn = h("button", { type: "button", text: "Set scale" });
    scaleBtn.addEventListener("click", () => ctx.calibrate?.());
    nowCard.append(name, scale, status, scaleBtn);
    nowBits = { name, scale, status, scaleBtn };
    return nowBits;
  }

  function syncNow() {
    const page = editedPage();
    if (!page) {
      nowCard.hidden = true;
      nowKey = "";
      return;
    }
    nowCard.hidden = false;
    const ui = ensureNow();
    const region = activeRegion(page);
    const record = scaleRecordOf(page, region?.id);
    const verified = Boolean(record.verified);
    ui.name.textContent = region?.label || page.label;
    if (document.activeElement !== ui.scale) ui.scale.value = formatPrintedScale(record.printedScale);
    ui.scale.classList.toggle("is-ok", verified);
    ui.scale.classList.toggle("is-warn", !verified);
    ui.status.hidden = verified;
    ui.status.textContent = verified ? "" : "not checked";
    // Modify | Sheet already carries Set scale whenever an underlay mode is
    // running, so this card does not repeat the button in that state.
    ui.scaleBtn.hidden = verified || Boolean(ctx.underlayMode?.());
  }

  /** Refresh the status bar. Cheap; called on every render. */
  function sync() {
    const needs = api.sheetSetNeedsPdf(ctx.doc());
    const loading = ctx.loadingName?.() || null;
    loadChip.hidden = !loading;
    if (loading) loadChip.textContent = `Loading ${loading}…`;
    repickBar.hidden = !needs;
    if (needs) {
      const waiting = api.sourcesNeedingFile(ctx.doc());
      const first = waiting[0];
      const more = waiting.length > 1 ? ` (${waiting.length} files are waiting)` : "";
      repickText.textContent = first?.assetId
        ? `${first.name} is not loaded in this session.${more}`
        : `${first?.name ?? "The plan file"} was saved before plan files were stored. Choose it once and it will be kept.${more}`;
    }
    syncList();
    syncNow();
  }

  // --- reference panel -------------------------------------------------------
  //
  // Any page can sit beside the plan, not over it. Elevations, sections and
  // other each hold as many sheets as you mark. The window is fixed to the
  // screen, so it can be dragged over the building cut and the inspector.
  // Wheel zooms at the pointer, drag pans the page. Measure takes two clicks
  // and reports the real length at the page's printed scale; "Use as floor to
  // ceiling" writes that length onto the level selected in the footer.

  const PX_PER_PT = REFERENCE_DPI / 72;
  const REF_MIN_ZOOM = 0.05;
  const REF_MAX_ZOOM = 4;
  /** Canvas pixels per point are capped so a zoomed A1 sheet stays within memory; CSS stretches the rest. */
  const REF_MAX_RENDER = 2.2;

  let refPanel = null;
  let refDispose = null;

  function closeReference() {
    refDispose?.();
    refDispose = null;
    refPanel?.remove();
    refPanel = null;
  }

  function openReference(pageIndex) {
    const doc = ctx.doc();
    const set = doc.sheetSet;
    const wanted = set?.pages.find((p) => p.index === pageIndex);
    if (!set?.pages?.length) {
      ctx.setStatus("Import a plan set first.", "warn");
      return;
    }
    if (!api.hasOpenPdf()) {
      ctx.setStatus(`${api.sourcesNeedingFile(doc)[0]?.name ?? set.pdfName} is not loaded in this session. Choose the PDF first.`, "warn");
      return;
    }
    if (refPanel) {
      refPanel.switchTo?.(pageIndex);
      return;
    }

    const extras = new Set();
    let group = "elevation";
    const remembered = { elevation: null, section: null, other: null };
    let current = wanted
      || set.pages.find((p) => p.role === "elevation")
      || set.pages.find((p) => p.role === "section")
      || set.pages.find((p) => p.role === "other")
      || null;
    let zoom = 0.3;
    let measuring = false;
    let points = [];
    let renderJob = null;
    let renderTimer = 0;
    let renderToken = 0;

    const wrapper = h("div", { class: "sheet-set-ref-page" });
    const svgNS = "http://www.w3.org/2000/svg";
    const overlay = document.createElementNS(svgNS, "svg");
    overlay.setAttribute("class", "sheet-set-ref-overlay");
    const scroller = h("div", { class: "sheet-set-ref-scroll" }, wrapper);
    const kindTabs = h("div", { class: "sheet-set-ref-kinds", role: "tablist", "aria-label": "Elevations, sections or other" });
    const pageTabs = h("div", { class: "sheet-set-ref-pages", role: "tablist", "aria-label": "Pages in this group" });
    const zoomLabel = h("span", { class: "sheet-set-zoom" });
    const measureButton = h("button", { type: "button", "aria-pressed": "false", title: "Click two points to measure a length at this page's printed scale", text: "Measure" });
    const refSnap = h("label", { class: "sheet-set-snap", title: "Snap measure clicks to this page's vector corners" },
      h("input", { type: "checkbox" }), " Snap");
    const refSnapCheck = refSnap.querySelector("input");
    refSnapCheck.checked = ctx.pdfSnap?.enabled() ?? true;
    refSnapCheck.addEventListener("change", () => ctx.pdfSnap?.setEnabled(refSnapCheck.checked));
    const readout = h("span", { class: "sheet-set-measure-readout", text: "" });
    const useButton = h("button", { type: "button", text: "Use as floor to ceiling", hidden: true });
    const scaleField = h("input", { type: "text", class: "sheet-set-scale", list: "sheet-set-scales-panel", "aria-label": "Printed scale of this page", title: "The scale printed on this sheet. Measurements use it." });
    const scaleList = h("datalist", { id: "sheet-set-scales-panel" }, PRINTED_SCALES.map((s) => h("option", { value: `1:${s}` })));

    // Ceiling height: typed from the section, or taken from a measurement the user chose to keep.
    const levelSelect = h("select", { "aria-label": "Level" }, ctx.levels().map((l) => h("option", { value: l.id, text: l.name || l.id })));
    levelSelect.value = ctx.activeLevel() || levelSelect.options[0]?.value || "";
    const ceiling = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", "aria-label": "Floor to ceiling in millimetres", title: "Floor-to-ceiling height of the selected level, in millimetres" });
    const ceilingNote = h("span", { class: "sheet-set-ceiling-note" });
    const levelName = () => ctx.levels().find((l) => l.id === levelSelect.value)?.name || levelSelect.value;
    const showCeiling = () => {
      const level = ctx.levels().find((l) => l.id === levelSelect.value);
      const typed = set.ceilingHeights[levelSelect.value];
      const value = Number.isFinite(typed) ? typed : level?.floorToCeiling;
      ceiling.value = Number.isFinite(value) ? String(Math.round(value * 1000)) : "";
      ceilingNote.textContent = Number.isFinite(typed) ? "set by you" : Number.isFinite(level?.floorToCeiling) ? "template default" : "not set";
      const name = levelName();
      useButton.title = name
        ? `Save this measurement as the floor-to-ceiling height of ${name}`
        : "Save this measurement as the floor-to-ceiling height";
    };
    /** "1 700", "1700" and "1,7" (a decimal comma) are millimetres. Blank clears. */
    const parseCeilingMm = (text) => {
      const t = String(text ?? "").trim().replace(/\s/g, "").replace(/mm$/i, "");
      if (!t) return null;
      const n = Number(t.replace(",", "."));
      return Number.isFinite(n) ? n : NaN;
    };
    const saveCeiling = () => {
      const mm = parseCeilingMm(ceiling.value);
      if (Number.isNaN(mm)) {
        ctx.setStatus("Enter the floor-to-ceiling height in millimetres, e.g. 2700.", "warn");
        showCeiling();
        return;
      }
      const metres = mm === null ? null : mm / 1000;
      const prev = set.ceilingHeights[levelSelect.value];
      const prevMm = Number.isFinite(prev) ? Math.round(prev * 1000) : null;
      const nextMm = metres === null ? null : Math.round(metres * 1000);
      if (prevMm === nextMm) {
        showCeiling();
        return;
      }
      if (metres !== null && !(metres > 0 && metres < 20)) {
        ctx.setStatus("Enter the floor-to-ceiling height in millimetres, e.g. 2700.", "warn");
        showCeiling();
        return;
      }
      if (!levelSelect.value) {
        ctx.setStatus("Choose the level this height belongs to.", "warn");
        return;
      }
      ctx.pushUndo?.("Set ceiling height");
      if (!setCeilingHeight(set, levelSelect.value, metres)) {
        ctx.setStatus("Enter the floor-to-ceiling height in millimetres, e.g. 2700.", "warn");
        showCeiling();
        return;
      }
      ctx.levelsChanged();
      showCeiling();
      const name = levelName();
      ctx.setStatus(metres === null ? `Ceiling height cleared on ${name}.` : `Floor to ceiling set to ${Math.round(metres * 1000)} mm on ${name}.`, "ok");
    };
    levelSelect.addEventListener("change", showCeiling);
    ceiling.addEventListener("change", saveCeiling);
    ceiling.addEventListener("keydown", (e) => {
      if (e.key === "Enter") saveCeiling();
    });

    const ptW = () => current.pixelWidth / PX_PER_PT;
    const ptH = () => current.pixelHeight / PX_PER_PT;

    function measuredMetres() {
      if (!current || points.length < 2) return null;
      const d = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
      return referenceDistanceMetres(d, current.printedScale);
    }

    function paintOverlay() {
      if (!current) {
        readout.textContent = "";
        useButton.hidden = true;
        return;
      }
      overlay.setAttribute("viewBox", `0 0 ${current.pixelWidth} ${current.pixelHeight}`);
      overlay.replaceChildren();
      const ink = "#941519";
      const dot = (p) => {
        const c = document.createElementNS(svgNS, "circle");
        c.setAttribute("cx", p.x);
        c.setAttribute("cy", p.y);
        c.setAttribute("r", 7 / Math.max(zoom, 0.05) / PX_PER_PT * 1.0);
        c.setAttribute("fill", ink);
        overlay.append(c);
      };
      if (points.length === 2) {
        const l = document.createElementNS(svgNS, "line");
        l.setAttribute("x1", points[0].x);
        l.setAttribute("y1", points[0].y);
        l.setAttribute("x2", points[1].x);
        l.setAttribute("y2", points[1].y);
        l.setAttribute("stroke", ink);
        l.setAttribute("stroke-width", "2");
        l.setAttribute("vector-effect", "non-scaling-stroke");
        overlay.append(l);
      }
      points.forEach(dot);
      const m = measuredMetres();
      readout.textContent = m ? `${Math.round(m * 1000).toLocaleString("en-ZA")} mm at 1:${current.printedScale}` : measuring ? (points.length ? "Click the second point" : "Click the first point") : "";
      useButton.hidden = !m;
    }

    function sizePage() {
      wrapper.style.width = `${Math.round(ptW() * zoom)}px`;
      wrapper.style.height = `${Math.round(ptH() * zoom)}px`;
      zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    }

    /** CSS stretches the old bitmap at once; the sharp render swaps in when the zoom settles. */
    function scheduleRender() {
      clearTimeout(renderTimer);
      renderTimer = setTimeout(renderNow, 150);
    }

    async function renderNow() {
      if (!current) return;
      renderJob?.cancel();
      const token = ++renderToken;
      const next = document.createElement("canvas");
      next.className = "sheet-set-ref-canvas";
      renderJob = api.renderReferencePage(current.index, next, Math.min(zoom, REF_MAX_RENDER));
      const ok = await renderJob.promise;
      if (!ok || token !== renderToken || !refPanel) return;
      wrapper.querySelector("canvas")?.remove();
      wrapper.prepend(next);
    }

    function setZoom(z, anchor) {
      if (!current) return;
      const before = zoom;
      zoom = Math.min(REF_MAX_ZOOM, Math.max(REF_MIN_ZOOM, z));
      if (zoom === before) return;
      const ax = anchor?.x ?? scroller.clientWidth / 2;
      const ay = anchor?.y ?? scroller.clientHeight / 2;
      const wx = (scroller.scrollLeft + ax) / before;
      const wy = (scroller.scrollTop + ay) / before;
      sizePage();
      scroller.scrollLeft = wx * zoom - ax;
      scroller.scrollTop = wy * zoom - ay;
      paintOverlay();
      scheduleRender();
    }

    function fit() {
      if (!current) return;
      zoom = Math.min(REF_MAX_ZOOM, Math.max(REF_MIN_ZOOM, (scroller.clientWidth - 2) / ptW()));
      sizePage();
      scroller.scrollLeft = 0;
      scroller.scrollTop = 0;
      paintOverlay();
      scheduleRender();
    }

    const GROUPS = [["elevation", "Elevations"], ["section", "Sections"], ["other", "Other"]];

    function groupOf(page) {
      if (!page) return null;
      if (page.role === "elevation" || page.role === "section") return page.role;
      if (page.role === "other" || extras.has(page.index)) return "other";
      return null;
    }

    function pagesIn(which) {
      if (which === "elevation" || which === "section") return set.pages.filter((p) => p.role === which);
      const more = set.pages.filter((p) => p.role === "other");
      for (const index of extras) {
        const page = set.pages.find((p) => p.index === index);
        if (page && page.role !== "elevation" && page.role !== "section" && page.role !== "other") more.push(page);
      }
      return more;
    }

    function showEmpty(which) {
      const name = which === "elevation" ? "Elevation" : which === "section" ? "Section" : "Other";
      const noun = which === "elevation" ? "elevations" : which === "section" ? "sections" : "other pages";
      wrapper.style.width = "";
      wrapper.style.height = "";
      wrapper.replaceChildren(h("p", {
        class: "sheet-set-ref-empty",
        text: `No ${noun} yet. In the sheet list, set a page's type to ${name}.`,
      }));
    }

    function rebuildChrome() {
      kindTabs.replaceChildren(...GROUPS.map(([id, label]) => {
        const n = pagesIn(id).length;
        return h("button", {
          type: "button",
          role: "tab",
          "aria-selected": String(group === id),
          text: n ? `${label} ${n}` : label,
          onclick: () => switchGroup(id),
        });
      }));
      const list = pagesIn(group);
      pageTabs.hidden = list.length === 0;
      pageTabs.replaceChildren(...list.map((p) => h("button", {
        type: "button",
        role: "tab",
        "data-index": String(p.index),
        "aria-selected": String(p.index === current?.index),
        title: p.label,
        text: p.label,
        onclick: () => switchTo(p.index),
      })));
    }

    function switchGroup(id) {
      group = id;
      const list = pagesIn(id);
      const page = list.find((p) => p.index === remembered[id]) || list[0];
      if (page) switchTo(page.index);
      else {
        current = null;
        points = [];
        remembered[id] = null;
        rebuildChrome();
        showEmpty(id);
        paintOverlay();
      }
    }

    function switchTo(index) {
      const page = set.pages.find((p) => p.index === index);
      if (!page) return;
      if (page.role === "elevation" || page.role === "section" || page.role === "other") extras.delete(page.index);
      else extras.add(page.index);
      group = groupOf(page) || "other";
      remembered[group] = page.index;
      current = page;
      points = [];
      scaleField.value = formatPrintedScale(current.printedScale);
      wrapper.replaceChildren(overlay);
      rebuildChrome();
      if (ctx.pdfSnap?.enabled()) api.ensurePageLinework?.(current.index);
      fit();
    }

    function refresh() {
      if (current) {
        const page = set.pages.find((p) => p.index === current.index);
        const nextGroup = page ? groupOf(page) : null;
        if (page && nextGroup && pagesIn(nextGroup).some((p) => p.index === page.index)) {
          if (nextGroup !== group) group = nextGroup;
          remembered[group] = page.index;
          current = page;
          rebuildChrome();
          return;
        }
      }
      const list = pagesIn(group);
      if (list[0]) switchTo(list[0].index);
      else switchGroup(group);
    }

    measureButton.addEventListener("click", () => {
      measuring = !measuring;
      points = [];
      measureButton.setAttribute("aria-pressed", String(measuring));
      scroller.classList.toggle("is-measuring", measuring);
      paintOverlay();
    });
    scroller.addEventListener("click", (e) => {
      if (!current || !measuring || panMoved) return;
      const r = wrapper.getBoundingClientRect();
      let point = { x: ((e.clientX - r.left) / zoom) * PX_PER_PT, y: ((e.clientY - r.top) / zoom) * PX_PER_PT };
      if (ctx.pdfSnap?.enabled()) {
        api.ensurePageLinework?.(current.index);
        const radius = (10 / Math.max(zoom, 0.05)) * PX_PER_PT;
        const hit = api.snapReferencePixel?.(current.index, point.x, point.y, radius);
        if (hit) point = { x: hit.x, y: hit.y };
      }
      points = points.length >= 2 ? [point] : [...points, point];
      paintOverlay();
    });
    useButton.addEventListener("click", () => {
      const m = measuredMetres();
      if (!m) return;
      ceiling.value = String(Math.round(m * 1000));
      saveCeiling();
    });
    scaleField.addEventListener("change", () => {
      if (!current) return;
      const n = parsePrintedScale(scaleField.value);
      if (n && n !== current.printedScale) {
        ctx.pushUndo?.("Set sheet scale");
        setPageScale(set, current.index, n);
        ctx.changed();
      }
      scaleField.value = formatPrintedScale(current.printedScale);
      paintOverlay();
    });

    // Wheel zooms at the pointer; dragging pans (unless measuring).
    scroller.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = scroller.getBoundingClientRect();
      setZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), { x: e.clientX - r.left, y: e.clientY - r.top });
    }, { passive: false });
    let panFrom = null;
    let panMoved = false;
    scroller.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      panFrom = { x: e.clientX, y: e.clientY, left: scroller.scrollLeft, top: scroller.scrollTop };
      panMoved = false;
      scroller.setPointerCapture(e.pointerId);
    });
    scroller.addEventListener("pointermove", (e) => {
      if (!panFrom) return;
      const dx = e.clientX - panFrom.x;
      const dy = e.clientY - panFrom.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) panMoved = true;
      if (measuring && !panMoved) return;
      scroller.scrollLeft = panFrom.left - dx;
      scroller.scrollTop = panFrom.top - dy;
    });
    const endPan = () => {
      panFrom = null;
      setTimeout(() => (panMoved = false), 0);
    };
    scroller.addEventListener("pointerup", endPan);
    scroller.addEventListener("pointercancel", endPan);

    const dragHandle = h("span", { class: "sheet-set-ref-drag", title: "Drag to move this panel", "aria-label": "Move panel", text: "⠿" });
    const resizeHandle = h("div", { class: "sheet-set-ref-resize", title: "Drag to resize", "aria-label": "Resize panel" });
    const panel = h("div", { class: "sheet-set-ref-window", role: "dialog", "aria-label": "Reference sheets" },
      h("div", { class: "sheet-set-ref-head" },
        dragHandle,
        kindTabs,
        measureButton,
        refSnap,
        h("button", { type: "button", text: "Fit", title: "Fit the page to the width", onclick: fit }),
        h("button", { type: "button", "aria-label": "Zoom out", text: "−", onclick: () => setZoom(zoom / 1.25) }),
        zoomLabel,
        h("button", { type: "button", "aria-label": "Zoom in", text: "+", onclick: () => setZoom(zoom * 1.25) }),
        h("button", { type: "button", text: "Close", onclick: closeReference })),
      pageTabs,
      scroller,
      h("div", { class: "sheet-set-ref-foot" },
        h("label", {}, "Printed ", scaleField),
        readout,
        useButton,
        h("span", { class: "sheet-set-ref-spacer" }),
        h("label", {}, "Level ", levelSelect),
        h("label", {}, "Floor to ceiling ", ceiling, " mm"),
        ceilingNote),
      scaleList,
      resizeHandle);

    const clamp = (n, a, b) => Math.min(Math.max(n, a), b);
    function placePanel() {
      if (panel.dataset.placed) return;
      const r = panel.getBoundingClientRect();
      panel.style.left = `${r.left}px`;
      panel.style.top = `${r.top}px`;
      panel.style.right = "auto";
      panel.style.bottom = "auto";
      panel.style.width = `${r.width}px`;
      panel.style.height = `${r.height}px`;
      panel.dataset.placed = "1";
    }
    function trackPointer(startEvent, onMove) {
      startEvent.preventDefault();
      startEvent.stopPropagation();
      const id = startEvent.pointerId;
      const target = startEvent.currentTarget;
      target.setPointerCapture?.(id);
      const move = (ev) => {
        if (ev.pointerId === id) onMove(ev);
      };
      const end = (ev) => {
        if (ev.pointerId !== id) return;
        target.removeEventListener("pointermove", move);
        target.removeEventListener("pointerup", end);
        target.removeEventListener("pointercancel", end);
      };
      target.addEventListener("pointermove", move);
      target.addEventListener("pointerup", end);
      target.addEventListener("pointercancel", end);
    }
    function startMove(e) {
      if (e.button !== 0) return;
      placePanel();
      const start = { x: e.clientX, y: e.clientY, left: parseFloat(panel.style.left), top: parseFloat(panel.style.top) };
      trackPointer(e, (ev) => {
        const maxL = Math.max(0, window.innerWidth - panel.offsetWidth);
        const maxT = Math.max(0, window.innerHeight - panel.offsetHeight);
        panel.style.left = `${clamp(start.left + ev.clientX - start.x, 0, maxL)}px`;
        panel.style.top = `${clamp(start.top + ev.clientY - start.y, 0, maxT)}px`;
      });
    }
    dragHandle.addEventListener("pointerdown", startMove);
    panel.querySelector(".sheet-set-ref-head").addEventListener("pointerdown", (e) => {
      if (e.target.closest("button, input, select, label, .sheet-set-ref-drag")) return;
      startMove(e);
    });
    resizeHandle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      placePanel();
      const start = { x: e.clientX, y: e.clientY, left: parseFloat(panel.style.left), top: parseFloat(panel.style.top), w: panel.offsetWidth, h: panel.offsetHeight };
      trackPointer(e, (ev) => {
        const minW = Math.min(320, window.innerWidth);
        const minH = Math.min(220, window.innerHeight);
        let width = clamp(start.w + ev.clientX - start.x, minW, window.innerWidth);
        let height = clamp(start.h + ev.clientY - start.y, minH, window.innerHeight);
        let left = start.left;
        let top = start.top;
        if (left + width > window.innerWidth) left = Math.max(0, window.innerWidth - width);
        if (top + height > window.innerHeight) top = Math.max(0, window.innerHeight - height);
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
        panel.style.width = `${width}px`;
        panel.style.height = `${height}px`;
      });
    });

    panel.switchTo = (i) => {
      if (Number.isInteger(i)) switchTo(i);
    };
    panel.refresh = refresh;
    refPanel = panel;
    refDispose = () => {
      clearTimeout(renderTimer);
      renderToken++;
      renderJob?.cancel();
    };
    document.body.append(panel);
    showCeiling();
    // Layout is known only once attached.
    requestAnimationFrame(() => {
      if (current) switchTo(current.index);
      else switchGroup("elevation");
    });
  }

  return {
    ask, toast, confirmReplace, trackUpload,
    goToSheet: (index, options) => {
      const page = ctx.doc().sheetSet?.pages.find((p) => p.index === index);
      if (page) goToPage(page, options);
    },
    sheetAction, closeSheetMenu,
    setListVisible, dockList, listVisible: () => listShown, openPicker, importFile: openImport, openReference: () => openReference(), afterCalibration, sync, closeDialog, closeReference,
    placeableFor, placeOrMoveHere, floorName };
}
