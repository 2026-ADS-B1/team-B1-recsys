/*
 * Your films (films.html) without any HTML (01_DESIGN.md §12, US6.10 #250).
 *
 *   filmsRated(ratings)               how many films the member rated
 *   average(ratings)                  mean of the ratings, or null
 *   spread(ratings)                   [{ value, count }] for 0.5, 1, … 5
 *   kindness(ratings, moviesById)     { diff, text }: your rating minus the shop's
 *                                     mean_rating, over the films with a known mean
 *   hoursOfCinema(ratings, moviesById)  sum of runtime_min / 60, one decimal
 *   filmsSummary(ratings)             "16 films · average 4.5★"
 *   toFilms(ratings, moviesById)      one shape for the boxes, the rows and the DVD
 *   filterFilms(films, { filter, genre })  "all" | "favourites" (4★+) | "genre"
 *   sortFilms(films, order)           "recent" | "rating" | "title"
 *   genresOf(films)                   the genres of these films, A to Z
 *   mapLimit(items, limit, task)      runs task on every item, at most `limit` at a time
 *
 * moviesById: a Map (or plain object) of movie_id -> the film details.
 * Nothing here changes its input.
 *
 * Works in the browser as window.DiscoStats (needs js/logic.js first) and in Node.
 */
(function (root) {
  "use strict";

  const L = typeof module !== "undefined" && module.exports ? require("./logic.js") : root.RecsysLogic;

  const VALUES = Object.freeze([0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]);
  const FAVOURITE_MIN = 4;
  const AGREE_UNDER = 0.1;
  const HIDDEN_GENRES = ["IMAX", "(no genres listed)"];

  function listOf(ratings) {
    return (Array.isArray(ratings) ? ratings : []).filter((r) => r && Number.isFinite(r.rating));
  }

  function movieOf(moviesById, id) {
    if (!moviesById) return null;
    const movie = typeof moviesById.get === "function" ? moviesById.get(id) : moviesById[id];
    return movie || null;
  }

  function filmsRated(ratings) {
    return listOf(ratings).length;
  }

  function average(ratings) {
    const list = listOf(ratings);
    if (!list.length) return null;
    return list.reduce((sum, r) => sum + r.rating, 0) / list.length;
  }

  function spread(ratings) {
    const list = listOf(ratings);
    return VALUES.map((value) => ({ value, count: list.filter((r) => r.rating === value).length }));
  }

  function kindness(ratings, moviesById) {
    const diffs = [];
    listOf(ratings).forEach((r) => {
      const movie = movieOf(moviesById, r.movie_id);
      const mean = movie && movie.mean_rating;
      if (Number.isFinite(mean) && mean > 0) diffs.push(r.rating - mean);
    });
    if (!diffs.length) return { diff: null, text: "Not enough films to compare yet" };
    // Rounded so that 4.5 - 4.4 counts as 0.1, not 0.0999999.
    const diff = Math.round((diffs.reduce((a, b) => a + b, 0) / diffs.length) * 1e6) / 1e6;
    if (Math.abs(diff) < AGREE_UNDER) return { diff, text: "You agree with the shop" };
    const word = diff > 0 ? "kinder" : "tougher";
    return { diff, text: `You are ${Math.abs(diff).toFixed(1)}★ ${word} than the shop` };
  }

  /** Films without a known runtime are skipped. */
  function hoursOfCinema(ratings, moviesById) {
    const minutes = listOf(ratings).reduce((sum, r) => {
      const movie = movieOf(moviesById, r.movie_id);
      const runtime = movie && movie.runtime_min;
      return Number.isFinite(runtime) && runtime > 0 ? sum + runtime : sum;
    }, 0);
    return Math.round(minutes / 6) / 10;
  }

  function filmsSummary(ratings) {
    const n = filmsRated(ratings);
    if (!n) return "0 films";
    return `${n.toLocaleString("en-US")} ${n === 1 ? "film" : "films"} · average ${average(ratings).toFixed(1)}★`;
  }

  /**
   * The films of the page, in the order of the ratings. The details fill what
   * GET /me/ratings does not say; my_rating is always the member's rating.
   */
  function toFilms(ratings, moviesById) {
    return listOf(ratings).map((r) => {
      const known = { movie_id: r.movie_id, title: r.title, year: r.year, genres: r.genres, poster_url: r.poster_url };
      const film = L.mergeDetails(known, movieOf(moviesById, r.movie_id));
      film.movie_id = r.movie_id;
      film.genres = Array.isArray(film.genres) ? film.genres.slice() : [];
      film.my_rating = r.rating;
      film.rated_at = r.rated_at || null;
      return film;
    });
  }

  function filterFilms(films, options) {
    const { filter = "all", genre = "" } = options || {};
    const list = Array.isArray(films) ? films.slice() : [];
    if (filter === "favourites") return list.filter((f) => f.my_rating >= FAVOURITE_MIN);
    if (filter === "genre" && genre) return list.filter((f) => (f.genres || []).includes(genre));
    return list;
  }

  const byTitle = (a, b) => String(a.title || "").localeCompare(String(b.title || ""), "en", { sensitivity: "base" });

  /**
   * "recent": newest rated_at first; films without it keep the order they came in
   * (GET /me/ratings already sends the most recent first).
   * "rating": highest first, then by title. "title": A to Z.
   */
  function sortFilms(films, order) {
    const list = Array.isArray(films) ? films.slice() : [];
    if (order === "rating") return list.sort((a, b) => b.my_rating - a.my_rating || byTitle(a, b));
    if (order === "title") return list.sort(byTitle);
    const when = (f) => String(f.rated_at || "");
    return list.sort((a, b) => (when(a) === when(b) ? 0 : when(a) < when(b) ? 1 : -1));
  }

  function genresOf(films) {
    const seen = new Set();
    (Array.isArray(films) ? films : []).forEach((f) => {
      (f.genres || []).forEach((genre) => {
        if (!HIDDEN_GENRES.includes(genre)) seen.add(genre);
      });
    });
    return Array.from(seen).sort();
  }

  /**
   * task(item) for every item, at most `limit` running at once. Resolves with the
   * results in the order of the items; a failed task gives null.
   */
  async function mapLimit(items, limit, task) {
    const list = Array.isArray(items) ? items : [];
    const results = new Array(list.length).fill(null);
    let next = 0;
    async function worker() {
      while (next < list.length) {
        const i = next;
        next += 1;
        try {
          results[i] = await task(list[i]);
        } catch (e) {
          results[i] = null;
        }
      }
    }
    const workers = Math.min(Math.max(1, limit || 1), list.length);
    await Promise.all(Array.from({ length: workers }, worker));
    return results;
  }

  const api = {
    VALUES,
    FAVOURITE_MIN,
    filmsRated,
    average,
    spread,
    kindness,
    hoursOfCinema,
    filmsSummary,
    toFilms,
    filterFilms,
    sortFilms,
    genresOf,
    mapLimit,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DiscoStats = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
