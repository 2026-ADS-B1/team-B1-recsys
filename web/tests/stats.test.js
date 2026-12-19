// Tests of Your films without HTML (js/stats.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../js/stats.js");

const rating = (movie_id, value, extra) => ({ movie_id, rating: value, ...extra });
const movies = (list) => new Map(list.map((m) => [m.movie_id, m]));

test("the first stat counts the films and averages the ratings", () => {
  const ratings = [rating(1, 5), rating(2, 4), rating(3, 4.5)];
  assert.equal(S.filmsRated(ratings), 3);
  assert.equal(S.average(ratings), 4.5);
  assert.equal(S.filmsSummary(ratings), "3 films · average 4.5★");
  assert.equal(S.filmsSummary([rating(1, 3)]), "1 film · average 3.0★");
  assert.equal(S.average([]), null);
  assert.equal(S.filmsSummary([]), "0 films");
});

test("the spread counts every value from 0.5 to 5", () => {
  const bars = S.spread([rating(1, 4.5), rating(2, 4.5), rating(3, 0.5)]);
  assert.deepEqual(bars.map((b) => b.value), [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]);
  assert.deepEqual(bars.map((b) => b.count), [1, 0, 0, 0, 0, 0, 0, 0, 2, 0]);
});

test("kindness compares with the mean of the shop and says kinder, tougher or agree", () => {
  const shop = movies([{ movie_id: 1, mean_rating: 4.1 }, { movie_id: 2, mean_rating: 3.5 }]);
  assert.equal(S.kindness([rating(1, 4.5), rating(2, 3.9)], shop).text, "You are 0.4★ kinder than the shop");
  assert.equal(S.kindness([rating(1, 3.5), rating(2, 2.9)], shop).text, "You are 0.6★ tougher than the shop");
  const close = movies([{ movie_id: 1, mean_rating: 4.05 }]);
  assert.equal(S.kindness([rating(1, 4)], close).text, "You agree with the shop");
});

test("a difference of exactly 0.1 is not agreeing", () => {
  const shop = movies([{ movie_id: 1, mean_rating: 4.4 }]);
  assert.equal(S.kindness([rating(1, 4.5)], shop).text, "You are 0.1★ kinder than the shop");
});

test("films without a known mean are left out of kindness", () => {
  const shop = movies([{ movie_id: 1, mean_rating: 4 }, { movie_id: 2, mean_rating: null }]);
  assert.equal(S.kindness([rating(1, 5), rating(2, 0.5), rating(3, 0.5)], shop).diff, 1);
  assert.deepEqual(S.kindness([rating(2, 5)], shop), { diff: null, text: "Not enough films to compare yet" });
});

test("hours of cinema add the runtimes and skip films without one", () => {
  const shop = movies([{ movie_id: 1, runtime_min: 100 }, { movie_id: 2, runtime_min: 95 }, { movie_id: 3 }]);
  assert.equal(S.hoursOfCinema([rating(1, 4), rating(2, 4), rating(3, 4), rating(4, 4)], shop), 3.3);
  assert.equal(S.hoursOfCinema([], shop), 0);
});

test("a film takes its details from the shop and keeps the member's rating", () => {
  const shop = movies([{ movie_id: 1, title: "Coco (2017)", runtime_min: 105, mean_rating: 4.1, my_rating: 1 }]);
  const [film] = S.toFilms([rating(1, 4.5, { title: "Coco (2017)", genres: ["Animation"] })], shop);
  assert.equal(film.title, "Coco");
  assert.equal(film.year, 2017);
  assert.equal(film.my_rating, 4.5);
  assert.equal(film.runtime_min, 105);
  assert.deepEqual(film.genres, ["Animation"]);
});

test("a film without details still shows with what the ratings say", () => {
  const [film] = S.toFilms([rating(7, 3, { title: "Heat (1995)" })], new Map());
  assert.equal(film.title, "Heat");
  assert.equal(film.year, 1995);
  assert.equal(film.poster_url, null);
});

const films = [
  { movie_id: 1, title: "Up", my_rating: 3.5, genres: ["Animation", "IMAX"] },
  { movie_id: 2, title: "alien", my_rating: 4, genres: ["Horror", "Sci-Fi"] },
  { movie_id: 3, title: "Brave", my_rating: 5, genres: ["Animation"] },
];
const ids = (list) => list.map((f) => f.movie_id);

test("Favourites shows only 4 stars or more", () => {
  assert.deepEqual(ids(S.filterFilms(films, { filter: "favourites" })), [2, 3]);
});

test("the Genre filter keeps the films of one genre, All keeps everything", () => {
  assert.deepEqual(ids(S.filterFilms(films, { filter: "genre", genre: "Animation" })), [1, 3]);
  assert.deepEqual(ids(S.filterFilms(films, { filter: "genre", genre: "" })), [1, 2, 3]);
  assert.deepEqual(ids(S.filterFilms(films, { filter: "all", genre: "Horror" })), [1, 2, 3]);
});

test("films sort by your rating or by title without changing the list", () => {
  assert.deepEqual(ids(S.sortFilms(films, "rating")), [3, 2, 1]);
  assert.deepEqual(ids(S.sortFilms(films, "title")), [2, 3, 1]);
  assert.deepEqual(ids(films), [1, 2, 3]);
});

test("Recent keeps the order of the API, and puts the newest rated_at first", () => {
  assert.deepEqual(ids(S.sortFilms(films, "recent")), [1, 2, 3]);
  const dated = [films[0], { ...films[1], rated_at: "2026-12-10" }, { ...films[2], rated_at: "2026-12-15" }];
  assert.deepEqual(ids(S.sortFilms(dated, "recent")), [3, 2, 1]);
});

test("the genre list has each genre once, without IMAX", () => {
  assert.deepEqual(S.genresOf(films), ["Animation", "Horror", "Sci-Fi"]);
});

test("details are asked at most 6 at a time, in order, and a failure gives null", async () => {
  let running = 0;
  let most = 0;
  const results = await S.mapLimit(Array.from({ length: 20 }, (_, i) => i), 6, async (i) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setTimeout(resolve, 2));
    running -= 1;
    if (i === 3) throw new Error("no details");
    return i * 2;
  });
  assert.equal(most, 6);
  assert.equal(results[3], null);
  assert.equal(results[19], 38);
  assert.deepEqual(await S.mapLimit([], 6, async () => 1), []);
});
