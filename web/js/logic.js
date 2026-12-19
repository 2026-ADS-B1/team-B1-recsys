/*
 * Page logic of the web app, without any HTML.
 *
 * Small functions that turn the user's choices into a request and the API
 * answer into what the page shows. They are kept apart from the page code
 * so they can be tested with `node --test web/tests/*.test.js`.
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

  /**
   * Colour of the generated cover, by the movie's first genre (task #196).
   * A movie with no poster, or whose poster fails, shows this cover instead.
   */
  const GENRE_COLOURS = {
    Action: "#c0392b",
    Adventure: "#d35400",
    Animation: "#16a085",
    Children: "#27ae60",
    Comedy: "#f39c12",
    Crime: "#2c3e50",
    Documentary: "#7f8c8d",
    Drama: "#8e44ad",
    Fantasy: "#6c5ce7",
    "Film-Noir": "#34495e",
    Horror: "#4a0e0e",
    IMAX: "#2980b9",
    Musical: "#e84393",
    Mystery: "#3d3d6b",
    Romance: "#e17055",
    "Sci-Fi": "#0984e3",
    Thriller: "#636e72",
    War: "#5d6d3e",
    Western: "#a0522d",
  };
  const DEFAULT_COVER_COLOUR = "#4b5563";

  /** Poster address from the API, or null when there is none (only http/https addresses are used). */
  function posterUrlOf(value) {
    return typeof value === "string" && /^https?:\/\//.test(value.trim()) ? value.trim() : null;
  }

  /** What the generated cover shows: title, year (or "") and the colour of the first known genre. */
  function coverFor({ title, year, genres } = {}) {
    const known = (Array.isArray(genres) ? genres : []).find((g) => GENRE_COLOURS[g]);
    return {
      title: title || "Unknown title",
      year: Number.isInteger(year) ? String(year) : "",
      colour: known ? GENRE_COLOURS[known] : DEFAULT_COVER_COLOUR,
    };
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
      posterUrl: posterUrlOf(rec.poster_url),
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

  /**
   * Address of GET /movies for one page of the catalogue.
   * genres: keep movies with at least one of them (sent as genre=A&genre=B).
   */
  function catalogueUrl({
    page = 1, pageSize = CATALOGUE_PAGE_SIZE, genres = [], search = "", director = "", decade = "", order = "most_rated",
  } = {}) {
    const params = new URLSearchParams();
    const text = cleanSearch(search);
    if (text) params.set("search", text);
    genres.forEach((genre) => params.append("genre", genre));
    const name = cleanSearch(director);
    if (name) params.set("director", name);
    if (decade) params.set("decade", String(decade));
    if (order && order !== "most_rated") params.set("order", order); // most_rated is the API default
    params.set("page", String(page));
    params.set("page_size", String(pageSize));
    return `/movies?${params.toString()}`;
  }

  /** How long the page waits after the last key before searching (ms). */
  const SEARCH_DELAY_MS = 300;

  /** Search text as sent to the API: spaces at the ends removed ("  toy " -> "toy"). */
  function cleanSearch(text) {
    return String(text || "").trim();
  }

  /**
   * Genres shown as buttons in the catalogue: sorted, and without
   * "(no genres listed)", which MovieLens uses for movies with no genre.
   */
  function filterableGenres(genres) {
    return (genres || []).filter((g) => g && g !== "(no genres listed)").slice().sort();
  }

  /** Message when the catalogue has no movie for the search and genres chosen. */
  function noMoviesMessage({ search = "", genres = [], director = "", decade = "" } = {}) {
    const text = cleanSearch(search);
    const name = cleanSearch(director);
    if (name || decade) {
      const parts = [];
      if (text) parts.push(`"${text}"`);
      if (name) parts.push(`director "${name}"`);
      if (decade) parts.push(`the ${decade}s`);
      if (genres.length) parts.push(genres.join(", "));
      return `No movies found for ${parts.join(", ")}. Try other filters.`;
    }
    if (text && genres.length) return `No movies found for "${text}" in ${genres.join(", ")}. Try another title or other genres.`;
    if (text) return `No movies found for "${text}". Try another title.`;
    if (genres.length) return `No movies found in ${genres.join(", ")}. Try other genres.`;
    return "No movies found.";
  }

  /** Genres chosen after clicking one: added if it was not chosen, removed if it was. */
  function toggleGenre(chosen, genre) {
    return chosen.includes(genre) ? chosen.filter((g) => g !== genre) : [...chosen, genre];
  }

  /**
   * Paging of the answer of GET /movies: which page, how many pages, and if
   * there is a previous / next page. Always at least 1 page.
   */
  function pageInfo(data) {
    const page = data && Number.isInteger(data.page) ? data.page : 1;
    const size = data && Number.isInteger(data.page_size) && data.page_size > 0 ? data.page_size : CATALOGUE_PAGE_SIZE;
    const total = data && Number.isInteger(data.total) ? data.total : 0;
    const totalPages = Math.max(1, Math.ceil(total / size));
    return {
      page,
      totalPages,
      hasPrevious: page > 1,
      hasNext: page < totalPages,
      text: `Page ${page.toLocaleString("en-US")} of ${totalPages.toLocaleString("en-US")}`,
    };
  }

  // ---------- catalogue as aisles (01_DESIGN.md §10) ----------

  /** The aisle sign: "The whole shop", "Aisle · Sci-Fi" or "Aisle · Sci-Fi +2". */
  function aisleTitle(genres) {
    const list = Array.isArray(genres) ? genres : [];
    if (!list.length) return "The whole shop";
    return `Aisle · ${genreButtonText(list)}`;
  }

  /** Text of the genre dropdown button (the label "Genre" is above it): "All genres", "Sci-Fi" or "Sci-Fi +2". */
  function genreButtonText(genres) {
    const list = Array.isArray(genres) ? genres : [];
    if (!list.length) return "All genres";
    return list.length === 1 ? list[0] : `${list[0]} +${list.length - 1}`;
  }

  /** The pages text of the catalogue: "Shelf 1 of 211" (the same counting as pageInfo). */
  function shelfText(page, total, pageSize) {
    const info = pageInfo({ page, total, page_size: pageSize });
    return `Shelf ${info.page.toLocaleString("en-US")} of ${info.totalPages.toLocaleString("en-US")}`;
  }

  // ---------- "already seen" stickers ----------

  /** movie_id -> rating, from the answer of DiscoStore.ratings(). */
  function ratingsById(ratings) {
    const map = new Map();
    (Array.isArray(ratings) ? ratings : []).forEach((r) => {
      if (r && Number.isFinite(r.rating)) map.set(Number(r.movie_id), r.rating);
    });
    return map;
  }

  /** "Seen ★4.5" for a film the member rated, else "" (no sticker; guests have no ratings). */
  function seenSticker(ratings, movieId) {
    const rating = ratings ? ratings.get(Number(movieId)) : undefined;
    return Number.isFinite(rating) ? `Seen ★${rating}` : "";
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
      rating: ratingText(movie.mean_rating),
      ratingsCount: ratingsCountText(movie.n_ratings),
      posterUrl: posterUrlOf(movie.poster_url),
    }));
  }

  /** Average rating with one decimal, e.g. "★ 4.4 / 5", or "No ratings yet". */
  function ratingText(meanRating) {
    return typeof meanRating === "number" && Number.isFinite(meanRating)
      ? `★ ${meanRating.toFixed(1)} / 5`
      : "No ratings yet";
  }

  /** Number of ratings, e.g. "102,929 ratings" or "1 rating" (empty when there are none). */
  function ratingsCountText(count) {
    if (!Number.isInteger(count) || count <= 0) return "";
    return `${count.toLocaleString("en-US")} ${count === 1 ? "rating" : "ratings"}`;
  }

  /**
   * Text above the catalogue, e.g. "Showing 21–40 of 87,585 movies"
   * (or "Showing 2 of 2 movies" when everything fits in one page).
   */
  function catalogueSummary(data, shown) {
    const total = data && Number.isInteger(data.total) ? data.total : shown;
    const page = data && Number.isInteger(data.page) ? data.page : 1;
    const size = data && Number.isInteger(data.page_size) ? data.page_size : shown;
    const fmt = (n) => n.toLocaleString("en-US");
    if (page === 1 && shown === total) return `Showing ${fmt(shown)} of ${fmt(total)} movies`;
    const first = (page - 1) * size + 1;
    return `Showing ${fmt(first)}–${fmt(first + shown - 1)} of ${fmt(total)} movies`;
  }

  /** Friendly message when the catalogue could not be loaded. */
  function catalogueError(isTimeout) {
    if (isTimeout) {
      return "⏳ The catalogue is taking too long to load. Please try again in a few moments.";
    }
    return "🔌 The movie catalogue is not available right now. Please make sure the API is running (uvicorn api.main:app) and try again.";
  }

  // ---------- TOP sticker (01_DESIGN.md §8) ----------

  /** The TOP sticker needs a mean of at least 4.2 from at least 50 ratings. */
  const TOP_MIN_MEAN = 4.2;
  const TOP_MIN_RATINGS = 50;

  /**
   * True when a movie gets the TOP sticker: mean_rating >= 4.2 and n_ratings >= 50.
   * Movies without these fields (POST /recommend does not send them yet) get none.
   */
  function hasTopSticker(movie) {
    if (!movie) return false;
    const mean = movie.mean_rating;
    const count = movie.n_ratings;
    return (
      typeof mean === "number" && Number.isFinite(mean) && mean >= TOP_MIN_MEAN &&
      typeof count === "number" && Number.isFinite(count) && count >= TOP_MIN_RATINGS
    );
  }

  /** The mean on the sticker with one decimal, e.g. "4.4" ("" when there is none). */
  function stickerText(movie) {
    const mean = movie && movie.mean_rating;
    return typeof mean === "number" && Number.isFinite(mean) ? mean.toFixed(1) : "";
  }

  // ---------- DVD overlay (01_DESIGN.md §9) ----------

  /** "1 h 52 min", "45 min", "2 h"; null when the runtime is unknown. */
  function formatRuntime(min) {
    const total = typeof min === "number" && Number.isFinite(min) ? Math.round(min) : NaN;
    if (!(total > 0)) return null;
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    if (!hours) return `${minutes} min`;
    return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
  }

  /** YouTube search for the trailer: "<title> <year> trailer", URL-encoded. */
  function trailerUrl(title, year) {
    const words = [cleanTitle(title) || "movie"];
    if (Number.isInteger(year)) words.push(String(year));
    words.push("trailer");
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(words.join(" "))}`;
  }

  /**
   * The first sentence of a text (up to the first . ! or ? followed by a space or
   * the end). Very long sentences are cut at a word with "…". "" for no text.
   */
  function firstSentence(text, maxLength = 180) {
    const clean = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
    if (!clean) return "";
    const match = /^.+?[.!?](?=\s|$)/.exec(clean);
    const sentence = match ? match[0] : clean;
    if (sentence.length <= maxLength) return sentence;
    const cut = sentence.slice(0, maxLength);
    const space = cut.lastIndexOf(" ");
    return `${(space > maxLength / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "")}…`;
  }

  /** The index step places away in the list, going round at both ends (-1 for an empty list). */
  function neighbourIndex(list, index, step) {
    const count = Array.isArray(list) ? list.length : 0;
    if (!count) return -1;
    const from = Number.isInteger(index) && index >= 0 && index < count ? index : 0;
    const by = Number.isInteger(step) ? step : 0;
    return (((from + by) % count) + count) % count;
  }

  /** The movie with this id in an answer of GET /movies (the details fallback), or null. */
  function pickDetails(searchResult, movieId) {
    const id = Number(movieId);
    const movies = searchResult && Array.isArray(searchResult.movies) ? searchResult.movies : [];
    return movies.find((m) => m && Number(m.movie_id) === id) || null;
  }

  function isMissing(value) {
    return value == null || value === "" || (Array.isArray(value) && value.length === 0);
  }

  /**
   * What the overlay knows of a film: the list's data, with the gaps filled by
   * the details (GET /movies/{id}). A known value is never replaced by an empty
   * one; the title loses its "(Year)" and only http(s) posters are kept.
   */
  function mergeDetails(known, details) {
    const out = Object.assign({}, known || {});
    Object.entries(details || {}).forEach(([key, value]) => {
      if (isMissing(value) || !isMissing(out[key])) return;
      out[key] = value;
    });
    out.title = cleanTitle(out.title) || "Unknown title";
    if (!Number.isInteger(out.year)) out.year = parseYear((details && details.title) || (known && known.title));
    out.poster_url = posterUrlOf(out.poster_url);
    return out;
  }

  /** The facts line of the overlay: year, runtime, director (only what is known). */
  function factsOf(movie) {
    const m = movie || {};
    const facts = [];
    if (Number.isInteger(m.year)) facts.push(String(m.year));
    const runtime = formatRuntime(m.runtime_min);
    if (runtime) facts.push(runtime);
    if (typeof m.director === "string" && m.director.trim()) facts.push(m.director.trim());
    return facts;
  }

  /** A film of GET /movies/{id}/similar (or any movie row) as a DVD box movie. */
  function toBoxMovie(raw) {
    const r = raw || {};
    return {
      movie_id: r.movie_id,
      title: cleanTitle(r.title) || "Unknown title",
      year: Number.isInteger(r.year) ? r.year : parseYear(r.title),
      genres: Array.isArray(r.genres) ? r.genres.slice() : [],
      poster_url: posterUrlOf(r.poster_url),
      mean_rating: typeof r.mean_rating === "number" ? r.mean_rating : null,
      n_ratings: typeof r.n_ratings === "number" ? r.n_ratings : null,
      because: null,
    };
  }

  const api = {
    aisleTitle,
    genreButtonText,
    shelfText,
    ratingsById,
    seenSticker,
    TIMEOUT_MS,
    parseYear,
    cleanTitle,
    buildPayload,
    isValidUserId,
    formatScore,
    toCards,
    GENRE_COLOURS,
    DEFAULT_COVER_COLOUR,
    posterUrlOf,
    coverFor,
    badgeFor,
    modelText,
    errorForStatus,
    errorForNetwork,
    summaryText,
    CATALOGUE_PAGE_SIZE,
    catalogueUrl,
    SEARCH_DELAY_MS,
    cleanSearch,
    filterableGenres,
    noMoviesMessage,
    toggleGenre,
    pageInfo,
    toMovieRows,
    ratingText,
    ratingsCountText,
    catalogueSummary,
    catalogueError,
    TOP_MIN_MEAN,
    TOP_MIN_RATINGS,
    hasTopSticker,
    stickerText,
    formatRuntime,
    trailerUrl,
    firstSentence,
    neighbourIndex,
    pickDetails,
    mergeDetails,
    factsOf,
    toBoxMovie,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.RecsysLogic = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
