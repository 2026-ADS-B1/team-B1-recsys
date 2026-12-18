// Tests of the store (js/store.js) in both modes, with fake storage and a fake
// fetch that answers like Dídac's accounts API. Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const Store = require("../js/store.js");

const SEED = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "demo", "team_seed.json"), "utf8"));
const NOW = () => new Date("2026-12-16T10:00:00Z");

// ---------- fakes ----------

function fakeStorage() {
  const data = new Map();
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}

// A storage that throws on every call (private mode, blocked storage).
const brokenStorage = {
  getItem() {
    throw new Error("blocked");
  },
  setItem() {
    throw new Error("blocked");
  },
  removeItem() {
    throw new Error("blocked");
  },
};

function answer(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === undefined) throw new Error("no body");
      return body;
    },
  };
}

/**
 * A small copy of Dídac's API: demo users from the seed, accounts, tokens,
 * ratings. `calls` keeps every request; `routes` can override an answer.
 * withNewEndpoints: false answers 404 to /onboarding/movies and /movies/{id}.
 */
function fakeApi(options) {
  const opts = options || {};
  const calls = [];
  const users = new Map(); // id -> user
  const tokens = new Map(); // token -> id
  let nextId = 100;
  const catalogue = [
    { movie_id: 1, title: "Toy Story (1995)", year: 1995, genres: ["Animation", "Comedy"], n_ratings: 900 },
    { movie_id: 2, title: "Jumanji (1995)", year: 1995, genres: ["Adventure"], n_ratings: 800 },
    { movie_id: 3, title: "Heat (1995)", year: 1995, genres: ["Crime"], n_ratings: 700 },
  ];

  function seedDemo(member) {
    return {
      id: nextId++,
      username: member.id,
      display_name: member.display_name,
      card_style: member.card_style,
      avatar: member.avatar,
      member_no: member.member_no,
      since: member.since,
      is_demo: true,
      genres: [],
      ratings: new Map(member.ratings.map((r) => [r.movie_id, r.rating])),
    };
  }
  SEED.members.forEach((m) => {
    const user = seedDemo(m);
    users.set(user.id, user);
  });

  const userOut = (u) => ({
    id: u.id,
    username: u.username,
    display_name: u.display_name || u.username,
    card_style: u.card_style,
    avatar: u.avatar,
    member_no: u.member_no,
    since: u.since,
  });
  const meOut = (u) => ({ ...userOut(u), favourite_genres: u.genres, n_ratings: u.ratings.size, onboarding_target: 10 });
  const login = (u) => {
    const token = `tok-${u.id}-${tokens.size}`;
    tokens.set(token, u.id);
    return answer(200, { user: userOut(u), token });
  };

  async function fetch(url, init) {
    const req = init || {};
    const method = req.method || "GET";
    const body = req.body ? JSON.parse(req.body) : undefined;
    const headers = req.headers || {};
    calls.push({ url, method, body, headers });
    const key = `${method} ${url.split("?")[0]}`;
    if (opts.routes && opts.routes[key]) return opts.routes[key]({ url, body, headers });

    const auth = headers.Authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
    const account = token && tokens.has(token) ? users.get(tokens.get(token)) : null;
    const pathname = url.split("?")[0];

    if (key === "GET /auth/demo-users") {
      const demos = [...users.values()].filter((u) => u.is_demo);
      return answer(200, {
        demo_users: demos.map((u) => ({
          demo_id: u.username,
          name: u.display_name,
          tagline: "",
          card_style: u.card_style,
          avatar: u.avatar,
          member_no: u.member_no,
          since: u.since,
        })),
      });
    }
    if (key === "POST /auth/demo") {
      const u = [...users.values()].find((x) => x.is_demo && x.username === body.demo_id);
      return u ? login(u) : answer(404, { detail: `Demo user '${body.demo_id}' not found.` });
    }
    if (key === "POST /auth/signup") {
      if ([...users.values()].some((u) => u.username === body.username)) {
        return answer(409, { detail: `Username '${body.username}' is already taken.` });
      }
      const u = {
        id: nextId++,
        username: body.username,
        password: body.password,
        display_name: body.display_name || null,
        card_style: body.card_style,
        avatar: body.avatar,
        member_no: String(nextId).padStart(4, "0"),
        since: "2026-12",
        is_demo: false,
        genres: [],
        ratings: new Map(),
      };
      users.set(u.id, u);
      const res = login(u);
      return { ...res, status: 201 };
    }
    if (key === "POST /auth/login") {
      const u = [...users.values()].find((x) => x.username === body.username);
      if (!u || u.password !== body.password) return answer(401, { detail: "Invalid username or password." });
      return login(u);
    }
    if (key === "POST /auth/logout") {
      if (token) tokens.delete(token);
      if (account && account.is_demo) {
        const fresh = seedDemo(SEED.members.find((m) => m.id === account.username));
        Object.assign(account, { ...fresh, id: account.id });
      }
      return answer(204);
    }
    if (pathname.startsWith("/me")) {
      if (!account) return answer(401, { detail: "Create an account or sign in to save your ratings." });
      if (key === "GET /me") return answer(200, meOut(account));
      if (key === "PUT /me/card") {
        Object.assign(account, body);
        return answer(200, meOut(account));
      }
      if (key === "GET /me/ratings") {
        return answer(200, {
          ratings: [...account.ratings].map(([movie_id, rating]) => ({ movie_id, rating, title: `Movie ${movie_id}`, year: null, genres: [], poster_url: null })),
        });
      }
      const rated = /^\/me\/ratings\/(\d+)$/.exec(pathname);
      if (rated && method === "PUT") {
        account.ratings.set(Number(rated[1]), body.rating);
        return answer(200, { movie_id: Number(rated[1]), rating: body.rating, title: "Toy Story (1995)", year: 1995, genres: ["Animation"], poster_url: null });
      }
      if (rated && method === "DELETE") {
        account.ratings.delete(Number(rated[1]));
        return answer(204);
      }
      if (key === "PUT /me/genres") {
        account.genres = body.genres;
        return answer(200, { favourite_genres: body.genres });
      }
    }
    if (key === "GET /onboarding/movies") {
      if (opts.withNewEndpoints === false) return answer(404, { detail: "Not Found" });
      return answer(200, { movies: catalogue.slice(0, 2) });
    }
    if (key === "GET /movies") {
      return answer(200, { total: catalogue.length, page: 1, page_size: 60, movies: catalogue });
    }
    const one = /^\/movies\/(\d+)$/.exec(pathname);
    if (one && method === "GET") {
      if (opts.withNewEndpoints === false) return answer(404, { detail: "Not Found" });
      const movie = catalogue.find((m) => m.movie_id === Number(one[1]));
      if (!movie) return answer(404, { detail: "Movie is not in the catalogue." });
      return answer(200, { ...movie, my_rating: account ? account.ratings.get(movie.movie_id) || null : null });
    }
    if (/^\/movies\/\d+\/similar$/.test(pathname)) {
      return answer(200, { movie_id: 1, title: "Toy Story (1995)", source: "model", similar: [{ rank: 1, movie_id: 2 }] });
    }
    if (key === "POST /recommend") {
      return answer(200, { source: "x", model_name: "recommender", model_version: "3", recommendations: [] });
    }
    return answer(404, { detail: "Not Found" });
  }

  return { fetch, calls, users };
}

