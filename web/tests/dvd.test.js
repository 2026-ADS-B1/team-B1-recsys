// Tests of the DVD overlay helpers in js/logic.js. Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../js/logic.js");

// ---------- formatRuntime ----------

test("the runtime is written in hours and minutes", () => {
  assert.equal(L.formatRuntime(112), "1 h 52 min");
  assert.equal(L.formatRuntime(175), "2 h 55 min");
  assert.equal(L.formatRuntime(45), "45 min");
  assert.equal(L.formatRuntime(120), "2 h");
});

test("an unknown runtime gives nothing", () => {
  [null, undefined, 0, -5, NaN, "112", Infinity].forEach((value) => assert.equal(L.formatRuntime(value), null, String(value)));
});

// ---------- trailerUrl ----------

test("the disc opens a YouTube search for the trailer with title and year", () => {
  assert.equal(
    L.trailerUrl("The Godfather", 1972),
    "https://www.youtube.com/results?search_query=The%20Godfather%201972%20trailer"
  );
});

test("the trailer search encodes odd characters and works without a year", () => {
  assert.equal(
    L.trailerUrl("Amélie & Co: Part #2 (2001)"),
    `https://www.youtube.com/results?search_query=${encodeURIComponent("Amélie & Co: Part #2 trailer")}`
  );
  assert.match(L.trailerUrl("", null), /search_query=movie%20trailer$/);
});

// ---------- firstSentence ----------

test("the back cover gets the first sentence of the synopsis", () => {
  assert.equal(L.firstSentence("A family saga. The son takes over."), "A family saga.");
  assert.equal(L.firstSentence("Is it love? Maybe not."), "Is it love?");
  assert.equal(L.firstSentence("No full stop at all"), "No full stop at all");
});

test("a decimal point does not end the sentence, and spaces are tidied", () => {
  assert.equal(L.firstSentence("  It costs 2.5 million   dollars. Then more. "), "It costs 2.5 million dollars.");
});

test("a very long first sentence is cut at a word with an ellipsis", () => {
  const long = `${"word ".repeat(60)}end.`;
  const out = L.firstSentence(long);
  assert.ok(out.length <= 181, String(out.length));
  assert.ok(out.endsWith("word…"));
});

test("no synopsis gives an empty back-cover line", () => {
  assert.equal(L.firstSentence(null), "");
  assert.equal(L.firstSentence("   "), "");
});

// ---------- neighbourIndex ----------

test("Previous and Next go through the list and wrap around at both ends", () => {
  const list = ["a", "b", "c"];
  assert.equal(L.neighbourIndex(list, 0, 1), 1);
  assert.equal(L.neighbourIndex(list, 2, 1), 0);
  assert.equal(L.neighbourIndex(list, 0, -1), 2);
  assert.equal(L.neighbourIndex(list, 1, -1), 0);
});

test("with one film Previous and Next stay on it; an empty list gives -1", () => {
  assert.equal(L.neighbourIndex(["a"], 0, 1), 0);
  assert.equal(L.neighbourIndex([], 0, 1), -1);
  assert.equal(L.neighbourIndex(null, 0, 1), -1);
  assert.equal(L.neighbourIndex(["a", "b"], 7, 1), 1); // an index out of the list starts at 0
});

// ---------- pickDetails ----------

test("the details fallback picks the film with the same id from the search", () => {
  const result = { movies: [{ movie_id: 1, title: "Heat (1995)" }, { movie_id: 858, title: "Godfather, The (1972)" }] };
  assert.equal(L.pickDetails(result, 858).title, "Godfather, The (1972)");
  assert.equal(L.pickDetails(result, "858").movie_id, 858);
});

test("the details fallback gives null when the film is not in the search", () => {
  assert.equal(L.pickDetails({ movies: [{ movie_id: 1 }] }, 2), null);
  assert.equal(L.pickDetails(null, 2), null);
  assert.equal(L.pickDetails({ movies: null }, 2), null);
});

// ---------- mergeDetails, factsOf, toBoxMovie ----------

test("the details fill the gaps of the shelf data and never empty a known value", () => {
  const shelf = { movie_id: 858, title: "Godfather, The", year: 1972, genres: ["Crime", "Drama"], poster_url: null, because: { title: "Heat" } };
  const details = {
    movie_id: 858,
    title: "Godfather, The (1972)",
    year: 1972,
    genres: [],
    poster_url: "https://image.tmdb.org/x.jpg",
    director: "Francis Ford Coppola",
    overview: "The aging patriarch…",
    runtime_min: 175,
    mean_rating: 4.3,
    n_ratings: 100000,
    because: null,
  };
  const merged = L.mergeDetails(shelf, details);
  assert.equal(merged.title, "Godfather, The");
  assert.deepEqual(merged.genres, ["Crime", "Drama"]);
  assert.equal(merged.poster_url, "https://image.tmdb.org/x.jpg");
  assert.equal(merged.director, "Francis Ford Coppola");
  assert.equal(merged.runtime_min, 175);
  assert.deepEqual(merged.because, { title: "Heat" });
});

test("without details the overlay keeps what the list had, title and year tidied", () => {
  const merged = L.mergeDetails({ movie_id: 1, title: "Toy Story (1995)", poster_url: "javascript:alert(1)" }, null);
  assert.equal(merged.title, "Toy Story");
  assert.equal(merged.year, 1995);
  assert.equal(merged.poster_url, null);
});

test("the facts line shows year, runtime and director, and skips what is missing", () => {
  assert.deepEqual(L.factsOf({ year: 1972, runtime_min: 175, director: "Francis Ford Coppola" }), [
    "1972",
    "2 h 55 min",
    "Francis Ford Coppola",
  ]);
  assert.deepEqual(L.factsOf({ year: null, runtime_min: null, director: "  " }), []);
  assert.deepEqual(L.factsOf({ year: 1995, director: null }), ["1995"]);
  assert.deepEqual(L.factsOf(null), []);
});

test("a similar film becomes a box movie with a clean title and a safe poster", () => {
  assert.deepEqual(
    L.toBoxMovie({ movie_id: 1221, title: "Godfather: Part II, The (1974)", genres: ["Crime"], poster_url: "ftp://x", mean_rating: 4.2, score: 0.9 }),
    {
      movie_id: 1221,
      title: "Godfather: Part II, The",
      year: 1974,
      genres: ["Crime"],
      poster_url: null,
      mean_rating: 4.2,
      n_ratings: null,
      because: null,
    }
  );
});
