// Tests of the favourite-genres picker. Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../js/genres-picker.js");

test("a genre is picked and unpicked without changing the list given", () => {
  const selected = ["Comedy"];
  assert.deepEqual(G.toggleGenre(selected, "Drama"), ["Comedy", "Drama"]);
  assert.deepEqual(G.toggleGenre(["Comedy", "Drama"], "Comedy"), ["Drama"]);
  assert.deepEqual(selected, ["Comedy"]);
});

test("no sixth genre can be picked", () => {
  const five = ["Action", "Comedy", "Crime", "Drama", "War"];
  assert.deepEqual(G.toggleGenre(five, "Western"), five);
  assert.deepEqual(G.toggleGenre(five, "War"), ["Action", "Comedy", "Crime", "Drama"]);
});

test("the last genre cannot be unpicked", () => {
  assert.deepEqual(G.toggleGenre(["Comedy"], "Comedy"), ["Comedy"]);
  assert.deepEqual(G.toggleGenre(["Comedy"], "Comedy", { min: 0 }), []);
});

test("other limits can be given, and no list means nothing picked", () => {
  assert.deepEqual(G.toggleGenre(["Comedy"], "Drama", { max: 1 }), ["Comedy"]);
  assert.deepEqual(G.toggleGenre(undefined, "Drama"), ["Drama"]);
});

test("the counter says how many of the maximum are picked", () => {
  assert.equal(G.counterText(["Comedy", "Drama", "War"], 5), "3 of 5");
  assert.equal(G.counterText([]), "0 of 5");
});

test("every MovieLens genre has its own icon", () => {
  const genres = (
    "Action Adventure Animation Children Comedy Crime Documentary Drama Fantasy Film-Noir " +
    "Horror IMAX Musical Mystery Romance Sci-Fi Thriller War Western"
  ).split(" ");
  assert.deepEqual(Object.keys(G.ICONS), genres);
  assert.equal(new Set(Object.values(G.ICONS)).size, genres.length);
});
