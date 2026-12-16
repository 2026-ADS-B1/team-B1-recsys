// Tests of the member helpers (js/member.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../js/member.js");

const MOVIES = {
  1: { genres: ["Drama", "Comedy"] },
  2: { genres: ["Drama", "Romance"] },
  3: { genres: ["Comedy", "IMAX"] },
  4: { genres: ["Horror"] },
  5: { genres: ["(no genres listed)"] },
  6: { genres: ["Drama"] },
};

test("taste is the two most frequent genres among the ratings of 4 or more", () => {
  const ratings = [
    { movie_id: 1, rating: 4.5 },
    { movie_id: 2, rating: 4 },
    { movie_id: 3, rating: 5 },
    { movie_id: 4, rating: 2 },
    { movie_id: 6, rating: 4 },
  ];
  assert.equal(M.tasteOf(ratings, MOVIES), "Drama · Comedy");
});

test("taste ties are in alphabetical order and IMAX or no genre is ignored", () => {
  const ratings = [
    { movie_id: 3, rating: 4 },
    { movie_id: 4, rating: 4 },
    { movie_id: 5, rating: 5 },
  ];
  assert.equal(M.tasteOf(ratings, MOVIES), "Comedy · Horror");
});

test("taste with one genre shows only that genre", () => {
  assert.equal(M.tasteOf([{ movie_id: 4, rating: 4 }], MOVIES), "Horror");
});

test("taste is still deciding with no rating of 4 or more, or no known genre", () => {
  assert.equal(M.tasteOf([], MOVIES), "still deciding");
  assert.equal(M.tasteOf([{ movie_id: 1, rating: 3.5 }], MOVIES), "still deciding");
  assert.equal(M.tasteOf([{ movie_id: 99, rating: 5 }], MOVIES), "still deciding");
  assert.equal(M.tasteOf([{ movie_id: 1, rating: 5 }], null), "still deciding");
  assert.equal(M.tasteOf(null), "still deciding");
});

test("taste uses the genres in the rating first, and accepts a Map or a function", () => {
  assert.equal(M.tasteOf([{ movie_id: 99, rating: 5, genres: ["Western"] }], MOVIES), "Western");
  const map = new Map([[4, { genres: ["Horror"] }]]);
  assert.equal(M.tasteOf([{ movie_id: 4, rating: 4 }], map), "Horror");
  assert.equal(M.tasteOf([{ movie_id: 4, rating: 4 }], (id) => MOVIES[id]), "Horror");
});

test("since is written as a short month and the year", () => {
  assert.equal(M.formatSince("2026-12"), "Dec 2026");
  assert.equal(M.formatSince("2027-01"), "Jan 2027");
  assert.equal(M.formatSince("2026-13"), "");
  assert.equal(M.formatSince(null), "");
  assert.equal(M.formatSince("soon"), "");
});

test("the since of a new member is the year and month of the date", () => {
  assert.equal(M.sinceOf(new Date(2026, 11, 16)), "2026-12");
  assert.equal(M.sinceOf(new Date(2027, 0, 2)), "2027-01");
});

test("the name on the card is the display name, or the username when there is none", () => {
  assert.equal(M.displayNameOf({ display_name: "Carla", username: "carla_x" }), "Carla");
  assert.equal(M.displayNameOf({ display_name: "  ", username: "carla_x" }), "carla_x");
  assert.equal(M.displayNameOf({ username: "carla_x" }), "carla_x");
  assert.equal(M.displayNameOf(null), "");
});

test("there are 13 avatars and an unknown one gives popcorn", () => {
  assert.equal(M.AVATARS.length, 13);
  assert.equal(M.cleanAvatar("fox"), "fox");
  assert.equal(M.cleanAvatar("Fox "), "fox");
  assert.equal(M.cleanAvatar("dragon"), "popcorn");
  assert.equal(M.cleanAvatar(null), "popcorn");
});

test("a known room id is kept even when not ready, an unknown one gives walnut", () => {
  assert.equal(M.cleanRoom("coquette"), "coquette");
  assert.equal(M.cleanRoom("Cherry"), "cherry");
  assert.equal(M.cleanRoom("disco"), "walnut");
  assert.equal(M.cleanRoom(undefined), "walnut");
});

test("a card change keeps only the fields that are sent", () => {
  assert.deepEqual(M.validateCard({ avatar: "owl" }), { avatar: "owl" });
  assert.deepEqual(M.validateCard({ display_name: "" }), { display_name: null });
  assert.deepEqual(M.validateCard({ card_style: "nope" }), { card_style: "walnut" });
  assert.throws(() => M.validateCard({ display_name: "x".repeat(21) }), (e) => e.status === 422 && e.field === "display_name");
});

test("a 20-character display name and username are fine, 21 are not", () => {
  const ok = M.validateSignUp({ username: "u".repeat(20), password: "12345678", display_name: "d".repeat(20) });
  assert.equal(ok.username.length, 20);
  assert.equal(ok.display_name.length, 20);
  assert.throws(() => M.validateSignUp({ username: "u".repeat(21), password: "12345678" }), (e) => e.field === "username");
});

test("a rating can also come as text from a form", () => {
  assert.equal(M.validateRating("3.5"), 3.5);
  assert.throws(() => M.validateRating(""), (e) => e.field === "rating");
});