function apiStore(extra) {
  const fake = fakeApi(extra && extra.api);
  const storage = fakeStorage();
  const store = Store.createStore({ mode: "api", storage, fetch: fake.fetch, seed: SEED, now: NOW, ...(extra && extra.store) });
  return { store, fake, storage };
}

function mockStore(extra) {
  const fake = fakeApi();
  const storage = fakeStorage();
  const tab = fakeStorage();
  const store = Store.createStore({ mode: "mock", storage, sessionStorage: tab, fetch: fake.fetch, seed: SEED, now: NOW, ...extra });
  return { store, fake, storage, tab };
}

async function rejects(promise, expected) {
  await assert.rejects(promise, (error) => {
    Object.entries(expected).forEach(([key, value]) => assert.equal(error[key], value, key));
    return true;
  });
}

// ---------- shapes ----------

test("an API error detail becomes a plain message, with the field of a 422", () => {
  assert.deepEqual(Store.readErrorDetail({ detail: "Username 'x' is already taken." }), { detail: "Username 'x' is already taken." });
  assert.deepEqual(
    Store.readErrorDetail({ detail: [{ loc: ["body", "password"], msg: "Value error, Password must be at least 8 characters long." }] }),
    { detail: "Password must be at least 8 characters long.", field: "password" }
  );
  assert.deepEqual(Store.readErrorDetail(null), { detail: "" });
});

