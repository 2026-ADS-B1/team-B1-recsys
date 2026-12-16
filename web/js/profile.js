/*
 * Logic for the My profile page (US6.6 / #190), kept free of DOM calls
 * so it can be tested with `node --test web/tests/*.test.js`.
 */
(function (root) {
  "use strict";

  const SESSION_KEY = "recsys.session";
  const STAR_VALUES = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];

  function defaultStorage() {
    try {
      if (typeof localStorage !== "undefined") return localStorage;
    } catch (e) {
      return null;
    }
    return null;
  }

  /** Read the active { token, user } session, or null for guests. */
  function getSession(storage) {
    const store = storage !== undefined ? storage : defaultStorage();
    if (!store) return null;
    try {
      const raw = store.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.token !== "string" || !parsed.token || !parsed.user) {
        return null;
      }
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function authHeaders(session) {
    if (!session || !session.token) return {};
    return { Authorization: `Bearer ${session.token}` };
  }

  function isValidRating(value) {
    return STAR_VALUES.includes(Number(value));
  }

  function formatRating(value) {
    const n = Number(value);
    return Number.isFinite(n) ? `★ ${n.toFixed(1)} / 5` : "–";
  }

  /** Add or remove a genre from the selected list without mutating the input array. */
  function toggleGenre(selected, genre) {
    const list = Array.isArray(selected) ? selected : [];
    return list.includes(genre) ? list.filter((g) => g !== genre) : [...list, genre];
  }

  function cleanTitle(title) {
    return String(title || "").replace(/\s*\(\d{4}\)\s*$/, "").trim();
  }

  function parseYear(title) {
    const match = /\((\d{4})\)\s*$/.exec(String(title || ""));
    return match ? Number(match[1]) : null;
  }

  function posterUrlOf(value) {
    return typeof value === "string" && /^https?:\/\//.test(value.trim()) ? value.trim() : null;
  }

  /** Normalize the payload from GET /me/ratings into display items. */
  function toProfileRatings(data) {
    const rows = (data && data.ratings) || [];
    return rows.map((r) => ({
      movieId: r.movie_id,
      rating: Number(r.rating),
      title: cleanTitle(r.title),
      year: Number.isInteger(r.year) ? r.year : parseYear(r.title),
      genres: Array.isArray(r.genres) ? r.genres : [],
      posterUrl: posterUrlOf(r.poster_url),
    }));
  }

  function ratingsSummaryText(count) {
    if (!Number.isInteger(count) || count <= 0) return "You haven't rated any movies yet.";
    return count === 1 ? "1 movie rated" : `${count.toLocaleString("en-US")} movies rated`;
  }

  function profileErrorMessage(status, detail) {
    if (status === 401) {
      return "Please create an account or sign in to view and edit your profile.";
    }
    if (status === 404) {
      return detail || "That movie could not be found in the catalogue.";
    }
    if (status === 422) {
      return detail || "Please choose a valid rating (0.5 to 5) or genre.";
    }
    return detail || "Something went wrong. Please try again.";
  }

  const api = {
    SESSION_KEY,
    STAR_VALUES,
    getSession,
    authHeaders,
    isValidRating,
    formatRating,
    toggleGenre,
    toProfileRatings,
    ratingsSummaryText,
    profileErrorMessage,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.RecsysProfile = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
