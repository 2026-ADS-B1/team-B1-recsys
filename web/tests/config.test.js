// Tests of the flags (js/config.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../js/config.js");

test("by default the store is the mock and the unfinished parts are off", () => {
  const config = C.build("");
  assert.equal(config.store, "mock");
  assert.equal(config.street3d, false);
  assert.equal(config.music, false);
  assert.equal(config.themedRooms, false);
  assert.deepEqual(config.pages, { shelf: false, films: false, members: false });
});

test("?store=api in the address switches to the real accounts API", () => {
  assert.equal(C.build("?store=api").store, "api");
  assert.equal(C.build("?store=API").store, "api");
  assert.equal(C.build("?api=http://x&store=mock").store, "mock");
});

test("an unknown or empty store in the address keeps the mock", () => {
  assert.equal(C.storeFromSearch("?store=firebase"), null);
  assert.equal(C.storeFromSearch("?store="), null);
  assert.equal(C.storeFromSearch(""), null);
  assert.equal(C.build("?store=firebase").store, "mock");
});

test("changing the flags of one page does not change the defaults", () => {
  const config = C.build("");
  config.pages.shelf = true;
  assert.equal(C.DEFAULTS.pages.shelf, false);
  assert.equal(C.build("").pages.shelf, false);
});