test("a demo member from the API gets the card fields it misses from the seed", () => {
  const seed = SEED.members[1];
  const demo = Store.normaliseDemo({ demo_id: "carla", name: "Carla", tagline: "Pink", card_style: null }, seed);
  assert.deepEqual(demo, {
    demo_id: "carla",
    display_name: "Carla",
    card_style: "coquette",
    avatar: "tulip",
    member_no: "0002",
    since: "2026-12",
    tagline: "Pink",
  });
});

test("me always has every field, with safe values for unknown room and avatar", () => {
  const me = Store.normaliseMe({ id: 7, username: "lola_01", display_name: "", card_style: "disco", avatar: "dragon" });
  assert.deepEqual(me, {
    id: 7,
    username: "lola_01",
    display_name: "lola_01",
    card_style: "walnut",
    avatar: "popcorn",
    member_no: null,
    since: null,
    favourite_genres: [],
    n_ratings: 0,
    onboarding_target: 10,
  });
});

// ---------- api mode ----------

test("api: the demo members come from the API, in its order, with the seed card fields", async () => {
  const { store } = apiStore();
  const list = await store.demoMembers();
  assert.deepEqual(list.map((d) => d.demo_id), ["rebeca", "carla", "didac", "kairi", "tiziano", "jose"]);
  assert.equal(list[0].display_name, "Rebeca");
  assert.equal(list[0].card_style, "walnut");
  assert.equal(list[2].avatar, "3d-glasses");
});

test("api: demo sign-in saves the token with Dídac's session and me() is that member", async () => {
  const { store, storage, fake } = apiStore();
  const signed = await store.signInDemo("tiziano");
  assert.equal(signed.display_name, "Tiziano");
  const saved = JSON.parse(storage.getItem("recsys.session"));
  assert.ok(saved.token);
  assert.equal(saved.user.username, "tiziano");
  const me = await store.me();
  assert.equal(me.username, "tiziano");
  assert.equal(me.card_style, "noir");
  assert.equal(me.n_ratings, 12);
  const last = fake.calls[fake.calls.length - 1];
  assert.equal(last.headers.Authorization, `Bearer ${saved.token}`);
});

test("api: a 401 from /me clears the session and the visitor is a guest", async () => {
  const storage = fakeStorage();
  storage.setItem("recsys.session", JSON.stringify({ token: "old", user: { username: "ghost" } }));
  const store = Store.createStore({ mode: "api", storage, fetch: fakeApi().fetch, seed: SEED });
  const seen = [];
  store.onChange((m) => seen.push(m));
  assert.equal(store.current().username, "ghost");
  assert.equal(await store.me(), null);
  assert.equal(storage.getItem("recsys.session"), null);
  assert.deepEqual(seen, [null]);
  await rejects(store.ratings(), { status: 401 });
});

test("api: demo rating changes last until sign out, then the member is the seed again", async () => {
  const { store } = apiStore();
  await store.signInDemo("carla");
  await store.rate(1, 2.5);
  assert.equal((await store.me()).n_ratings, 11);
  await store.signOut();
  assert.equal(store.current(), null);
  await store.signInDemo("carla");
  const ratings = await store.ratings();
  assert.equal(ratings.length, 10);
  assert.ok(!ratings.some((r) => r.movie_id === 1));
});

test("api: sign up, me, sign out", async () => {
  const { store, storage } = apiStore();
  const me = await store.signUp({ username: "lola_01", password: "longenough", card_style: "cherry", avatar: "owl" });
  assert.equal(me.username, "lola_01");
  assert.equal(me.display_name, "lola_01");
  assert.equal(me.card_style, "cherry");
  assert.equal((await store.me()).avatar, "owl");
  await store.signOut();
  assert.equal(storage.getItem("recsys.session"), null);
  assert.equal(await store.me(), null);
});

test("api: a taken username gives 409 and a wrong password gives 401", async () => {
  const { store } = apiStore();
  await store.signUp({ username: "lola_01", password: "longenough" });
  await store.signOut();
  await rejects(store.signUp({ username: "lola_01", password: "longenough" }), { status: 409 });
  await rejects(store.signIn({ username: "lola_01", password: "wrongwrong" }), { status: 401 });
  assert.equal((await store.signIn({ username: "lola_01", password: "longenough" })).username, "lola_01");
});

test("api: sign-up is checked before anything is sent", async () => {
  const { store, fake } = apiStore();
  await rejects(store.signUp({ username: "ab", password: "longenough" }), { status: 422, field: "username" });
  assert.equal(fake.calls.length, 0);
});

