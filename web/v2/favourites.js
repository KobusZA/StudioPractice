// The rail's favourites: the views-and-outputs shortcuts a person has chosen
// to keep one click away, next to Practice operations / Jobs / New job.
//
// Deliberately not "pin any ribbon button": ribbon.js buttons are plain text
// (no icon per item - see renderRibbon()), and most of them need a selection
// or a loaded sheet to mean anything at all. A rail icon sitting on its own
// has to be something that means the same thing every time it is clicked, so
// the catalogue below is hand-picked rather than generated from the ribbon,
// and deliberately short - this is a shortlist, not the whole app.
//
// The chosen ids are stored on the person (server/src/auth.js
// getUserSettings/updateUserSettings), with a localStorage mirror so the rail
// does not sit empty while that call is in flight or offline. See ui.js for
// the wiring: this module only has data and markup.

/** Every command a person may add to their rail. Order here is the order
 * offered in the "Add a shortcut" picker, not the order on the rail -
 * the rail follows each person's own choice (and re-click order). */
export const FAVOURITE_CATALOG = [
  {
    id: "section-screen",
    command: "section-screen",
    label: "Saved sections",
    svg: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M4 12h16"/><path d="M8 9l-2 3 2 3M16 9l2 3-2 3"/>',
  },
  {
    id: "view-3d",
    command: "view-3d",
    label: "3D",
    // Two letters fit the rail tile. The cube alone is a view; the letters say which.
    caption: "3D",
    svg: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  },
  {
    id: "boq",
    command: "boq",
    label: "Bill of quantities",
    svg: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M8.5 8h7M8.5 12h7M8.5 16h4"/>',
  },
  {
    id: "bom",
    command: "bom",
    label: "Bill of materials",
    svg: '<path d="M12 3 3 8l9 5 9-5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  },
  {
    id: "sheets",
    command: "sheets",
    label: "Sheets (A0\u2013A4)",
    svg: '<path d="M6 3h8l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v4h4"/><path d="M8.5 12h7M8.5 15.5h5"/>',
  },
  {
    id: "export-dxf",
    command: "export-dxf",
    label: "Export CAD",
    svg: '<path d="M12 15V4M8 8l4-4 4 4"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
  },
  {
    id: "check",
    command: "check",
    label: "Run checks",
    svg: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 11l2 2 4-4"/>',
  },
  {
    id: "project-info",
    command: "project-info",
    label: "Project settings",
    svg: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 6.2l2.1 2.1M17.7 15.7l2.1 2.1M2 12h3M19 12h3M4.2 17.8l2.1-2.1M17.7 8.3l2.1-2.1"/>',
  },
  {
    id: "satellite",
    command: "satellite",
    label: "Satellite",
    svg: '<path d="M12 21s7-7.5 7-12a7 7 0 1 0-14 0c0 4.5 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  },
  {
    id: "elevation",
    command: "elevation",
    label: "Elevation",
    svg: '<path d="M4 21V9l8-5 8 5v12"/><path d="M9 21v-6h6v6"/><path d="M9 13h.01M15 13h.01"/>',
  },
];

/** A new person's rail, before they have ever chosen their own. */
export const DEFAULT_FAVOURITES = ["section-screen", "view-3d", "boq"];

/** Keeps the rail scannable. The picker refuses a 7th rather than scrolling. */
export const MAX_FAVOURITES = 6;

const LOCAL_KEY = "v2.rail.favourites";

export function catalogItem(id) {
  return FAVOURITE_CATALOG.find((item) => item.id === id) || null;
}

/** A list, trimmed to ids this build actually knows and the cap it allows.
 * An id from a newer build that this one has never heard of is dropped
 * rather than rendered blank - the person just does not see it here, and it
 * comes back the moment they open a build that does know it (the save is
 * never rewritten to drop it). */
export function sanitizeFavourites(ids) {
  if (!Array.isArray(ids)) return null;
  const seen = new Set();
  const kept = [];
  for (const id of ids) {
    if (typeof id !== "string" || seen.has(id) || !catalogItem(id)) continue;
    seen.add(id);
    kept.push(id);
    if (kept.length >= MAX_FAVOURITES) break;
  }
  return kept;
}

/** Null when nothing usable is stored - the caller's cue to fall back to
 * DEFAULT_FAVOURITES, same as a server row that was never set. */
export function readLocalFavourites(storage = safeStorage()) {
  if (!storage) return null;
  let raw;
  try {
    raw = storage.getItem(LOCAL_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    return sanitizeFavourites(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeLocalFavourites(ids, storage = safeStorage()) {
  if (!storage) return;
  try {
    storage.setItem(LOCAL_KEY, JSON.stringify(ids));
  } catch {
    // Quota or private mode. The rail still works for this tab from memory;
    // it just will not survive a reload, which is the same shape of
    // degradation the rest of the app accepts from storage (see cloud.js).
  }
}

function safeStorage() {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The rail's own buttons, one per chosen id, in that order. Unknown ids are
 * silently skipped (sanitize() already keeps the saved list clean, but a
 * caller holding a stale array - e.g. mid-sync - must not render a blank
 * tile). */
export function renderFavouriteButtons(ids) {
  return ids
    .map((id) => catalogItem(id))
    .filter(Boolean)
    .map((item) => {
      const name = escapeHtml(item.label);
      const written = item.caption
        ? `<span class="app-rail-caption">${escapeHtml(item.caption)}</span>`
        : `<span class="visually-hidden">${name}</span>`;
      return (
        `<button type="button" class="app-rail-item${item.caption ? " has-caption" : ""}" data-rail-command="${item.command}" data-favourite-id="${item.id}" title="${name}">`
        + `<svg viewBox="0 0 24 24" aria-hidden="true">${item.svg}</svg>`
        + written
        + `</button>`
      );
    })
    .join("");
}

/** The "Add a shortcut" popover: the whole catalogue, each tile showing
 * whether it is already on the rail. A tile is a plain button either way -
 * clicking a pinned one unpins it - so the whole interaction is ordinary left
 * clicks, nothing held down and nothing right-clicked. */
export function renderFavouritePicker(ids) {
  const atCap = ids.length >= MAX_FAVOURITES;
  const rows = FAVOURITE_CATALOG.map((item) => {
    const pinned = ids.includes(item.id);
    const disabled = !pinned && atCap;
    return (
      `<button type="button" class="rail-picker-item${pinned ? " is-pinned" : ""}" `
      + `data-favourite-toggle="${item.id}" role="checkbox" aria-checked="${pinned}" `
      + `${disabled ? "disabled" : ""} title="${disabled ? `Remove one first \u2014 the rail holds ${MAX_FAVOURITES}.` : ""}">`
      + `<svg viewBox="0 0 24 24" aria-hidden="true">${item.svg}</svg>`
      + `<span class="rail-picker-label">${escapeHtml(item.label)}</span>`
      + `<svg class="rail-picker-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l4 4 10-10"/></svg>`
      + `</button>`
    );
  });
  return (
    `<p class="rail-picker-title">Add a shortcut</p>`
    + `<div class="rail-picker-grid">${rows.join("")}</div>`
    + `<p class="rail-picker-hint">Up to ${MAX_FAVOURITES}. Click one on the rail\u2019s + to add or remove it here.</p>`
  );
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
