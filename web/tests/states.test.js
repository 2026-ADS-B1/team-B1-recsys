// Tests of the state copy (js/states.js, 01_DESIGN.md §13). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const St = require("../js/states.js");

const CLOSED = "Be kind, rewind. The shop is closed for a moment.";

test("loading says Rewinding… on the shelf and in the aisle", () => {
  assert.equal(St.messageFor("loading", "shelf").title, "Rewinding…");
  assert.equal(St.messageFor("loading", "aisle").title, "Rewinding…");
});

test("loading on the entry says Opening the store…", () => {
  assert.equal(St.messageFor("loading", "entry").title, "Opening the store…");
});

test("an empty shelf says so and suggests another mood or genre", () => {
  const copy = St.messageFor("empty", "shelf");
  assert.equal(copy.title, "This shelf is empty");
  assert.equal(copy.hint, "Try another mood or genre");
});

test("an empty aisle says This aisle is empty", () => {
  assert.equal(St.messageFor("empty", "aisle").title, "This aisle is empty");
});

test("the error is the closed-shop text with Try again, in every place", () => {
  for (const where of ["shelf", "aisle", "entry"]) {
    const copy = St.messageFor("error", where);
    assert.equal(copy.title, CLOSED);
    assert.equal(copy.action, "Try again");
  }
});

test("no place or an unknown place counts as the shelf", () => {
  assert.deepEqual(St.messageFor("empty"), St.messageFor("empty", "shelf"));
  assert.deepEqual(St.messageFor("loading", "garage"), St.messageFor("loading", "shelf"));
});

test("an unknown kind of state gives nothing", () => {
  assert.equal(St.messageFor("party", "shelf"), null);
});

test("changing the copy you get back does not change the next one", () => {
  St.messageFor("empty", "shelf").title = "Changed";
  assert.equal(St.messageFor("empty", "shelf").title, "This shelf is empty");
});