test("api: the card change sends only what changes and the listeners hear it", async () => {
  const { store, fake, storage } = apiStore();
  await store.signInDemo("rebeca");
  const seen = [];
  store.onChange((m) => seen.push(m && m.card_style));
  const me = await store.updateCard({ card_style: "ebony" });
  assert.equal(me.card_style, "ebony");
  const put = fake.calls.find((c) => c.method === "PUT" && c.url === "/me/card");
  assert.deepEqual(put.body, { card_style: "ebony" });
  assert.deepEqual(seen, ["ebony"]);
  assert.equal(JSON.parse(storage.getItem("recsys.session")).user.card_style, "ebony");
});

test("api: recommend sends the token, n and only one of genre or mood", async () => {
  const { store, fake } = apiStore();
  await store.signInDemo("jose");
  await store.recommend({ mood: "relaxed", n: 20 });
  const call = fake.calls[fake.calls.length - 1];
  assert.deepEqual(call.body, { n: 20, mood: "relaxed" });
  assert.ok(call.headers.Authorization);
  await rejects(store.recommend({ genre: "Drama", mood: "relaxed" }), { status: 422 });
});

test("api: a guest asks for recommendations without a token", async () => {
  const { store, fake } = apiStore();
  const data = await store.recommend({ genre: "Comedy", n: 5 });
  assert.equal(data.model_name, "recommender");
  const call = fake.calls[fake.calls.length - 1];
  assert.deepEqual(call.body, { n: 5, genre: "Comedy" });
  assert.equal(call.headers.Authorization, undefined);
});

test("api: guest: true asks as a guest even when a member is signed in (the shop window)", async () => {
  const { store, fake } = apiStore();
  await store.signInDemo("jose");
  await store.recommend({ n: 16, guest: true });
  const call = fake.calls[fake.calls.length - 1];
  assert.deepEqual(call.body, { n: 16 });
  assert.equal(call.headers.Authorization, undefined);
  await store.recommend({ n: 5 });
  assert.ok(fake.calls[fake.calls.length - 1].headers.Authorization);
});

test("api: onboarding films and movie details use the new endpoints when they answer", async () => {
  const { store, fake } = apiStore();
  await store.signInDemo("kairi");
  const films = await store.onboardingMovies({ n: 2, exclude: [9, 8], genres: ["Comedy"] });
  assert.equal(films.length, 2);
  assert.ok(fake.calls.some((c) => c.url === "/onboarding/movies?n=2&exclude=9%2C8&genre=Comedy"));
  const movie = await store.movieDetails(1);
  assert.equal(movie.title, "Toy Story (1995)");
  assert.equal(movie.my_rating, null);
});

test("api: without the new endpoints, onboarding and details fall back to GET /movies", async () => {
  const { store, fake } = apiStore({ api: { withNewEndpoints: false } });
  await store.signInDemo("kairi");
  const films = await store.onboardingMovies({ n: 5, exclude: [2], genres: ["Crime", "Adventure"] });
  assert.deepEqual(films.map((m) => m.movie_id), [1, 3]);
  assert.ok(fake.calls.some((c) => c.url === "/movies?genre=Crime&genre=Adventure&order=most_rated&page_size=60"));
  const movie = await store.movieDetails(3, { title: "Heat (1995)" });
  assert.equal(movie.movie_id, 3);
  assert.ok(fake.calls.some((c) => c.url === "/movies?search=Heat&page_size=20"));
  await rejects(store.movieDetails(3), { status: 404 });
});

test("api: similar films come as a list", async () => {
  const { store, fake } = apiStore();
  const list = await store.similar(1, 3);
  assert.deepEqual(list, [{ rank: 1, movie_id: 2 }]);
  assert.equal(fake.calls[0].url, "/movies/1/similar?n=3");
});

