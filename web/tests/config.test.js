// Tests of the flags (js/config.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../js/config.js");

test("by default the store is the real accounts API, the shelf and the counter are open and the unfinished parts are off", () => {
  const config = C.build("");
  assert.equal(config.store, "api");
  assert.equal(config.street3d, false);
  assert.equal(config.music, false);
  assert.equal(config.themedRooms, false);
  assert.equal(config.catalogueShelfView, false);
  assert.deepEqual(config.pages, { shelf: true, films: true, members: true, onboarding: false });
});

test("?store=mock in the address switches to the mock (plan B)", () => {
  assert.equal(C.build("?store=mock").store, "mock");
  assert.equal(C.build("?store=MOCK").store, "mock");
  assert.equal(C.build("?api=http://x&store=mock").store, "mock");
  assert.equal(C.build("?store=api").store, "api");
});

test("an unknown or empty store in the address keeps the real API", () => {
  assert.equal(C.storeFromSearch("?store=firebase"), null);
  assert.equal(C.storeFromSearch("?store="), null);
  assert.equal(C.storeFromSearch(""), null);
  assert.equal(C.build("?store=firebase").store, "api");
});

test("changing the flags of one page does not change the defaults", () => {
  const config = C.build("");
  config.pages.onboarding = true;
  assert.equal(C.DEFAULTS.pages.onboarding, false);
  assert.equal(C.build("").pages.onboarding, false);
});
