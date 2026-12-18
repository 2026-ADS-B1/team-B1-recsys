/*
 * Your shelf (shelf.html) without any HTML (01_DESIGN.md §8).
 *
 * Small functions that turn the filters into the request for DiscoStore.recommend
 * and the answer of POST /recommend into the shelves the page shows. Kept apart
 * from shelf.js so they can be tested with `node --test web/tests/*.test.js`.
 *
 * Works in the browser as window.DiscoShelfLogic (needs js/logic.js first) and in
 * Node with require().
 */
(function (root) {
  "use strict";

  const L = typeof module !== "undefined" && module.exports ? require("./logic.js") : root.RecsysLogic;

  /** How many films the shelf asks for: 10 staff picks + 10 more (the model is evaluated at k = 10, NDCG@10). */
  const SHELF_SIZE = 20;
  const PICKS = 10;

  /** The 6 moods of the API (GET /moods), in the order of the pills. */
  const MOODS = ["relaxed", "adventurous", "romantic", "thrilling", "scary", "thoughtful"];

  const TITLES = {
    picks: "Staff picks for you",
    more: "Also worth a look",
    popular: "Popular tonight",
    // Below the card target (or with nothing liked yet) the films are the popular ones. The plaque only says
    // "Popular tonight"; the explanation goes in the bar (a plaque is small and must never overflow).
    popularMember: "Popular tonight",
  };

  /** The longer explanation next to the plaque of a member whose card is not full yet. */
  const POPULAR_NOTE = "Your picks will appear as you rate.";

  const BANNER_LINK = "finish your card";

  const GUEST_SIGN = "Popular tonight. Become a member to get your own staff picks.";

  /**
   * Input of DiscoStore.recommend for the shelf: n = 20 plus the mood or the
   * genre (never both: a mood wins). Members and guests send the same: the
   * store adds the member's ratings itself (token or mock ratings).
   */
  function shelfRequest({ member = null, mood = "", genre = "" } = {}) {
    void member; // same request for everybody; kept so the page passes what it knows
    const request = { n: SHELF_SIZE };
    if (mood) request.mood = String(mood);
    else if (genre) request.genre = String(genre);
    return request;
  }

  /**
   * The filters after choosing one: a mood clears the genre and a genre clears
   * the mood. Choosing the active mood again (or an empty value) clears it.
   * kind: "mood" | "genre" | anything else (clears both).
   */
  function chooseFilter(current, kind, value) {
    const now = current || {};
    const text = String(value || "");
    if (kind === "mood") return { mood: text && text !== now.mood ? text : "", genre: "" };
    if (kind === "genre") return { mood: "", genre: text };
    return { mood: "", genre: "" };
  }

  /** Text of the active filter chip, e.g. "Mood: relaxed" or "Genre: Comedy" ("" when none). */
  function filterChipText({ mood = "", genre = "" } = {}) {
    if (mood) return `Mood: ${mood}`;
    if (genre) return `Genre: ${genre}`;
    return "";
  }

  /**
   * The mood pills from the answer of GET /moods ({moods: {relaxed: [...], ...}}):
   * our order first, then any new mood of the API. No answer: the 6 known moods.
   */
  function moodList(data) {
    const keys = data && data.moods && typeof data.moods === "object" ? Object.keys(data.moods) : [];
    if (!keys.length) return MOODS.slice();
    return MOODS.filter((m) => keys.includes(m)).concat(keys.filter((k) => !MOODS.includes(k)));
  }

  /**
   * One film of the answer of POST /recommend as the shelf uses it (same field
   * names as GET /movies, so the DVD overlay of PR07 gets one shape).
   */
  function toShelfMovie(rec) {
    const raw = rec || {};
    const because =
      raw.because && raw.because.title
        ? { movie_id: raw.because.movie_id, title: L.cleanTitle(raw.because.title) }
        : null;
    return {
      movie_id: raw.movie_id,
      rank: raw.rank,
      title: L.cleanTitle(raw.title),
      year: Number.isInteger(raw.year) ? raw.year : L.parseYear(raw.title),
      genres: Array.isArray(raw.genres) ? raw.genres.slice() : [],
      poster_url: L.posterUrlOf(raw.poster_url),
      mean_rating: typeof raw.mean_rating === "number" ? raw.mean_rating : null,
      n_ratings: typeof raw.n_ratings === "number" ? raw.n_ratings : null,
      source: raw.source === "personal" ? "personal" : "popular",
      because,
    };
  }

  /**
   * The shelves of the page from the answer of POST /recommend.
   * Member: "Staff picks for you" (first 10) and "Also worth a look" (next 10).
   * Guest: one shelf "Popular tonight". Empty shelves are left out.
   */
  function shelvesFor(data, member) {
    const recs = data && Array.isArray(data.recommendations) ? data.recommendations : [];
    const movies = recs.slice(0, SHELF_SIZE).map(toShelfMovie);
    const likedCount = recs.filter((rec) => rec && rec.source === "personal").length;
    const titles = shelfTitles({ member, likedCount });
    const shelves = member && titles.personal
      ? [
          { id: "picks", title: TITLES.picks, movies: movies.slice(0, PICKS) },
          { id: "more", title: TITLES.more, movies: movies.slice(PICKS) },
        ]
      : [{ id: "popular", title: titles.picks, note: titles.note || "", movies }];
    return shelves.filter((shelf) => shelf.movies.length > 0);
  }

  /**
   * The titles of the shelf. Only a member with a full card and at least one liked
   * film gets "Staff picks for you"; below the card target (#193) or with 0 liked
   * films the films are the popular ones and the title says so.
   * likedCount: films of the answer of /recommend that are personal (source "personal").
   * Returns {personal, subtitle, picks, more}.
   */
  function shelfTitles({ member = null, likedCount = 0 } = {}) {
    if (!member) return { personal: false, subtitle: TITLES.popular, picks: TITLES.popular, more: "" };
    if (stampsToGo(member) > 0 || !(likedCount > 0)) {
      return { personal: false, subtitle: TITLES.popular, picks: TITLES.popularMember, more: "", note: POPULAR_NOTE };
    }
    return { personal: true, subtitle: subtitleFor(member), picks: TITLES.picks, more: TITLES.more };
  }

  /** The line under the header: "Curated for Carla" (member) or "Popular tonight" (guest). */
  function subtitleFor(member) {
    if (!member) return TITLES.popular;
    const name = String(member.display_name || member.username || "").trim();
    return name ? `Curated for ${name}` : "Curated for you";
  }

  /** How many stamps (ratings) a member still needs to finish the card (0 for a guest). */
  function stampsToGo(member) {
    if (!member) return 0;
    const target = Number(member.onboarding_target) > 0 ? Number(member.onboarding_target) : 10;
    const done = Number(member.n_ratings) > 0 ? Number(member.n_ratings) : 0;
    return Math.max(0, target - done);
  }

  /** Banner text, e.g. "3 stamps to go" / "1 stamp to go" ("" when the card is full). */
  function stampsText(toGo) {
    if (!(toGo > 0)) return "";
    return `${toGo} ${toGo === 1 ? "stamp" : "stamps"} to go`;
  }

  /** The text of the banner: "7 stamps to go — finish your card" ("" when the card is full). */
  function bannerText(toGo) {
    const text = stampsText(toGo);
    return text ? `${text} — ${BANNER_LINK}` : "";
  }

  const api = {
    BANNER_LINK,
    POPULAR_NOTE,
    SHELF_SIZE,
    PICKS,
    MOODS,
    TITLES,
    GUEST_SIGN,
    shelfRequest,
    chooseFilter,
    filterChipText,
    moodList,
    toShelfMovie,
    shelvesFor,
    subtitleFor,
    stampsToGo,
    stampsText,
    bannerText,
    shelfTitles,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DiscoShelfLogic = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