test("api: when the shop cannot be reached the error has status 0", async () => {
  const store = Store.createStore({
    mode: "api",
    storage: fakeStorage(),
    seed: SEED,
    fetch: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  await rejects(store.demoMembers(), { status: 0 });
});

test("api: broken storage does not break the store", async () => {
  const { fetch } = fakeApi();
  const store = Store.createStore({ mode: "api", storage: brokenStorage, fetch, seed: SEED });
  assert.equal(store.current(), null);
  const me = await store.signInDemo("rebeca");
  assert.equal(me.username, "rebeca");
  assert.equal(await store.me(), null); // the token could not be kept
});

// ---------- mock mode ----------

test("mock: the demo members are the six of the seed", async () => {
  const { store, fake } = mockStore();
  const list = await store.demoMembers();
  assert.deepEqual(list.map((d) => d.display_name), ["Rebeca", "Carla", "Dídac", "Kairi", "Tiziano", "Jose"]);
  assert.equal(list[3].card_style, "retro-platformer");
  assert.equal(fake.calls.length, 0);
});

test("mock: demo sign-in copies the seed, changes stay in the session, sign out resets them", async () => {
  const { store } = mockStore();
  const me = await store.signInDemo("rebeca");
  assert.equal(me.member_no, "0001");
  assert.equal(me.n_ratings, 16);
  assert.equal((await store.ratings())[0].rating, 4.5);

  await store.rate(177765, 2);
  await store.rate(1, 5);
  await store.updateCard({ card_style: "cherry" });
  assert.equal((await store.ratings()).find((r) => r.movie_id === 177765).rating, 2);
  assert.equal((await store.me()).card_style, "cherry");
  assert.equal(SEED.members[0].ratings[0].rating, 4.5); // the seed itself never changes

  await store.signOut();
  assert.equal(await store.me(), null);
  await store.signInDemo("rebeca");
  const again = await store.ratings();
  assert.equal(again.length, 16);
  assert.equal(again.find((r) => r.movie_id === 177765).rating, 4.5);
  assert.equal((await store.me()).card_style, "walnut");
});

test("mock: an unknown demo member gives 404", async () => {
  const { store } = mockStore();
  await rejects(store.signInDemo("nobody"), { status: 404 });
});

test("mock: sign-up checks each rule like the API", async () => {
  const { store } = mockStore();
  await rejects(store.signUp({ username: "ab", password: "longenough" }), { status: 422, field: "username" });
  await rejects(store.signUp({ username: "a".repeat(21), password: "longenough" }), { status: 422, field: "username" });
  await rejects(store.signUp({ username: "has space", password: "longenough" }), { status: 422, field: "username" });
  await rejects(store.signUp({ username: "lola", password: "short77" }), { status: 422, field: "password" });
  await rejects(
    store.signUp({ username: "lola", password: "longenough", display_name: "x".repeat(21) }),
    { status: 422, field: "display_name" }
  );
});

test("mock: an unknown room gives Walnut and an unknown avatar gives Popcorn", async () => {
  const { store } = mockStore();
  const me = await store.signUp({ username: "lola", password: "longenough", card_style: "disco", avatar: "dragon" });
  assert.equal(me.card_style, "walnut");
  assert.equal(me.avatar, "popcorn");
  assert.equal(me.member_no, "0007");
  assert.equal(me.since, "2026-12");
});

test("mock: a username is taken in any case, also by a demo member", async () => {
  const { store } = mockStore();
  await store.signUp({ username: "Lola_01", password: "longenough" });
  await store.signOut();
  await rejects(store.signUp({ username: "lola_01", password: "longenough" }), { status: 409, field: "username" });
  await rejects(store.signUp({ username: "LOLA_01", password: "longenough" }), { status: 409 });
  await rejects(store.signUp({ username: "Rebeca", password: "longenough" }), { status: 409 });
});

test("mock: the password is never stored in plain text", async () => {
  const { store, storage, tab } = mockStore();
  await store.signUp({ username: "lola", password: "my-secret-pass", display_name: "Lola" });
  const everything = [...storage.data.values(), ...tab.data.values()].join("\n");
  assert.ok(!everything.includes("my-secret-pass"));
  const account = JSON.parse(storage.getItem(Store.MOCK_ACCOUNTS_KEY)).lola;
  assert.match(account.password_hash, /^[0-9a-f]{64}$/);
});

test("mock: sign in works with the right password and gives 401 with a wrong one", async () => {
  const { store } = mockStore();
  await store.signUp({ username: "lola", password: "longenough" });
  await store.signOut();
  await rejects(store.signIn({ username: "lola", password: "notthisone" }), { status: 401 });
  await rejects(store.signIn({ username: "nobody", password: "longenough" }), { status: 401 });
  const me = await store.signIn({ username: "LOLA", password: "longenough" });
  assert.equal(me.username, "lola");
});

test("mock: an account keeps its ratings after sign out", async () => {
  const { store } = mockStore();
  await store.signUp({ username: "lola", password: "longenough" });
  await store.rate(1, 4);
  await store.signOut();
  await store.signIn({ username: "lola", password: "longenough" });
  assert.deepEqual((await store.ratings()).map((r) => [r.movie_id, r.rating]), [[1, 4]]);
});

test("mock: rate rejects values outside 0.5–5 or not in steps of 0.5", async () => {
  const { store } = mockStore();
  await store.signInDemo("jose");
  for (const bad of [0, 0.25, 5.5, 3.3, -1, NaN, "four", null]) {
    await rejects(store.rate(1, bad), { status: 422, field: "rating" });
  }
  for (const good of [0.5, 1, 3.5, 5]) {
    assert.equal((await store.rate(1, good)).rating, good);
  }
});

test("mock: rate keeps what the page knows of the film, and unrate removes it", async () => {
  const { store } = mockStore();
  await store.signInDemo("jose");
  const saved = await store.rate(1, 4, { title: "Toy Story (1995)", year: 1995, genres: ["Animation"] });
  assert.deepEqual(saved, {
    movie_id: 1,
    rating: 4,
    title: "Toy Story (1995)",
    year: 1995,
    genres: ["Animation"],
    rated_at: "2026-12-16T10:00:00.000Z",
  });
  assert.equal((await store.ratings()).length, 11);
  await store.unrate(1);
  assert.equal((await store.ratings()).length, 10);
  assert.ok(!(await store.ratings()).some((r) => r.movie_id === 1));
});

test("mock: a guest cannot rate", async () => {
  const { store } = mockStore();
  await rejects(store.rate(1, 4), { status: 401 });
  assert.equal(await store.me(), null);
});

test("mock: recommend sends the ratings, n, and only one of genre or mood", async () => {
  const { store, fake } = mockStore();
  await store.signInDemo("carla");
  await store.rate(1, 3);
  await store.recommend({ genre: "Comedy", n: 20 });
  const call = fake.calls[fake.calls.length - 1];
  assert.equal(call.url, "/recommend");
  assert.equal(call.body.n, 20);
  assert.equal(call.body.genre, "Comedy");
  assert.equal(call.body.mood, undefined);
  assert.equal(call.body.ratings.length, 11);
  assert.deepEqual(call.body.ratings[10], { movie_id: 1, rating: 3 });
  assert.equal(call.headers.Authorization, undefined);
  await rejects(store.recommend({ genre: "Comedy", mood: "relaxed" }), { status: 422 });
});

test("mock: guest: true sends no ratings for a signed-in member", async () => {
  const { store, fake } = mockStore();
  await store.signInDemo("carla");
  await store.recommend({ n: 8, guest: true });
  assert.equal(fake.calls[fake.calls.length - 1].body.ratings, undefined);
  await store.recommend({ n: 8 });
  assert.ok(fake.calls[fake.calls.length - 1].body.ratings.length > 0);
});

test("mock: a guest's recommend sends no ratings", async () => {
  const { store, fake } = mockStore();
  await store.recommend({ mood: "scary" });
  assert.deepEqual(fake.calls[0].body, { mood: "scary" });
});

test("mock: favourite genres are saved once each", async () => {
  const { store } = mockStore();
  await store.signInDemo("kairi");
  assert.deepEqual(await store.setGenres(["Comedy", "Drama", "Comedy", " "]), ["Comedy", "Drama"]);
  assert.deepEqual((await store.me()).favourite_genres, ["Comedy", "Drama"]);
});

test("mock: onboarding films skip the rated and excluded ones", async () => {
  const { store } = mockStore();
  await store.signUp({ username: "lola", password: "longenough" });
  await store.rate(1, 4);
  const films = await store.onboardingMovies({ n: 12, exclude: [3], genres: ["Comedy"] });
  assert.deepEqual(films.map((m) => m.movie_id), [2]);
});

test("mock: works with sessionStorage blocked (the session stays in memory)", async () => {
  const fake = fakeApi();
  const store = Store.createStore({ mode: "mock", storage: brokenStorage, sessionStorage: brokenStorage, fetch: fake.fetch, seed: SEED, now: NOW });
  await store.signInDemo("didac");
  assert.equal((await store.me()).display_name, "Dídac");
});

test("onChange tells the listeners on sign in and sign out, and can be stopped", async () => {
  const { store } = mockStore();
  const seen = [];
  const stop = store.onChange((m) => seen.push(m ? m.username : null));
  await store.signInDemo("rebeca");
  await store.me(); // same member: no news
  await store.signOut();
  stop();
  await store.signInDemo("carla");
  assert.deepEqual(seen, ["rebeca", null]);
});
