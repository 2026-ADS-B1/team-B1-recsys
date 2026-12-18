// Tests of the onboarding rules without HTML (js/onboarding-logic.js). Run with:
//   node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const O = require("../js/onboarding-logic.js");

const films = (...ids) => ids.map((movie_id) => ({ movie_id, title: `Film ${movie_id}` }));

test("stamps follow the number of ratings and stop at 10", () => {
  assert.equal(O.stampsFilled(0), 0);
  assert.equal(O.stampsFilled(7), 7);
  assert.equal(O.stampsFilled(10), 10);
  assert.equal(O.stampsFilled(25), 10);
});

test("a member who already has ratings starts with those stamps, up to the target", () => {
  assert.equal(O.stampsFilled(4, 10), 4);
  assert.equal(O.stampsFilled(12, 10), 10);
  assert.equal(O.stampsFilled(12, 20), 12);
});

test("bad numbers give no stamps", () => {
  assert.equal(O.stampsFilled(-3), 0);
  assert.equal(O.stampsFilled(NaN), 0);
  assert.equal(O.stampsFilled(undefined), 0);
  assert.equal(O.stampsFilled("x"), 0);
});

test("the card is complete at the target and not before", () => {
  assert.equal(O.isComplete(9), false);
  assert.equal(O.isComplete(10), true);
  assert.equal(O.isComplete(14), true);
  assert.equal(O.isComplete(9, 8), true);
  assert.equal(O.isComplete(0), false);
});

test("the text says how many stamps there are", () => {
  assert.equal(O.progressText(7, 10), "7 of 10");
  assert.equal(O.progressText(0), "0 of 10");
  assert.equal(O.progressText(30, 10), "10 of 10");
});

test("the next poster is the first one that is not shown, skipped or rated", () => {
  const queue = films(1, 2, 3, 4, 5);
  assert.equal(O.nextPoster(queue, [1], [2], [3]).movie_id, 4);
  assert.equal(O.nextPoster(queue, [], [], []).movie_id, 1);
});

test("a poster is never offered twice", () => {
  const queue = films(1, 1, 2);
  const shown = new Set();
  const first = O.nextPoster(queue, shown, [], []);
  shown.add(first.movie_id);
  assert.equal(O.nextPoster(queue, shown, [], []).movie_id, 2);
});

test("a skipped film does not come back and a rated one neither", () => {
  const queue = films(7, 8);
  assert.equal(O.nextPoster(queue, [], new Set([7]), new Map([[8, 4]])), null);
});

test("with an empty or missing queue there is no next poster", () => {
  assert.equal(O.nextPoster([], [], [], []), null);
  assert.equal(O.nextPoster(undefined, undefined, undefined, undefined), null);
});

test("the turn of a stamp is the same every time", () => {
  for (let i = 0; i < 10; i += 1) {
    assert.equal(O.stampRotation(i, 42), O.stampRotation(i, 42));
  }
});

test("the turn of a stamp is slight and never straight", () => {
  for (let seed = 0; seed < 20; seed += 1) {
    for (let i = 0; i < 10; i += 1) {
      const turn = O.stampRotation(i, seed);
      assert.ok(Number.isInteger(turn));
      assert.ok(turn >= -8 && turn <= 8 && turn !== 0, `turn ${turn}`);
    }
  }
});

test("different members and boxes do not all turn the same way", () => {
  const turns = new Set();
  for (let i = 0; i < 10; i += 1) turns.add(O.stampRotation(i, "carla"));
  assert.ok(turns.size > 3);
  assert.notDeepEqual(
    Array.from({ length: 10 }, (_, i) => O.stampRotation(i, 1)),
    Array.from({ length: 10 }, (_, i) => O.stampRotation(i, 2))
  );
});

test("a member without genres starts at step 1, with genres at step 2", () => {
  assert.equal(O.stepFor({ favourite_genres: [] }), 1);
  assert.equal(O.stepFor({}), 1);
  assert.equal(O.stepFor(null), 1);
  assert.equal(O.stepFor({ favourite_genres: ["Comedy"] }), 2);
});

test("the search starts at 2 characters, not counting spaces around", () => {
  assert.equal(O.shouldSearch(""), false);
  assert.equal(O.shouldSearch("a"), false);
  assert.equal(O.shouldSearch("  a  "), false);
  assert.equal(O.shouldSearch("he"), true);
  assert.equal(O.shouldSearch(undefined), false);
});

test("the search text loses extra spaces", () => {
  assert.equal(O.cleanQuery("  the   godfather "), "the godfather");
  assert.equal(O.cleanQuery(null), "");
});

test("search results show the films already rated, with their rating", () => {
  const results = films(1, 2, 3);
  const merged = O.mergeRated(results, [{ movie_id: 2, rating: 4.5 }]);
  assert.deepEqual(merged.map((f) => f.my_rating), [null, 4.5, null]);
  assert.equal(results[1].my_rating, undefined, "the results are not changed");
  assert.equal(O.mergeRated(results, new Map([[3, 1]]))[2].my_rating, 1);
  assert.deepEqual(O.mergeRated(undefined, undefined), []);
});

test("re-rating a film from before adds no second stamp", () => {
  const prior = [5, 6];
  assert.equal(O.newStamps(new Map([[5, 3], [9, 4]]), prior), 1);
  assert.equal(O.newStamps(new Map([[5, 3], [6, 2]]), prior), 0);
  assert.equal(O.newStamps(new Map(), prior), 0);
});

// ---------- the swap after a rating (the New members corner of the 3D shop) ----------

test("a saved rating swaps the box, a removed rating does not", () => {
  [0.5, 1, 3.5, 5].forEach((value) => assert.equal(O.shouldSwapAfterRating(value), true, String(value)));
  [null, undefined, 0, -1, NaN, "4", Infinity * 0].forEach((value) => assert.equal(O.shouldSwapAfterRating(value), false, String(value)));
});

test("the box keeps the rated film for about 0.6 s, a bit less with reduced motion, and still swaps", () => {
  assert.equal(O.swapDelay(false), 600);
  assert.equal(O.swapDelay(true), 300);
  assert.ok(O.swapDelay(true) > 0 && O.swapDelay(true) < O.swapDelay(false));
});

test("the film that takes the place is never one on the shelf or one already rated", () => {
  const pool = [{ movie_id: 1 }, { movie_id: 2 }, { movie_id: 3 }, { movie_id: 4 }];
  assert.equal(O.swapCandidate(pool, [1], new Map([[2, 4]])).movie_id, 3);
  assert.equal(O.swapCandidate(pool, new Set([1, 2]), []).movie_id, 3);
  assert.equal(O.swapCandidate(pool, [], [{ movie_id: 1, rating: 5 }].map((r) => r.movie_id)).movie_id, 2);
  assert.equal(O.swapCandidate(pool, [1, 2, 3, 4], []), null, "nothing left: the box stays empty");
  assert.equal(O.swapCandidate([], [], []), null);
  assert.equal(O.swapCandidate(undefined, [], []), null);
});
