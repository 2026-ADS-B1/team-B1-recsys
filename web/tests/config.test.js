// Tests of the flags (js/config.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../js/config.js");

test("by default the store is the real accounts API, the shelf and the counter are open and the unfinished parts are off", () => {
  const config = C.build("");
  assert.equal(config.store, "api");
  assert.equal(config.street3d, false);
  assert.equal(config.music, false);
  assert.equal(config.themedRooms, true);
  assert.equal(config.catalogueShelfView, false);
  assert.deepEqual(config.pages, { shelf: true, films: true, members: true, onboarding: true });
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
  config.pages.onboarding = false;
  assert.equal(C.DEFAULTS.pages.onboarding, true);
  assert.equal(C.build("").pages.onboarding, true);
});

test("?street3d=on or off in the address switches the 3D street for a test", () => {
  assert.equal(C.build("").street3d, false);
  assert.equal(C.build("?street3d=on").street3d, true);
  assert.equal(C.build("?street3d=1&store=mock").street3d, true);
  assert.equal(C.build("?street3d=OFF").street3d, false);
  assert.equal(C.street3dFromSearch("?street3d=maybe"), null);
  assert.equal(C.build("?street3d=maybe").street3d, false);
});

test("the choice of the 3D street is kept for the tab, and the address wins over it", () => {
  assert.equal(C.build("", "on").street3d, true);
  assert.equal(C.build("", "off").street3d, false);
  assert.equal(C.build("", null).street3d, false);
  assert.equal(C.build("?street3d=off", "on").street3d, false);
  assert.equal(C.build("?street3d=on", "off").street3d, true);
  assert.equal(C.build("", "maybe").street3d, false);
});
