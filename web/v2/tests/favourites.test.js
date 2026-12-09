// The rail favourites: a curated catalogue, a cap, and a localStorage mirror.
// The cloud side (getUserSettings/setUserSettings) is covered in
// cloud.test.js; this file is the data and markup favourites.js owns on its
// own.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_FAVOURITES, FAVOURITE_CATALOG, MAX_FAVOURITES,
  catalogItem, readLocalFavourites, renderFavouriteButtons, renderFavouritePicker,
  sanitizeFavourites, writeLocalFavourites,
} from "../favourites.js";

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}

test("the default favourites are all real catalogue entries", () => {
  for (const id of DEFAULT_FAVOURITES) assert.ok(catalogItem(id), `${id} is not in the catalogue`);
  assert.ok(DEFAULT_FAVOURITES.length <= MAX_FAVOURITES);
});

test("catalogItem finds an entry by id, or null for a stranger", () => {
  assert.equal(catalogItem("section-screen").label, "Saved sections");
  assert.equal(catalogItem("boq").label, "Bill of quantities");
  assert.equal(catalogItem("bom").label, "Bill of materials");
  assert.equal(catalogItem("not-a-real-id"), null);
});

// --- sanitizeFavourites ------------------------------------------------

test("sanitizeFavourites drops unknown ids, keeping the known ones", () => {
  assert.deepEqual(sanitizeFavourites(["boq", "not-a-real-id", "view-3d"]), ["boq", "view-3d"]);
});

test("sanitizeFavourites drops a duplicate rather than keeping two", () => {
  assert.deepEqual(sanitizeFavourites(["boq", "boq", "view-3d"]), ["boq", "view-3d"]);
});

test("sanitizeFavourites caps at MAX_FAVOURITES", () => {
  const ids = FAVOURITE_CATALOG.map((item) => item.id);
  assert.ok(ids.length > MAX_FAVOURITES, "the catalogue needs to exceed the cap for this test to mean anything");
  assert.equal(sanitizeFavourites(ids).length, MAX_FAVOURITES);
});

test("sanitizeFavourites is null for anything that is not an array", () => {
  assert.equal(sanitizeFavourites(null), null);
  assert.equal(sanitizeFavourites("boq"), null);
  assert.equal(sanitizeFavourites(undefined), null);
});

// --- the localStorage mirror --------------------------------------------

test("readLocalFavourites is null when nothing is stored", () => {
  assert.equal(readLocalFavourites(fakeStorage()), null);
});

test("writeLocalFavourites then readLocalFavourites round-trips", () => {
  const storage = fakeStorage();
  writeLocalFavourites(["view-3d", "boq"], storage);
  assert.deepEqual(readLocalFavourites(storage), ["view-3d", "boq"]);
});

test("readLocalFavourites sanitizes what it finds, rather than trusting it", () => {
  const storage = fakeStorage({ "v2.rail.favourites": JSON.stringify(["boq", "ancient-removed-command"]) });
  assert.deepEqual(readLocalFavourites(storage), ["boq"]);
});

test("readLocalFavourites is null rather than throwing on unparsable JSON", () => {
  const storage = fakeStorage({ "v2.rail.favourites": "{not json" });
  assert.equal(readLocalFavourites(storage), null);
});

// --- markup --------------------------------------------------------------

test("renderFavouriteButtons emits one icon button per chosen id, in order", () => {
  const html = renderFavouriteButtons(["boq", "view-3d"]);
  const order = [...html.matchAll(/data-rail-command="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["boq", "view-3d"]);
  assert.ok(html.includes("Sections window") === false, "only the chosen ids render");
});

test("the 3D favourite writes the letters on the button", () => {
  const html = renderFavouriteButtons(["view-3d"]);
  assert.match(html, /class="app-rail-item has-caption"/);
  assert.match(html, /class="app-rail-caption">3D</);
  assert.equal([...html.matchAll(/visually-hidden/g)].length, 0);
});

test("renderFavouriteButtons skips an id the catalogue no longer knows", () => {
  const html = renderFavouriteButtons(["boq", "not-a-real-id"]);
  assert.equal([...html.matchAll(/data-favourite-id/g)].length, 1);
});

test("renderFavouritePicker marks the pinned tiles and disables none under the cap", () => {
  const html = renderFavouritePicker(["boq"]);
  assert.match(html, /data-favourite-toggle="boq"[^>]*aria-checked="true"/);
  assert.doesNotMatch(html, /disabled/);
});

test("renderFavouritePicker disables the unpinned tiles once the rail is full", () => {
  const ids = FAVOURITE_CATALOG.slice(0, MAX_FAVOURITES).map((item) => item.id);
  const html = renderFavouritePicker(ids);
  const pinned = ids[0];
  const unpinned = FAVOURITE_CATALOG.find((item) => !ids.includes(item.id)).id;
  const pinnedTile = html.match(new RegExp(`<button[^>]*data-favourite-toggle="${pinned}"[^>]*>`))[0];
  const unpinnedTile = html.match(new RegExp(`<button[^>]*data-favourite-toggle="${unpinned}"[^>]*>`))[0];
  assert.doesNotMatch(pinnedTile, /\bdisabled\b/);
  assert.match(unpinnedTile, /\bdisabled\b/);
});
