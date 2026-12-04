// The rail favourites: personal, not the firm's, so they follow the sign-in
// rather than any one company.

import test from "node:test";
import assert from "node:assert/strict";
import { agent, signedUpAgent, testServer } from "./helpers.js";

test("a new account has no favourites set", async () => {
  const { baseUrl } = await testServer();
  const { client } = await signedUpAgent(baseUrl);
  const { status, body } = await client.get("/api/user/settings");
  assert.equal(status, 200);
  assert.equal(body.settings.railFavourites, null);
});

test("saving favourites round-trips, in order", async () => {
  const { baseUrl } = await testServer();
  const { client } = await signedUpAgent(baseUrl);
  const saved = await client.put("/api/user/settings", {
    railFavourites: ["boq", "view-3d", "bom"],
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.settings.railFavourites, ["boq", "view-3d", "bom"]);

  const read = await client.get("/api/user/settings");
  assert.deepEqual(read.body.settings.railFavourites, ["boq", "view-3d", "bom"]);
});

test("null clears it back to unset", async () => {
  const { baseUrl } = await testServer();
  const { client } = await signedUpAgent(baseUrl);
  await client.put("/api/user/settings", { railFavourites: ["boq"] });
  const cleared = await client.put("/api/user/settings", { railFavourites: null });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.settings.railFavourites, null);
});

test("favourites follow the account into a second session, not the browser", async () => {
  const { baseUrl } = await testServer();
  const { client: first, email } = await signedUpAgent(baseUrl);
  await first.put("/api/user/settings", { railFavourites: ["sheets", "satellite"] });

  const second = agent(baseUrl);
  await second.post("/api/auth/sign-in", { email, password: "correct horse battery" });
  const read = await second.get("/api/user/settings");
  assert.deepEqual(read.body.settings.railFavourites, ["sheets", "satellite"]);
});

test("more than the cap is refused", async () => {
  const { baseUrl } = await testServer();
  const { client } = await signedUpAgent(baseUrl);
  const tooMany = Array.from({ length: 13 }, (_, i) => `id-${i}`);
  const res = await client.put("/api/user/settings", { railFavourites: tooMany });
  assert.equal(res.status, 400, JSON.stringify(res.body));
});

test("a non-array, or a non-string id, is refused", async () => {
  const { baseUrl } = await testServer();
  const { client } = await signedUpAgent(baseUrl);
  assert.equal((await client.put("/api/user/settings", { railFavourites: "boq" })).status, 400);
  assert.equal((await client.put("/api/user/settings", { railFavourites: [1, 2] })).status, 400);
  assert.equal((await client.put("/api/user/settings", {})).status, 400);
});

test("signed out cannot read or write favourites", async () => {
  const { baseUrl } = await testServer();
  const anon = agent(baseUrl);
  assert.equal((await anon.get("/api/user/settings")).status, 401);
  assert.equal((await anon.put("/api/user/settings", { railFavourites: ["boq"] })).status, 401);
});
