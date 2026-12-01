// Tests of the page logic of the web app. Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../js/logic.js");

test("year and clean title come from the title", () => {
  assert.equal(L.parseYear("Toy Story (1995)"), 1995);
  assert.equal(L.cleanTitle("Toy Story (1995)"), "Toy Story");
  assert.equal(L.parseYear("Movie without year"), null);
  assert.equal(L.cleanTitle("Movie without year"), "Movie without year");
});

test("known user sends user_id; guest does not", () => {
  assert.deepEqual(L.buildPayload({ isGuest: false, userId: "7", filterType: "none" }), { user_id: 7 });
  assert.deepEqual(L.buildPayload({ isGuest: true, userId: "7", filterType: "none" }), {});
});

test("only one of genre or mood is sent", () => {
  assert.deepEqual(
    L.buildPayload({ isGuest: true, filterType: "genre", genre: "Comedy", mood: "relaxed" }),
    { genre: "Comedy" }
  );
  assert.deepEqual(
    L.buildPayload({ isGuest: true, filterType: "mood", genre: "Comedy", mood: "relaxed" }),
    { mood: "relaxed" }
  );
  assert.deepEqual(L.buildPayload({ isGuest: true, filterType: "none", genre: "Comedy", mood: "relaxed" }), {});
});

test("user ID must be a whole number of 1 or more", () => {
  assert.equal(L.isValidUserId("1"), true);
  assert.equal(L.isValidUserId("0"), false);
  assert.equal(L.isValidUserId("2.5"), false);
  assert.equal(L.isValidUserId(""), false);
  assert.equal(L.isValidUserId("abc"), false);
});

test("cards keep the order received and show title, year, genres and score", () => {
  const cards = L.toCards({
    recommendations: [
      { rank: 1, movie_id: 10, title: "First (1995)", genres: ["Comedy"], score: 4.912 },
      { rank: 2, movie_id: 20, title: "Second (2001)", genres: ["Drama", "War"], score: 4.5 },
    ],
  });
  assert.deepEqual(
    cards.map((c) => c.rank),
    [1, 2]
  );
  assert.deepEqual(cards[0], {
    rank: 1,
    movieId: 10,
    title: "First",
    year: 1995,
    genres: ["Comedy"],
    score: "4.91",
    badge: { kind: "popular", label: "⭐ Popular" },
  });
  assert.deepEqual(cards[1].genres, ["Drama", "War"]);
  assert.deepEqual(L.toCards({}), []);
});

test("unknown user (404) offers to continue as guest", () => {
  const error = L.errorForStatus(404, "User 99999 is not in the system.", "99999");
  assert.equal(error.kind, "unknown_user");
  assert.match(error.message, /99999/);
  assert.match(error.message, /continue as a guest/);
});

test("wrong genre or mood (422) shows the API detail", () => {
  const error = L.errorForStatus(422, "Mood 'sleepy' doesn't exist.", "1");
  assert.equal(error.kind, "bad_choice");
  assert.match(error.message, /sleepy/);
});

test("service not available and service too slow have friendly messages", () => {
  assert.equal(L.errorForNetwork(false).kind, "unavailable");
  assert.match(L.errorForNetwork(false).message, /not available/);
  assert.equal(L.errorForNetwork(true).kind, "timeout");
  assert.match(L.errorForNetwork(true).message, /taking too long/);
});

test("summary says who asked and with which filter", () => {
  assert.equal(L.summaryText({ isGuest: true, filterType: "none" }), "Guest · No filter");
  assert.equal(L.summaryText({ isGuest: false, userId: "3", filterType: "genre", genre: "Drama" }), "User 3 · Genre: Drama");
  assert.equal(L.summaryText({ isGuest: true, filterType: "mood", mood: "relaxed" }), "Guest · Mood: Relaxed");
});

test("known user with the personalized model gets the Personal badge", () => {
  const cards = L.toCards({
    recommendations: [{ rank: 1, movie_id: 1, title: "A (2000)", genres: [], score: 4, source: "personal" }],
  });
  assert.deepEqual(cards[0].badge, { kind: "personal", label: "🎯 Personal" });
});

test("guest (popularity fallback) gets the Popular badge, also when source is missing", () => {
  assert.deepEqual(L.badgeFor("popular"), { kind: "popular", label: "⭐ Popular" });
  assert.deepEqual(L.badgeFor(undefined), { kind: "popular", label: "⭐ Popular" });
});

test("the model in use is shown with its name and version", () => {
  assert.equal(L.modelText({ model_name: "recommender", model_version: "3" }), "Model in use: recommender (version 3)");
  assert.equal(L.modelText({ model_name: "popularity-baseline", model_version: "local" }), "Model in use: popularity-baseline (version local)");
  assert.equal(L.modelText({}), "");
});

// ---------- catalogue page (US6.4) ----------

const MOVIES_ANSWER = {
  total: 87585,
  page: 1,
  page_size: 20,
  movies: [
    { movie_id: 318, title: "Shawshank Redemption, The (1994)", year: 1994, genres: ["Crime", "Drama"], n_ratings: 102929, mean_rating: 4.4 },
    { movie_id: 999999, title: "Movie without year", year: null, genres: [], n_ratings: 0, mean_rating: null },
  ],
};

test("catalogue asks GET /movies for one page", () => {
  assert.equal(L.catalogueUrl(), "/movies?page=1&page_size=20");
  assert.equal(L.catalogueUrl({ page: 3 }), "/movies?page=3&page_size=20");
});

test("catalogue rows keep the API order and show title, year and genres", () => {
  assert.deepEqual(L.toMovieRows(MOVIES_ANSWER), [
    { movieId: 318, title: "Shawshank Redemption, The", year: 1994, genres: ["Crime", "Drama"] },
    { movieId: 999999, title: "Movie without year", year: null, genres: [] },
  ]);
  assert.deepEqual(L.toMovieRows({}), []);
});

test("catalogue summary says how many movies are shown of the total", () => {
  assert.equal(L.catalogueSummary(MOVIES_ANSWER, 2), "Showing 2 of 87,585 movies");
});

test("catalogue not available or too slow has a friendly message", () => {
  assert.match(L.catalogueError(false), /not available/);
  assert.match(L.catalogueError(true), /too long/);
});
