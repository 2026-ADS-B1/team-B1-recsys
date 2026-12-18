// Tests of the flags (js/config.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../js/config.js");

test("by default the store is the real accounts API, the shelf and the counter are open and the unfinished parts are off", () => {
  const config = C.build("");
  assert.equal(config.store, "api");
  assert.equal(config.street3d, true);
  assert.equal(config.street3dDefault, "3d");
  assert.equal(config.view, "3d");
  assert.equal(config.music, false);
  assert.equal(config.themedRooms, true);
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

test("?street3d=on or off in the address overrides the flag and the view for a test", () => {
  assert.equal(C.build("").street3d, true);
  assert.equal(C.build("?street3d=on").street3d, true);
  assert.equal(C.build("?street3d=1&store=mock").street3d, true);
  assert.equal(C.build("?street3d=OFF").street3d, false);
  assert.equal(C.build("?street3d=off").view, "2d");
  assert.equal(C.build("?street3d=on", null, "2d").view, "3d");
  assert.equal(C.street3dFromSearch("?street3d=maybe"), null);
  assert.equal(C.build("?street3d=maybe").street3d, true); // not understood: the default
});

test("the override of the tab keeps the 3D shop off after an error, and the address wins over it", () => {
  assert.equal(C.build("", "on").view, "3d");
  assert.equal(C.build("", "off").street3d, false);
  assert.equal(C.build("", "off").view, "2d");
  assert.equal(C.build("", null).street3d, true);
  assert.equal(C.build("?street3d=off", "on").street3d, false);
  assert.equal(C.build("?street3d=on", "off").street3d, true);
  assert.equal(C.build("", "maybe").street3d, true);
});

test("without a choice the visitor starts in 3D, and a saved choice wins over the default", () => {
  assert.equal(C.build("", null, null).view, "3d");
  assert.equal(C.build("", null, "2d").view, "2d");
  assert.equal(C.build("", null, "3d").view, "3d");
  assert.equal(C.build("", null, "sideways").view, "3d"); // not a view: the default
  assert.equal(C.build("", null, "2d").street3d, true); // the switch is still offered
});

test("the saved view is read and written as 3d or 2d only", () => {
  const data = {};
  const storage = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)) };
  assert.equal(C.readView(storage), null);
  assert.equal(C.saveView(storage, "2d"), true);
  assert.equal(data[C.VIEW_KEY], "2d");
  assert.equal(C.readView(storage), "2d");
  assert.equal(C.saveView(storage, " 3D "), true);
  assert.equal(C.readView(storage), "3d");
  assert.equal(C.saveView(storage, "flat"), false);
  assert.equal(C.readView(storage), "3d");
  data[C.VIEW_KEY] = "garbage";
  assert.equal(C.readView(storage), null);
});

test("a browser without storage (private mode) does not break the saved view", () => {
  const broken = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("denied");
    },
  };
  assert.equal(C.readView(broken), null);
  assert.equal(C.saveView(broken, "2d"), false);
  assert.equal(C.readView(null), null);
  assert.equal(C.saveView(null, "2d"), false);
});
