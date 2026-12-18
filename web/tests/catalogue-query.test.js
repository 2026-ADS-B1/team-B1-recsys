// Tests of the catalogue query (js/catalogue-query.js), with a fake API. Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../js/logic.js");
const Q = require("../js/catalogue-query.js");

const movie = (id) => ({ movie_id: id, title: `Film ${id} (1999)`, year: 1999, genres: ["Drama"], n_ratings: 80, mean_rating: 4.3, poster_url: null });
const answer = (ids, extra) => Object.assign({ total: 45, page: 1, page_size: 20, movies: ids.map(movie) }, extra);

function setup(handler, options) {
  const urls = [];
  const events = [];
  const query = Q.create({
    logic: L,
    delay: 5,
    fetchJson: async (path) => {
      urls.push(path);
      return handler(path, urls.length);
    },
    onLoading: (on) => events.push(["loading", on]),
    onResult: (r) => events.push(["result", r]),
    onEmpty: (e) => events.push(["empty", e]),
    onError: (e) => events.push(["error", e && e.message]),
    onChange: (s) => events.push(["change", JSON.stringify(s)]),
    ...(options || {}),
  });
  return { query, urls, events };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = (events) => events.filter((e) => e[0] === "result").map((e) => e[1]);

test("a new query asks for page 1 with the address of the 2D catalogue", async () => {
  const { query, urls, events } = setup(() => answer([1, 2, 3]));
  await query.load();
  assert.equal(urls[0], L.catalogueUrl({ page: 1 }));
  const [result] = results(events);
  assert.equal(result.rows.length, 3);
  assert.equal(result.movies[0].title, "Film 1");
  assert.equal(result.movies[0].year, 1999);
  assert.equal(result.info.totalPages, 3);
  assert.equal(result.info.hasNext, true);
  assert.equal(result.info.hasPrevious, false);
  assert.equal(result.summary, L.catalogueSummary(result.data, 3));
});

test("choosing a genre, a decade or an order goes back to page 1 and asks again", async () => {
  const { query, urls } = setup(() => answer([1]));
  await query.goToPage(3);
  assert.match(urls[0], /page=3/);
  await query.toggleGenre("Sci-Fi");
  assert.match(urls[1], /genre=Sci-Fi/);
  assert.match(urls[1], /page=1/);
  await query.setDecade("1990");
  assert.match(urls[2], /decade=1990/);
  assert.match(urls[2], /genre=Sci-Fi/);
  await query.setOrder("newest");
  assert.match(urls[3], /order=newest/);
  await query.toggleGenre("Sci-Fi"); // the same genre again takes it off
  assert.doesNotMatch(urls[4], /genre=/);
  await query.toggleGenre("Drama");
  await query.clearGenres();
  assert.doesNotMatch(urls[urls.length - 1], /genre=/);
  assert.equal(query.state.genres.length, 0);
});

test("the sign follows the genres like the 2D aisle sign", async () => {
  const { query } = setup(() => answer([1]));
  assert.equal(query.title(), "The whole shop");
  await query.toggleGenre("Sci-Fi");
  assert.equal(query.title(), "Aisle · Sci-Fi");
  await query.toggleGenre("Drama");
  await query.toggleGenre("Comedy");
  assert.equal(query.title(), L.aisleTitle(["Sci-Fi", "Drama", "Comedy"]));
  assert.match(query.title(), /\+2$/);
});

test("searching waits for the last key and ignores a text that did not change", async () => {
  const { query, urls } = setup(() => answer([1]));
  query.setSearch("t");
  query.setSearch("to");
  query.setSearch("toy ");
  await wait(40);
  assert.equal(urls.length, 1);
  assert.match(urls[0], /search=toy&/);
  query.setSearch("  toy"); // the same after cleaning
  await wait(40);
  assert.equal(urls.length, 1);
  query.setDirector("nolan");
  await wait(40);
  assert.equal(urls.length, 2);
  assert.match(urls[1], /director=nolan/);
  assert.match(urls[1], /search=toy/);
});

test("only the answer of the last request is used", async () => {
  const slow = { resolve: null };
  const { query, events } = setup((path, n) => (n === 1 ? new Promise((r) => (slow.resolve = () => r(answer([1]))) ) : answer([2, 3])));
  const first = query.load();
  const second = query.goToPage(2);
  await second;
  slow.resolve();
  await first;
  const got = results(events);
  assert.equal(got.length, 1);
  assert.equal(got[0].rows.length, 2);
});

test("an empty page says why, and a closed shop is an error", async () => {
  const empty = setup(() => ({ total: 0, page: 1, page_size: 20, movies: [] }));
  await empty.query.toggleGenre("Western");
  const hint = empty.events.find((e) => e[0] === "empty")[1].hint;
  assert.equal(hint, L.noMoviesMessage({ genres: ["Western"] }));
  const closed = setup(() => {
    throw new Error("the shop is closed");
  });
  await closed.query.load();
  assert.deepEqual(closed.events.find((e) => e[0] === "error"), ["error", "the shop is closed"]);
  assert.deepEqual(closed.events.filter((e) => e[0] === "loading").map((e) => e[1]), [true, false]);
});

test("after dispose nothing is called and timers are stopped", async () => {
  const { query, urls, events } = setup(() => answer([1]));
  query.setSearch("late");
  const pending = query.load();
  query.dispose();
  await pending;
  await wait(30);
  assert.equal(urls.length, 1); // only the load that was already out
  assert.equal(results(events).length, 0);
});
