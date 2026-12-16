/*
 * Member helpers of Videoclub Disco Loco (01_DESIGN.md §4, §5).
 *
 * Pure logic, no DOM and no fetch:
 *   tasteOf(ratings, moviesById)  the "Taste" field of the member card
 *   formatSince("2026-12")        "Dec 2026"
 *   displayNameOf(member)         the display name, or the username
 *   validateSignUp / validateCard / validateRating
 *                                 the same rules as Dídac's API; they throw
 *                                 { status: 422, detail, field } like the store
 *
 * Works in the browser as window.DiscoMember and in Node with require() for the tests.
 */
(function (root) {
  "use strict";

  const Rooms =
    typeof module !== "undefined" && module.exports ? require("./rooms.js") : root.DiscoRooms;

  /** The 13 avatars (§4), in the order of the picker. */
  const AVATARS = Object.freeze([
    "clapperboard",
    "popcorn",
    "vhs",
    "3d-glasses",
    "cat",
    "fox",
    "owl",
    "frog",
    "mushroom",
    "moon",
    "sunflower",
    "tulip",
    "rain-cloud",
  ]);
  const DEFAULT_AVATAR = "popcorn";
  const DEFAULT_ROOM = "walnut";
  const STILL_DECIDING = "still deciding";
  const IGNORED_GENRES = ["IMAX", "(no genres listed)"];
  const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  /** A known avatar id, or "popcorn". */
  function cleanAvatar(id) {
    const key = String(id == null ? "" : id).trim().toLowerCase();
    return AVATARS.includes(key) ? key : DEFAULT_AVATAR;
  }

  /** A known room id (ready or not), or "walnut". The theme decides later what is shown. */
  function cleanRoom(id) {
    const key = String(id == null ? "" : id).trim().toLowerCase();
    return Rooms.ROOMS.some((room) => room.id === key) ? key : DEFAULT_ROOM;
  }

  // Genres of one rating: its own list, or the one in the lookup (object, Map or function).
  function genresOf(rating, moviesById) {
    if (Array.isArray(rating.genres) && rating.genres.length) return rating.genres;
    if (!moviesById) return [];
    let movie = null;
    if (typeof moviesById === "function") movie = moviesById(rating.movie_id);
    else if (typeof moviesById.get === "function") movie = moviesById.get(rating.movie_id);
    else movie = moviesById[rating.movie_id];
    return movie && Array.isArray(movie.genres) ? movie.genres : [];
  }

  /**
   * "Drama · Comedy": the two most frequent genres among the ratings of 4 or more
   * (IMAX and "(no genres listed)" ignored, ties in alphabetical order).
   * "still deciding" when there is no such rating or no genre is known.
   */
  function tasteOf(ratings, moviesById) {
    const counts = new Map();
    (Array.isArray(ratings) ? ratings : []).forEach((rating) => {
      if (!rating || !(Number(rating.rating) >= 4)) return;
      genresOf(rating, moviesById).forEach((genre) => {
        if (IGNORED_GENRES.includes(genre)) return;
        counts.set(genre, (counts.get(genre) || 0) + 1);
      });
    });
    if (!counts.size) return STILL_DECIDING;
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .slice(0, 2)
      .map(([genre]) => genre)
      .join(" · ");
  }

  /** "2026-12" -> "Dec 2026". Anything else -> "". */
  function formatSince(value) {
    const match = /^(\d{4})-(\d{2})/.exec(String(value || ""));
    if (!match) return "";
    const month = Number(match[2]);
    if (month < 1 || month > 12) return "";
    return `${MONTHS[month - 1]} ${match[1]}`;
  }

  /** "2026-12" for a date (the "since" of a new member). */
  function sinceOf(date) {
    const d = date instanceof Date ? date : new Date(date);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }

  /** The name on the card: the display name, or the username when there is none. */
  function displayNameOf(member) {
    if (!member) return "";
    const name = String(member.display_name || "").trim();
    return name || String(member.username || "").trim();
  }

  function invalid(field, detail) {
    return { status: 422, detail, field };
  }

  // Display name: optional, trimmed, at most 20 characters. Empty -> null.
  function cleanDisplayName(value) {
    if (value == null) return null;
    const name = String(value).trim();
    if (!name) return null;
    if (name.length > 20) throw invalid("display_name", "Name on card must be at most 20 characters.");
    return name;
  }

  /**
   * Checks the sign-up form like the API does. Returns the clean values, or
   * throws { status: 422, detail, field }. An unknown room gives Walnut and an
   * unknown avatar gives Popcorn (no error).
   */
  function validateSignUp(input) {
    const data = input || {};
    const username = String(data.username == null ? "" : data.username).trim();
    if (!USERNAME_RE.test(username)) {
      throw invalid("username", "Username must be 3 to 20 characters: letters, numbers and _.");
    }
    const password = String(data.password == null ? "" : data.password);
    if (password.length < 8) throw invalid("password", "Password must be at least 8 characters long.");
    return {
      username,
      password,
      display_name: cleanDisplayName(data.display_name),
      card_style: cleanRoom(data.card_style),
      avatar: cleanAvatar(data.avatar),
    };
  }

  /** Checks a card change: only the fields that are sent come back. */
  function validateCard(input) {
    const data = input || {};
    const out = {};
    if ("display_name" in data) out.display_name = cleanDisplayName(data.display_name);
    if (data.card_style != null) out.card_style = cleanRoom(data.card_style);
    if (data.avatar != null) out.avatar = cleanAvatar(data.avatar);
    return out;
  }

  /** A rating from 0.5 to 5 in steps of 0.5, as a number; else throws 422. */
  function validateRating(value) {
    const asked = typeof value === "string" && value.trim() ? Number(value) : value;
    const rating = typeof asked === "number" ? asked : Number.NaN;
    if (!Number.isFinite(rating) || rating < 0.5 || rating > 5 || !Number.isInteger(rating * 2)) {
      throw invalid("rating", "Rating must be between 0.5 and 5 in steps of 0.5.");
    }
    return rating;
  }

  /** A movie id: a whole number from 1. Else throws 422. */
  function validateMovieId(value) {
    const id = Number(value);
    if (!Number.isInteger(id) || id < 1) throw invalid("movie_id", "Unknown movie.");
    return id;
  }

  const api = {
    AVATARS,
    DEFAULT_AVATAR,
    DEFAULT_ROOM,
    STILL_DECIDING,
    cleanAvatar,
    cleanRoom,
    tasteOf,
    formatSince,
    sinceOf,
    displayNameOf,
    validateSignUp,
    validateCard,
    validateRating,
    validateMovieId,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DiscoMember = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
