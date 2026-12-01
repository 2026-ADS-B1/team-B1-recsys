/*
 * Page logic of the web app, without any HTML.
 *
 * Small functions that turn the user's choices into a request and the API
 * answer into what the page shows. They are kept apart from the page code
 * (app.js) so they can be tested with `node --test web/tests/*.test.js`.
 *
 * Works in the browser (as window.RecsysLogic) and in Node (module.exports).
 */
(function (root) {
  "use strict";

  /** How long the page waits for the API before saying it is too slow. */
  const TIMEOUT_MS = 5000;

  /** Year written in the title, e.g. "Toy Story (1995)" -> 1995. null if there is none. */
  function parseYear(title) {
    const match = /\((\d{4})\)\s*$/.exec(String(title || ""));
    return match ? Number(match[1]) : null;
  }

  /** Title without the year at the end, e.g. "Toy Story (1995)" -> "Toy Story". */
  function cleanTitle(title) {
    return String(title || "").replace(/\s*\(\d{4}\)\s*$/, "").trim();
  }

  /**
   * Body of POST /recommend from the choices in the form.
   * A guest sends no user_id; only one of genre or mood is sent.
   */
  function buildPayload({ isGuest, userId, filterType, genre, mood }) {
    const payload = {};
    if (!isGuest && userId !== null && userId !== undefined && userId !== "") {
      payload.user_id = Number(userId);
    }
    if (filterType === "genre" && genre) {
      payload.genre = genre;
    } else if (filterType === "mood" && mood) {
      payload.mood = mood;
    }
    return payload;
  }

  /** A user ID is valid when it is a whole number of 1 or more. */
  function isValidUserId(value) {
    const n = Number(value);
    return value !== "" && Number.isInteger(n) && n >= 1;
  }

  /** Score with two decimals, or "–" when there is none. */
  function formatScore(score) {
    return typeof score === "number" && Number.isFinite(score) ? score.toFixed(2) : "–";
  }

  /** What each movie card shows, in the order received from the API. */
  function toCards(data) {
    const recommendations = (data && data.recommendations) || [];
    return recommendations.map((rec) => ({
      rank: rec.rank,
      movieId: rec.movie_id,
      title: cleanTitle(rec.title),
      year: parseYear(rec.title),
      genres: Array.isArray(rec.genres) ? rec.genres : [],
      score: formatScore(rec.score),
      badge: badgeFor(rec.source),
    }));
  }

  /**
   * Badge of a recommendation: "personal" when it comes from the personalized
   * model in use, "popular" when it comes from the popularity fallback
   * (field `source` of each recommendation, API task #129).
   */
  function badgeFor(source) {
    return source === "personal"
      ? { kind: "personal", label: "🎯 Personal" }
      : { kind: "popular", label: "⭐ Popular" };
  }

  /** Text that says which model is in use (fields model_name / model_version of the answer). */
  function modelText(data) {
    if (!data || !data.model_name) return "";
    const version = data.model_version ? ` (version ${data.model_version})` : "";
    return `Model in use: ${data.model_name}${version}`;
  }

  /**
   * Friendly message for an error answer of the API.
   * kind: "unknown_user" (offer to continue as guest), "bad_choice" or "server".
   */
  function errorForStatus(status, detail, userId) {
    if (status === 404) {
      return {
        kind: "unknown_user",
        message: `We couldn't find user ID ${userId} in our system. Would you like to continue as a guest to get our top picks for tonight?`,
      };
    }
    if (status === 422) {
      return {
        kind: "bad_choice",
        message: detail
          ? `That choice doesn't work: ${detail}`
          : "That choice doesn't work. Please check the genre or mood you selected.",
      };
    }
    return {
      kind: "server",
      message: `The recommendation service returned an unexpected error (${status}). Please try again later.`,
    };
  }

  /** Friendly message when the API could not be reached at all. */
  function errorForNetwork(isTimeout) {
    if (isTimeout) {
      return {
        kind: "timeout",
        message: "⏳ The recommendation service is taking too long to respond. Please try again in a few moments.",
      };
    }
    return {
      kind: "unavailable",
      message: "🔌 The recommendation service is not available right now. Please make sure it is running (uvicorn api.main:app) and try again.",
    };
  }

  /** Text above the results: who asked and with which filter. */
  function summaryText({ isGuest, userId, filterType, genre, mood }) {
    const who = isGuest ? "Guest" : `User ${userId}`;
    let filter = "No filter";
    if (filterType === "genre" && genre) filter = `Genre: ${genre}`;
    if (filterType === "mood" && mood) filter = `Mood: ${mood.charAt(0).toUpperCase()}${mood.slice(1)}`;
    return `${who} · ${filter}`;
  }

  // ---------- catalogue page (GET /movies, API task #142) ----------

  /** Movies per page in the catalogue. */
  const CATALOGUE_PAGE_SIZE = 20;

  /** Address of GET /movies for one page of the catalogue. */
  function catalogueUrl({ page = 1, pageSize = CATALOGUE_PAGE_SIZE } = {}) {
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("page_size", String(pageSize));
    return `/movies?${params.toString()}`;
  }

  /**
   * What each catalogue row shows, in the order received from the API
   * (the API orders the movies by number of ratings, most rated first).
   */
  function toMovieRows(data) {
    const movies = (data && data.movies) || [];
    return movies.map((movie) => ({
      movieId: movie.movie_id,
      title: cleanTitle(movie.title),
      year: Number.isInteger(movie.year) ? movie.year : parseYear(movie.title),
      genres: Array.isArray(movie.genres) ? movie.genres : [],
    }));
  }

  /** Text above the catalogue, e.g. "Showing 20 of 87,585 movies". */
  function catalogueSummary(data, shown) {
    const total = data && Number.isInteger(data.total) ? data.total : shown;
    return `Showing ${shown.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} movies`;
  }

  /** Friendly message when the catalogue could not be loaded. */
  function catalogueError(isTimeout) {
    if (isTimeout) {
      return "⏳ The catalogue is taking too long to load. Please try again in a few moments.";
    }
    return "🔌 The movie catalogue is not available right now. Please make sure the API is running (uvicorn api.main:app) and try again.";
  }

  const api = {
    TIMEOUT_MS,
    parseYear,
    cleanTitle,
    buildPayload,
    isValidUserId,
    formatScore,
    toCards,
    badgeFor,
    modelText,
    errorForStatus,
    errorForNetwork,
    summaryText,
    CATALOGUE_PAGE_SIZE,
    catalogueUrl,
    toMovieRows,
    catalogueSummary,
    catalogueError,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.RecsysLogic = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
