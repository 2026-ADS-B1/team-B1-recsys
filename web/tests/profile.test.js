// Tests for My profile page logic. Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../js/profile.js");

function memoryStorage(initial) {
  const data = new Map(initial ? Object.entries(initial) : []);
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}

test("getSession reads token and user, or returns null for guests", () => {
  assert.equal(P.getSession(memoryStorage()), null);
  const session = { token: "tok-123", user: { id: 1, username: "alice" } };
  const store = memoryStorage({ [P.SESSION_KEY]: JSON.stringify(session) });
  assert.deepEqual(P.getSession(store), session);
  assert.deepEqual(P.authHeaders(session), { Authorization: "Bearer tok-123" });
  assert.deepEqual(P.authHeaders(null), {});
});

test("isValidRating accepts half-star values from 0.5 to 5.0 only", () => {
  for (const r of [0.5, 1, 2.5, 4, 5]) {
    assert.equal(P.isValidRating(r), true);
  }
  for (const r of [0, -1, 0.25, 3.3, 5.5, "abc"]) {
    assert.equal(P.isValidRating(r), false);
  }
  assert.equal(P.formatRating(4.5), "★ 4.5 / 5");
});

test("toggleGenre adds and removes genres without mutating input", () => {
  const initial = ["Comedy"];
  const added = P.toggleGenre(initial, "Drama");
  assert.deepEqual(added, ["Comedy", "Drama"]);
  assert.deepEqual(initial, ["Comedy"]);

  const removed = P.toggleGenre(added, "Comedy");
  assert.deepEqual(removed, ["Drama"]);
});

test("toProfileRatings normalizes API ratings payload", () => {
  const items = P.toProfileRatings({
    ratings: [
      {
        movie_id: 1,
        rating: 4.5,
        title: "Toy Story (1995)",
        year: 1995,
        genres: ["Animation", "Comedy"],
        poster_url: "https://image.tmdb.org/t/p/w342/a.jpg",
      },
      {
        movie_id: 2,
        rating: 3,
        title: "Unknown Year Movie",
        year: null,
        genres: [],
        poster_url: null,
      },
    ],
  });

  assert.equal(items.length, 2);
  assert.deepEqual(items[0], {
    movieId: 1,
    rating: 4.5,
    title: "Toy Story",
    year: 1995,
    genres: ["Animation", "Comedy"],
    posterUrl: "https://image.tmdb.org/t/p/w342/a.jpg",
  });
  assert.equal(items[1].year, null);
  assert.equal(items[1].posterUrl, null);
});

test("ratingsSummaryText and profileErrorMessage format clear user messages", () => {
  assert.equal(P.ratingsSummaryText(0), "You haven't rated any movies yet.");
  assert.equal(P.ratingsSummaryText(1), "1 movie rated");
  assert.equal(P.ratingsSummaryText(12), "12 movies rated");
  assert.match(P.profileErrorMessage(401, ""), /create an account or sign in/i);
  assert.equal(P.profileErrorMessage(422, "Bad genre"), "Bad genre");
});
