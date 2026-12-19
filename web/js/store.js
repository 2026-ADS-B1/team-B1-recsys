/*
 * The store of Videoclub Disco Loco: the only door to members and ratings
 * (01_DESIGN.md §16). Pages never call fetch for accounts or ratings themselves.
 *
 * Two modes, same methods, same answers:
 *   "api"  (default)  Dídac's accounts API. The session { token, user } is kept by
 *                     his js/session.js (window.RecsysSession, localStorage
 *                     "recsys.session"); calls send Authorization: Bearer <token>.
 *                     A 401 from /me… clears the session: the visitor is a guest.
 *   "mock" (plan B, Node tests)  demo members from web/demo/team_seed.json; the
 *                     session in sessionStorage "disco.mock.session" (a demo
 *                     session keeps its own copy of the seed, so Sign out drops its
 *                     changes); new accounts in localStorage "disco.mock.accounts",
 *                     the password only as a SHA-256 hash. recommend sends the
 *                     ratings in the body of POST /recommend.
 * DiscoConfig.store picks the mode; ?store=mock in the address switches it.
 *
 * Methods (all async): demoMembers, signInDemo, signUp, signIn, signOut, me,
 * updateCard, ratings, rate, unrate, setGenres, onboardingMovies, movieDetails,
 * recommend, similar. Also current() (the signed-in member from the session,
 * no request), onChange(fn) (called with the member or null when the card
 * changes) and refresh() (read the session again, e.g. after another page
 * signed in). Errors are thrown as { status, detail, field? }; status 0 means
 * the API could not be reached.
 *
 * Shapes (§16):
 *   me     { id, username, display_name, card_style, avatar, member_no, since,
 *            favourite_genres, n_ratings, onboarding_target }
 *   rating { movie_id, rating, title?, year?, genres?, poster_url?, rated_at? }
 *   demo   { demo_id, display_name, card_style, avatar, member_no, since, tagline }
 *
 * Browser: window.DiscoStore (needs js/config.js, js/rooms.js, js/session.js and
 * js/member.js first). Node: require() gives createStore and the helpers, so the
 * tests run with a fake fetch and fake storage:
 *   createStore({ mode, storage, sessionStorage, fetch, seed, session, now, apiBase, hash })
 */
