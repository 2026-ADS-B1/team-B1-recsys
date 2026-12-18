/*
 * The data side of the onboarding, shared by the 2D page (onboarding.js) and the New members corner of the 3D
 * shop (js/street3d-welcome.js). No DOM: the screens only draw what this keeps track of.
 *
 *   const session = DiscoOnboardingSession.create({ Store, apiBase, fetch })
 *   await session.start(member)       target, stamps so far, the ratings from before, the chosen genres
 *   await session.loadGenres()        the genres of GET /genres (for "Pick your aisles")
 *   await session.setGenres(list)     saves them (DiscoStore.setGenres)
 *   await session.takeFilm()          the next film to show: never shown, skipped or rated before (null: no more)
 *   session.skip(id)                  "I haven't seen it": the film never comes back
 *   session.rate(id, value)           the screen says a rating was saved (value null = removed):
 *                                     { before, now, added, complete } in stamps
 *   await session.search(text, signal, size) films of GET /movies?search= (12, or size) with my_rating filled in
 *   session.stampsNow()  session.isComplete()  session.canTakeMore()
 *   session.state                     the numbers (target, base, mine, shown, skipped, ...) for the screens
 *
 * The rules (stamps, next poster, search text) are in js/onboarding-logic.js. Every rating goes through js/stars.js
 * and js/store.js, never from here.
 *
 * Works in the browser as window.DiscoOnboardingSession and in Node with require() for the tests.
 */
(function (root) {
  "use strict";

  const O = typeof module !== "undefined" && module.exports ? require("./onboarding-logic.js") : root.DiscoOnboarding;
  const L = typeof module !== "undefined" && module.exports ? require("./logic.js") : root.RecsysLogic;
  const SEARCH_SIZE = 12;

  function create(options) {
    const { Store } = options;
    const apiBase = options.apiBase || "";
    const doFetch = options.fetch || (typeof fetch === "function" ? fetch.bind(root) : null);

    const state = {
      member: null,
      target: O.DEFAULT_TARGET,
      base: 0, // ratings the member had before this visit (they already stamp the card)
      seed: "",
      picked: [],
      allGenres: [],
      queue: [], // films from the store not on the screen yet
      shown: new Set(), // every film put on the screen, ever
      skipped: new Set(),
      mine: new Map(), // movie_id -> rating, all the member's ratings known here
      prior: new Set(), // films rated before this visit (they are already in `base`)
      exhausted: false,
    };

    const stampsNow = () => O.stampsFilled(state.base + O.newStamps(state.mine, state.prior), state.target);
    const isComplete = () => O.isComplete(stampsNow(), state.target);

    /** Reads who the member is and what they have rated; the stamps start from n_ratings. */
    async function start(member) {
      state.member = member;
      state.target = member.onboarding_target || O.DEFAULT_TARGET;
      state.picked = (member.favourite_genres || []).slice();
      state.seed = member.id != null ? member.id : member.username || "";
      state.base = member.n_ratings || 0;
      state.mine.clear();
      state.prior.clear();
      try {
        (await Store.ratings()).forEach((r) => {
          state.mine.set(r.movie_id, r.rating);
          state.prior.add(r.movie_id);
        });
      } catch (e) {
        /* without them the search cannot mark old ratings; the stamps still count from n_ratings */
      }
    }

    async function loadGenres() {
      if (!state.allGenres.length) {
        const res = await doFetch(`${apiBase}/genres`, { headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error(`/genres answered ${res.status}`);
        state.allGenres = L.filterableGenres((await res.json()).genres || []);
      }
      return state.allGenres;
    }

    async function setGenres(list) {
      state.member.favourite_genres = await Store.setGenres(list);
      return state.member.favourite_genres;
    }

    /** More films into the queue, never ones that are on the screen, skipped, rated or queued. */
    async function refill() {
      const exclude = new Set([...state.shown, ...state.skipped, ...state.mine.keys()]);
      state.queue.forEach((film) => exclude.add(film.movie_id));
      const films = await Store.onboardingMovies({ n: O.POSTERS_AT_ONCE, exclude: Array.from(exclude) });
      const fresh = films.filter((film) => film && !exclude.has(film.movie_id));
      if (!fresh.length) state.exhausted = true;
      state.queue.push(...fresh);
    }

    /** The next film to put on the screen, or null when the shop has no more. */
    async function takeFilm() {
      let film = O.nextPoster(state.queue, state.shown, state.skipped, state.mine);
      if (!film && !state.exhausted) {
        await refill();
        film = O.nextPoster(state.queue, state.shown, state.skipped, state.mine);
      }
      if (!film) return null;
      state.queue = state.queue.filter((f) => f.movie_id !== film.movie_id);
      state.shown.add(film.movie_id);
      return film;
    }

    function canTakeMore() {
      return !state.exhausted || Boolean(O.nextPoster(state.queue, state.shown, state.skipped, state.mine));
    }

    function skip(id) {
      state.skipped.add(id);
    }

    function rate(id, value) {
      const before = stampsNow();
      if (value === null) {
        state.mine.delete(id);
        if (state.prior.delete(id)) state.base = Math.max(0, state.base - 1); // an old rating is removed
      } else {
        state.mine.set(id, value);
      }
      const now = stampsNow();
      return { before, now, added: now > before, complete: O.isComplete(now, state.target) };
    }

    /** The films of a search with my_rating filled in. The caller decides what to do with an old answer. */
    async function search(text, signal, size) {
      const count = size || SEARCH_SIZE;
      const url = `${apiBase}/movies?search=${encodeURIComponent(text)}&order=most_rated&page_size=${count}`;
      const res = await doFetch(url, { headers: { Accept: "application/json" }, signal });
      if (!res.ok) throw new Error(`/movies answered ${res.status}`);
      const data = await res.json();
      return O.mergeRated(Array.isArray(data.movies) ? data.movies : [], state.mine).slice(0, count);
    }

    return { state, start, loadGenres, setGenres, takeFilm, canTakeMore, skip, rate, search, stampsNow, isComplete };
  }

  const api = { create, SEARCH_SIZE };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DiscoOnboardingSession = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
