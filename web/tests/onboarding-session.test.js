// Tests of js/onboarding-session.js: what the 2D onboarding and the 3D New members corner keep track of.
const test = require("node:test");
const assert = require("node:assert/strict");
const Session = require("../js/onboarding-session.js");

function film(id) {
  return { movie_id: id, title: `Film ${id}`, genres: ["Drama"] };
}

function fakeStore(options) {
  const calls = { onboarding: [], genres: [] };
  const all = Array.from({ length: 30 }, (_, i) => film(i + 1));
  return {
    calls,
    async ratings() {
      return (options && options.ratings) || [];
    },
    async onboardingMovies({ n, exclude }) {
      calls.onboarding.push(exclude.slice());
      return all.filter((f) => !exclude.includes(f.movie_id)).slice(0, n);
    },
    async setGenres(list) {
      calls.genres.push(list);
      return list;
    },
  };
}

const MEMBER = { id: 7, username: "carla", n_ratings: 3, onboarding_target: 10, favourite_genres: [] };

test("the stamps start from the ratings the member already has", async () => {
  const s = Session.create({ Store: fakeStore({ ratings: [{ movie_id: 1, rating: 4 }] }) });
  await s.start(MEMBER);
  assert.equal(s.state.target, 10);
  assert.equal(s.stampsNow(), 3);
  assert.equal(s.isComplete(), false);
  assert.equal(s.state.seed, 7);
});

test("the target comes from the API and the stamps never go over it", async () => {
  const s = Session.create({ Store: fakeStore() });
  await s.start({ ...MEMBER, n_ratings: 40, onboarding_target: 8 });
  assert.equal(s.state.target, 8);
  assert.equal(s.stampsNow(), 8);
  assert.equal(s.isComplete(), true);
});

test("a film is never taken twice, skipped or already rated", async () => {
  const store = fakeStore({ ratings: [{ movie_id: 2, rating: 5 }] });
  const s = Session.create({ Store: store });
  await s.start(MEMBER);
  const first = [];
  for (let i = 0; i < 5; i += 1) first.push((await s.takeFilm()).movie_id);
  assert.ok(!first.includes(2), "a rated film is not offered");
  assert.equal(new Set(first).size, 5);
  s.skip(first[0]);
  const more = [];
  for (let i = 0; i < 20; i += 1) more.push((await s.takeFilm()).movie_id);
  assert.equal(new Set([...first, ...more]).size, 25, "no repeats at all");
  assert.ok(store.calls.onboarding.every((exclude) => exclude.includes(2)), "the store is told what to leave out");
});

test("a new rating adds a stamp, changing an old one does not, and the card completes at the target", async () => {
  const s = Session.create({ Store: fakeStore({ ratings: [{ movie_id: 1, rating: 4 }, { movie_id: 2, rating: 3 }, { movie_id: 3, rating: 5 }] }) });
  await s.start(MEMBER);
  assert.deepEqual(s.rate(1, 2), { before: 3, now: 3, added: false, complete: false });
  let result = null;
  for (let id = 10; id < 17; id += 1) result = s.rate(id, 4);
  assert.deepEqual(result, { before: 9, now: 10, added: true, complete: true });
  assert.equal(s.rate(17, 4).now, 10, "never more than the target");
});

test("removing a rating lifts its stamp", async () => {
  const s = Session.create({ Store: fakeStore() });
  await s.start({ ...MEMBER, n_ratings: 0 });
  s.rate(20, 4);
  assert.equal(s.stampsNow(), 1);
  const result = s.rate(20, null);
  assert.equal(result.now, 0);
  assert.equal(s.state.mine.has(20), false);
});

test("choosing the genres goes through the store", async () => {
  const store = fakeStore();
  const s = Session.create({ Store: store });
  await s.start(MEMBER);
  assert.deepEqual(await s.setGenres(["Drama", "Comedy"]), ["Drama", "Comedy"]);
  assert.deepEqual(store.calls.genres, [["Drama", "Comedy"]]);
  assert.deepEqual(s.state.member.favourite_genres, ["Drama", "Comedy"]);
});

test("a search shows my rating on the films I have rated", async () => {
  const urls = [];
  const fetchFake = async (url) => {
    urls.push(url);
    return { ok: true, json: async () => ({ movies: [film(5), film(6)] }) };
  };
  const s = Session.create({ Store: fakeStore(), fetch: fetchFake, apiBase: "http://x" });
  await s.start(MEMBER);
  s.rate(5, 3.5);
  const found = await s.search("film", undefined);
  assert.equal(found[0].my_rating, 3.5);
  assert.equal(found[1].my_rating, null);
  assert.ok(urls[0].startsWith("http://x/movies?search=film"));
});

test("the genres list is read once and a failed answer is an error", async () => {
  let calls = 0;
  const ok = async () => {
    calls += 1;
    return { ok: true, json: async () => ({ genres: ["Drama", "Comedy", "(no genres listed)"] }) };
  };
  const s = Session.create({ Store: fakeStore(), fetch: ok });
  assert.ok((await s.loadGenres()).length >= 2);
  await s.loadGenres();
  assert.equal(calls, 1);
  const bad = Session.create({ Store: fakeStore(), fetch: async () => ({ ok: false, status: 500 }) });
  await assert.rejects(() => bad.loadGenres());
});