(function (root) {
  "use strict";

  const isNode = typeof module !== "undefined" && module.exports;
  const Member = isNode ? require("./member.js") : root.DiscoMember;
  const Session = isNode ? require("./session.js") : root.RecsysSession;

  const MODES = ["api", "mock"];
  const MOCK_SESSION_KEY = "disco.mock.session";
  const MOCK_ACCOUNTS_KEY = "disco.mock.accounts";
  const DEMO_MEMBERS = 6; // mock accounts get numbers after the team (0007, 0008…)
  const CLOSED = "Be kind, rewind. The shop is closed for a moment.";

  // ---------- errors and shapes ----------

  function storeError(status, detail, field) {
    const error = { status, detail: detail || "Something went wrong. Please try again." };
    if (field) error.field = field;
    return error;
  }

  /**
   * { detail, field } from an error answer of the API. FastAPI sends a string, or
   * for 422 a list like [{ loc: ["body", "username"], msg: "Value error, …" }].
   */
  function readErrorDetail(data) {
    const raw = data && data.detail;
    if (typeof raw === "string") return { detail: raw };
    if (Array.isArray(raw) && raw.length) {
      const first = raw[0] || {};
      const msg = String(first.msg || "").replace(/^Value error,\s*/i, "");
      const loc = Array.isArray(first.loc) ? first.loc : [];
      const last = loc[loc.length - 1];
      const out = { detail: msg || "Please check the form." };
      if (typeof last === "string" && last !== "body") out.field = last;
      return out;
    }
    return { detail: "" };
  }

  function textOrNull(value) {
    return value == null || value === "" ? null : String(value);
  }

  /** The me shape from /me, a sign-in answer or a mock profile. */
  function normaliseMe(raw) {
    if (!raw) return null;
    const username = String(raw.username || "");
    return {
      id: raw.id == null ? null : raw.id,
      username,
      display_name: String(raw.display_name || "").trim() || username,
      card_style: Member.cleanRoom(raw.card_style),
      avatar: Member.cleanAvatar(raw.avatar),
      member_no: textOrNull(raw.member_no),
      since: textOrNull(raw.since),
      favourite_genres: Array.isArray(raw.favourite_genres) ? raw.favourite_genres.slice() : [],
      n_ratings: Number.isFinite(Number(raw.n_ratings)) ? Number(raw.n_ratings) : 0,
      onboarding_target: Number(raw.onboarding_target) > 0 ? Number(raw.onboarding_target) : 10,
    };
  }

  /** The rating shape; optional fields only when they are known. */
  function normaliseRating(raw) {
    const out = { movie_id: Number(raw.movie_id), rating: Number(raw.rating) };
    if (raw.title) out.title = String(raw.title);
    if (raw.year != null) out.year = Number(raw.year);
    if (Array.isArray(raw.genres) && raw.genres.length) out.genres = raw.genres.slice();
    if (raw.poster_url) out.poster_url = String(raw.poster_url);
    if (raw.rated_at) out.rated_at = String(raw.rated_at);
    return out;
  }

  /** The demo member shape: the API answer, with the card fields it misses taken from the seed. */
  function normaliseDemo(raw, seedMember) {
    const seed = seedMember || {};
    const pick = (key, seedKey) => {
      const value = raw[key];
      return value == null || value === "" ? seed[seedKey || key] : value;
    };
    return {
      demo_id: String(raw.demo_id),
      display_name: String(pick("name", "display_name") || pick("display_name") || raw.demo_id),
      card_style: Member.cleanRoom(pick("card_style")),
      avatar: Member.cleanAvatar(pick("avatar")),
      member_no: textOrNull(pick("member_no")),
      since: textOrNull(pick("since")),
      tagline: String(pick("tagline") || ""),
    };
  }

  // What onChange compares: a change in any card field (or sign in / out) is news.
  function cardKey(member) {
    if (!member) return "guest";
    return JSON.stringify([
      member.id,
      member.username,
      member.display_name,
      member.card_style,
      member.avatar,
      member.member_no,
      member.since,
    ]);
  }

  // ---------- storage (every access can throw: private mode, blocked storage) ----------

  function readJson(storage, key) {
    if (!storage) return null;
    try {
      const raw = storage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function writeJson(storage, key, value) {
    if (!storage) return false;
    try {
      if (value == null) storage.removeItem(key);
      else storage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function browserStorage(name) {
    try {
      return typeof root[name] !== "undefined" ? root[name] : null;
    } catch (e) {
      return null;
    }
  }

  /** Dídac's session.js, bound to one storage, with every access in try/catch. */
  function sessionOn(storage) {
    return {
      get() {
        try {
          return Session.getSession(storage);
        } catch (e) {
          return null;
        }
      },
      save(value) {
        try {
          Session.saveSession(value, storage);
        } catch (e) {
          /* the session lasts until the page is closed */
        }
      },
      clear() {
        try {
          Session.clearSession(storage);
        } catch (e) {
          /* nothing saved */
        }
      },
    };
  }

  // SHA-256 in hex with the Web Crypto API (browser and Node 22). Never a plain-text fallback.
  async function sha256Hex(text) {
    const subtle = root.crypto && root.crypto.subtle;
    if (!subtle) throw storeError(500, "This browser cannot keep a password safely on this address.");
    const bytes = new TextEncoder().encode(text);
    const digest = await subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  function randomToken() {
    const part = () => Math.random().toString(36).slice(2, 10);
    return `mock-${part()}${part()}`;
  }

  // ---------- the store ----------

  function createStore(options) {
    const opts = options || {};
    const mode = opts.mode === "mock" ? "mock" : "api";
    const storage = "storage" in opts ? opts.storage : browserStorage("localStorage");
    const tabStorage = "sessionStorage" in opts ? opts.sessionStorage : browserStorage("sessionStorage");
    const doFetch = opts.fetch || (typeof root.fetch === "function" ? root.fetch.bind(root) : null);
    const apiBase = String(opts.apiBase || "").replace(/\/$/, "");
    const now = opts.now || (() => new Date());
    const hash = opts.hash || sha256Hex;
    const session = opts.session || sessionOn(storage);

    const listeners = [];
    let lastKey = null;

    // ----- seed (demo members) -----

    let seedPromise = null;
    function loadSeed() {
      if (!seedPromise) {
        seedPromise = (async () => {
          if (opts.seed && typeof opts.seed === "object") return opts.seed;
          if (!opts.seedUrl || !doFetch) return { members: [] };
          try {
            const res = await doFetch(opts.seedUrl);
            return res.ok ? await res.json() : { members: [] };
          } catch (e) {
            return { members: [] };
          }
        })().then((seed) => (seed && Array.isArray(seed.members) ? seed : { members: [] }));
      }
      return seedPromise;
    }

    // ----- change events -----

    function emit(member) {
      const key = cardKey(member);
      if (key === lastKey) return;
      lastKey = key;
      listeners.slice().forEach((fn) => {
        try {
          fn(member);
        } catch (e) {
          /* one broken listener does not stop the others */
        }
      });
    }

    function onChange(fn) {
      if (typeof fn !== "function") return () => {};
      listeners.push(fn);
      return () => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      };
    }

    // ----- fetch helpers -----

    async function request(method, path, body, withToken) {
      if (!doFetch) throw storeError(0, CLOSED);
      const headers = { Accept: "application/json" };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      const current = withToken ? session.get() : null;
      if (mode === "api" && current) Object.assign(headers, Session.authHeaders(current));
      let res;
      try {
        res = await doFetch(apiBase + path, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (e) {
        throw storeError(0, CLOSED);
      }
      if (res.status === 204) return null;
      let data = null;
      try {
        data = await res.json();
      } catch (e) {
        data = null;
      }
      if (!res.ok) {
        const { detail, field } = readErrorDetail(data);
        if (res.status === 401 && path.startsWith("/me") && mode === "api") forget();
        throw storeError(res.status, detail, field);
      }
      return data;
    }

    const get = (path, withToken) => request("GET", path, undefined, withToken);

    function query(params) {
      const search = new URLSearchParams();
      Object.entries(params).forEach(([key, value]) => {
        if (value == null || value === "") return;
        if (Array.isArray(value)) value.forEach((v) => search.append(key, v));
        else search.append(key, String(value));
      });
      const text = search.toString();
      return text ? `?${text}` : "";
    }

    const missingEndpoint = (error) => error && (error.status === 404 || error.status === 405);

    // ---------- api mode ----------

    function forget() {
      session.clear();
      emit(null);
    }

    // Keeps the card fields of the session up to date (the shell and the theme read them).
    function remember(member) {
      const current = session.get();
      if (current && member) {
        const user = Object.assign({}, current.user, {
          id: member.id,
          username: member.username,
          display_name: member.display_name,
          card_style: member.card_style,
          avatar: member.avatar,
          member_no: member.member_no,
          since: member.since,
        });
        session.save({ token: current.token, user });
      }
      emit(member);
      return member;
    }

    async function startSession(data) {
      if (!data || !data.token || !data.user) throw storeError(500, "The shop gave an answer we do not understand.");
      session.save({ token: data.token, user: data.user });
      // Storage blocked: the token could not be kept, but the answer still says who signed in.
      if (!session.get()) return remember(normaliseMe(data.user));
      try {
        return (await apiMe()) || remember(normaliseMe(data.user));
      } catch (e) {
        return remember(normaliseMe(data.user));
      }
    }

    function needSession() {
      if (!session.get()) throw storeError(401, "Sign in or become a member first.");
    }

    async function apiMe() {
      if (!session.get()) return null;
      try {
        return remember(normaliseMe(await get("/me", true)));
      } catch (e) {
        if (e && e.status === 401) return null;
        throw e;
      }
    }

    const api = {
      async demoMembers() {
        const [data, seed] = await Promise.all([get("/auth/demo-users", false), loadSeed()]);
        const byId = new Map(seed.members.map((m) => [String(m.id), m]));
        const list = (data && Array.isArray(data.demo_users) ? data.demo_users : []).map((raw) =>
          normaliseDemo(raw, byId.get(String(raw.demo_id)))
        );
        return list;
      },

      async signInDemo(demoId) {
        return startSession(await request("POST", "/auth/demo", { demo_id: String(demoId || "") }, false));
      },

      async signUp(input) {
        const clean = Member.validateSignUp(input);
        const body = {
          username: clean.username,
          password: clean.password,
          card_style: clean.card_style,
          avatar: clean.avatar,
        };
        if (clean.display_name) body.display_name = clean.display_name;
        return startSession(await request("POST", "/auth/signup", body, false));
      },

      async signIn(input) {
        const { username, password } = checkSignIn(input);
        return startSession(await request("POST", "/auth/login", { username, password }, false));
      },

      async signOut() {
        if (session.get()) {
          try {
            await request("POST", "/auth/logout", undefined, true);
          } catch (e) {
            /* the session ends here even if the shop cannot be reached */
          }
        }
        forget();
      },

      me: apiMe,

      async updateCard(changes) {
        needSession();
        const body = Member.validateCard(changes);
        if (!Object.keys(body).length) return apiMe();
        return remember(normaliseMe(await request("PUT", "/me/card", body, true)));
      },

      async ratings() {
        needSession();
        const data = await get("/me/ratings", true);
        return (data && Array.isArray(data.ratings) ? data.ratings : []).map(normaliseRating);
      },

      async rate(movieId, value) {
        const id = Member.validateMovieId(movieId);
        const rating = Member.validateRating(value);
        needSession();
        return normaliseRating(await request("PUT", `/me/ratings/${id}`, { rating }, true));
      },

      async unrate(movieId) {
        const id = Member.validateMovieId(movieId);
        needSession();
        await request("DELETE", `/me/ratings/${id}`, undefined, true);
        return null;
      },

      async setGenres(genres) {
        needSession();
        const data = await request("PUT", "/me/genres", { genres: cleanGenres(genres) }, true);
        return data && Array.isArray(data.favourite_genres) ? data.favourite_genres : [];
      },

      async onboardingMovies(input) {
        const { n, exclude, genres } = onboardingInput(input);
        try {
          const data = await get(`/onboarding/movies${query({ n, exclude: exclude.join(","), genre: genres })}`, true);
          return data && Array.isArray(data.movies) ? data.movies : [];
        } catch (e) {
          if (!missingEndpoint(e)) throw e;
          return onboardingFallback({ n, exclude, genres });
        }
      },

      async movieDetails(movieId, hint) {
        const id = Member.validateMovieId(movieId);
        try {
          return withMyRating(await get(`/movies/${id}`, true), undefined);
        } catch (e) {
          if (!missingEndpoint(e)) throw e;
          return detailsFallback(id, hint);
        }
      },

      async recommend(input) {
        // guest: true asks for the popular films as a guest, even when somebody is signed in (the shop window)
        return request("POST", "/recommend", recommendBody(input), !(input && input.guest));
      },
    };

    // ---------- shared by both modes ----------

    function checkSignIn(input) {
      const data = input || {};
      const username = String(data.username == null ? "" : data.username).trim();
      const password = String(data.password == null ? "" : data.password);
      if (!username) throw storeError(422, "Please enter your username.", "username");
      if (!password) throw storeError(422, "Please enter your password.", "password");
      return { username, password };
    }

    function cleanGenres(genres) {
      const out = [];
      (Array.isArray(genres) ? genres : []).forEach((g) => {
        const name = String(g == null ? "" : g).trim();
        if (name && !out.includes(name)) out.push(name);
      });
      return out;
    }

    function onboardingInput(input) {
      const data = input || {};
      const n = Number.isInteger(data.n) && data.n > 0 ? Math.min(data.n, 50) : 12;
      const exclude = (Array.isArray(data.exclude) ? data.exclude : [])
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0);
      const genres = cleanGenres(data.genres);
      return { n, exclude, genres };
    }

    /** Body of POST /recommend: n, and a genre or a mood (never both). guest is not sent. */
    function recommendBody(input) {
      const data = input || {};
      if (data.genre && data.mood) throw storeError(422, "Send either a genre or a mood, not both.", "mood");
      const body = {};
      if (data.n != null) body.n = data.n;
      if (data.genre) body.genre = data.genre;
      else if (data.mood) body.mood = data.mood;
      return body;
    }

    // Ratings of the signed-in member, or [] for a guest (used by the fallbacks).
    async function myRatingsOrNone() {
      try {
        return (await store.me()) ? await store.ratings() : [];
      } catch (e) {
        return [];
      }
    }

    // Without GET /onboarding/movies: the most rated films of the genres, not rated yet.
    async function onboardingFallback({ n, exclude, genres }) {
      let wanted = genres;
      if (!wanted.length) {
        const me = await store.me().catch(() => null);
        wanted = me ? me.favourite_genres : [];
      }
      const rated = new Set((await myRatingsOrNone()).map((r) => r.movie_id));
      const skip = new Set(exclude);
      const data = await get(`/movies${query({ genre: wanted, order: "most_rated", page_size: 60 })}`, false);
      const movies = data && Array.isArray(data.movies) ? data.movies : [];
      return movies.filter((m) => !rated.has(m.movie_id) && !skip.has(m.movie_id)).slice(0, n);
    }

    function withMyRating(movie, myRating) {
      if (!movie) return movie;
      const out = Object.assign({}, movie);
      if (myRating !== undefined) out.my_rating = myRating;
      if (out.my_rating === undefined) out.my_rating = null;
      return out;
    }

    // Without GET /movies/{id}: search by the title the page already knows (§9).
    async function detailsFallback(id, hint) {
      const title = cleanTitle(hint && hint.title);
      if (!title) throw storeError(404, "We could not find that film.");
      const data = await get(`/movies${query({ search: title, page_size: 20 })}`, false);
      const movie = (data && Array.isArray(data.movies) ? data.movies : []).find((m) => m.movie_id === id);
      if (!movie) throw storeError(404, "We could not find that film.");
      const mine = (await myRatingsOrNone()).find((r) => r.movie_id === id);
      return withMyRating(movie, mine ? mine.rating : null);
    }

    function cleanTitle(title) {
      return String(title || "").replace(/\s*\(\d{4}\)\s*$/, "").trim();
    }

    async function similar(movieId, n) {
      const id = Member.validateMovieId(movieId);
      const count = Number.isInteger(n) && n > 0 ? n : 3;
      const data = await get(`/movies/${id}/similar${query({ n: count })}`, false);
      return data && Array.isArray(data.similar) ? data.similar : [];
    }

    // ---------- mock mode ----------

    // Copies in memory, used when the browser storage cannot be used.
    let memorySession = null;
    let memoryAccounts = {};

    function readMockSession() {
      const saved = readJson(tabStorage, MOCK_SESSION_KEY) || memorySession;
      return saved && saved.token && saved.kind ? saved : null;
    }

    function writeMockSession(value) {
      memorySession = value;
      writeJson(tabStorage, MOCK_SESSION_KEY, value);
    }

    function readAccounts() {
      const saved = readJson(storage, MOCK_ACCOUNTS_KEY);
      return saved && typeof saved === "object" ? saved : JSON.parse(JSON.stringify(memoryAccounts));
    }

    function writeAccounts(accounts) {
      memoryAccounts = accounts;
      writeJson(storage, MOCK_ACCOUNTS_KEY, accounts);
    }

    function yearOf(title) {
      const match = /\((\d{4})\)\s*$/.exec(String(title || ""));
      return match ? Number(match[1]) : null;
    }

    // A demo profile, copied from the seed (a fresh copy every time).
    function profileFromSeed(member) {
      return {
        id: Number(member.member_no) || null,
        username: String(member.id), // like the API: a demo member's username is its demo_id
        display_name: member.display_name || null,
        card_style: Member.cleanRoom(member.card_style),
        avatar: Member.cleanAvatar(member.avatar),
        member_no: textOrNull(member.member_no),
        since: textOrNull(member.since),
        favourite_genres: Array.isArray(member.favourite_genres) ? member.favourite_genres.slice() : [],
        ratings: (member.ratings || []).map((r) => {
          const out = { movie_id: Number(r.movie_id), rating: Number(r.rating) };
          if (r.title) out.title = r.title;
          const year = yearOf(r.title);
          if (year) out.year = year;
          return out;
        }),
      };
    }

    // { profile, save } of the signed-in member, or null for a guest.
    function mockProfile() {
      const current = readMockSession();
      if (!current) return null;
      if (current.kind === "demo") {
        return {
          profile: current.profile,
          save: (profile) => writeMockSession(Object.assign({}, current, { profile })),
        };
      }
      const accounts = readAccounts();
      const profile = accounts[current.key];
      if (!profile) return null;
      return {
        profile,
        save: (changed) => {
          const all = readAccounts();
          all[current.key] = changed;
          writeAccounts(all);
        },
      };
    }

    function meOf(profile) {
      return normaliseMe(Object.assign({}, profile, { n_ratings: (profile.ratings || []).length }));
    }

    function needMock() {
      const found = mockProfile();
      if (!found) throw storeError(401, "Sign in or become a member first.");
      return found;
    }

    function mockStart(kind, key, profile) {
      const value = { token: randomToken(), kind, key };
      if (kind === "demo") value.profile = profile;
      writeMockSession(value);
      const member = meOf(profile);
      emit(member);
      return member;
    }

    function usernameTaken(key, accounts, seed) {
      if (accounts[key]) return true;
      return seed.members.some(
        (m) => String(m.username || "").toLowerCase() === key || String(m.id || "").toLowerCase() === key
      );
    }

    const passwordHash = (key, password) => hash(`disco-loco|${key}|${password}`);

    const mock = {
      async demoMembers() {
        const seed = await loadSeed();
        return seed.members.map((m) => normaliseDemo({ demo_id: m.id }, m));
      },

      async signInDemo(demoId) {
        const seed = await loadSeed();
        const member = seed.members.find((m) => String(m.id) === String(demoId));
        if (!member) throw storeError(404, "That demo member is not here today.");
        return mockStart("demo", String(member.id), profileFromSeed(member));
      },

      async signUp(input) {
        const clean = Member.validateSignUp(input);
        const key = clean.username.toLowerCase();
        const [seed, accounts] = [await loadSeed(), readAccounts()];
        if (usernameTaken(key, accounts, seed)) throw storeError(409, "That username is taken.", "username");
        const number = DEMO_MEMBERS + Object.keys(accounts).length + 1;
        const profile = {
          id: number,
          username: clean.username,
          display_name: clean.display_name,
          card_style: clean.card_style,
          avatar: clean.avatar,
          member_no: String(number).padStart(4, "0"),
          since: Member.sinceOf(now()),
          favourite_genres: [],
          ratings: [],
          password_hash: await passwordHash(key, clean.password),
        };
        accounts[key] = profile;
        writeAccounts(accounts);
        return mockStart("account", key, profile);
      },

      async signIn(input) {
        const { username, password } = checkSignIn(input);
        const key = username.toLowerCase();
        const profile = readAccounts()[key];
        if (!profile || profile.password_hash !== (await passwordHash(key, password))) {
          throw storeError(401, "Wrong username or password.");
        }
        return mockStart("account", key, profile);
      },

      async signOut() {
        // A demo session kept its own copy of the seed: dropping the session drops the changes.
        writeMockSession(null);
        emit(null);
      },

      async me() {
        const found = mockProfile();
        const member = found ? meOf(found.profile) : null;
        emit(member);
        return member;
      },

      async updateCard(changes) {
        const { profile, save } = needMock();
        const updated = Object.assign({}, profile, Member.validateCard(changes));
        save(updated);
        const member = meOf(updated);
        emit(member);
        return member;
      },

      async ratings() {
        const { profile } = needMock();
        return (profile.ratings || []).map(normaliseRating);
      },

      // movie (optional): what the page knows of the film (title, year, genres, poster_url).
      async rate(movieId, value, movie) {
        const id = Member.validateMovieId(movieId);
        const rating = Member.validateRating(value);
        const { profile, save } = needMock();
        const info = movie || {};
        const old = (profile.ratings || []).find((r) => r.movie_id === id) || {};
        const entry = normaliseRating(
          Object.assign({}, old, {
            movie_id: id,
            rating,
            title: info.title || old.title,
            year: info.year != null ? info.year : old.year,
            genres: info.genres || old.genres,
            poster_url: info.poster_url || old.poster_url,
            rated_at: now().toISOString(),
          })
        );
        const ratings = (profile.ratings || []).filter((r) => r.movie_id !== id).concat(entry);
        save(Object.assign({}, profile, { ratings }));
        return entry;
      },

      async unrate(movieId) {
        const id = Member.validateMovieId(movieId);
        const { profile, save } = needMock();
        save(Object.assign({}, profile, { ratings: (profile.ratings || []).filter((r) => r.movie_id !== id) }));
        return null;
      },

      async setGenres(genres) {
        const { profile, save } = needMock();
        const favourite_genres = cleanGenres(genres);
        save(Object.assign({}, profile, { favourite_genres }));
        return favourite_genres.slice();
      },

      async onboardingMovies(input) {
        return onboardingFallback(onboardingInput(input));
      },

      async movieDetails(movieId, hint) {
        return detailsFallback(Member.validateMovieId(movieId), hint);
      },

      async recommend(input) {
        const body = recommendBody(input);
        const found = (input && input.guest) || !mockProfile() ? null : mockProfile(); // guest: true asks as a guest
        if (found && (found.profile.ratings || []).length) {
          body.ratings = found.profile.ratings.map((r) => ({ movie_id: r.movie_id, rating: r.rating }));
        }
        return request("POST", "/recommend", body, false);
      },
    };

    // ---------- public ----------

    /** The signed-in member as far as the session knows (no request), or null. */
    function current() {
      if (mode === "mock") {
        const found = mockProfile();
        return found ? meOf(found.profile) : null;
      }
      const saved = session.get();
      return saved ? normaliseMe(saved.user) : null;
    }

    /** Reads the session again and tells the listeners if the member changed. */
    function refresh() {
      const member = current();
      emit(member);
      return member;
    }

    const methods = mode === "mock" ? mock : api;
    const store = Object.assign({ mode, current, refresh, onChange, similar }, methods);
    lastKey = cardKey(current());
    return store;
  }

  const helpers = {
    MODES,
    MOCK_SESSION_KEY,
    MOCK_ACCOUNTS_KEY,
    createStore,
    normaliseMe,
    normaliseRating,
    normaliseDemo,
    readErrorDetail,
    sha256Hex,
  };

  if (isNode) {
    module.exports = helpers;
    return;
  }

  // ---------- browser ----------

  // The seed is next to this script's folder: web/demo/team_seed.json (also from web/dev/).
  let seedUrl = "demo/team_seed.json";
  try {
    if (document.currentScript && document.currentScript.src) {
      seedUrl = new URL("../demo/team_seed.json", document.currentScript.src).href;
    }
  } catch (e) {
    /* keep the relative address */
  }

  const config = root.DiscoConfig || {};
  const search = root.location ? root.location.search : "";
  const store = createStore({
    mode: config.store === "mock" ? "mock" : "api",
    apiBase: (new URLSearchParams(search).get("api") || "").replace(/\/$/, ""),
    seedUrl,
  });

  root.DiscoStore = Object.assign(store, helpers);

  // The member's room on the page (guests keep the saved room).
  if (root.DiscoTheme && typeof root.DiscoTheme.setMember === "function") {
    root.DiscoTheme.setMember(store.current());
    store.onChange((member) => root.DiscoTheme.setMember(member));
  }

  // Signed in or out in another tab (or by an older page script): follow it.
  if (root.addEventListener) {
    root.addEventListener("storage", (event) => {
      if (!event.key || event.key === Session.SESSION_KEY) store.refresh();
    });
  }
})(typeof window !== "undefined" ? window : globalThis);
