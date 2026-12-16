// Tests of the bottom sheet focus order (js/sheet.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const Sh = require("../js/sheet.js");

test("Tab goes to the next element and back to the first after the last", () => {
  assert.equal(Sh.nextFocusIndex(0, 3, false), 1);
  assert.equal(Sh.nextFocusIndex(2, 3, false), 0);
});

test("Shift+Tab goes to the previous element and to the last from the first", () => {
  assert.equal(Sh.nextFocusIndex(2, 3, true), 1);
  assert.equal(Sh.nextFocusIndex(0, 3, true), 2);
});

test("when focus is outside the sheet, Tab goes to the first and Shift+Tab to the last", () => {
  assert.equal(Sh.nextFocusIndex(-1, 4, false), 0);
  assert.equal(Sh.nextFocusIndex(-1, 4, true), 3);
});

test("a sheet with nothing to focus gives -1", () => {
  assert.equal(Sh.nextFocusIndex(0, 0, false), -1);
});
