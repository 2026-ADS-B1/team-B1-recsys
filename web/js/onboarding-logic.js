/*
 * The pure rules of the onboarding (onboarding.html, 01_DESIGN.md §11, US6.12 #192).
 * No DOM and no fetch, so the Node tests cover them.
 *
 *   stampsFilled(nRatings, target)   how many of the boxes of the card are stamped
 *   isComplete(n, target)            the card is full
 *   nextPoster(queue, shown, skipped, rated)
 *                                    the first film of the queue that is not on the
 *                                    screen, not skipped and not rated yet (or null)
 *   stampRotation(index, seed)       a slight, always the same turn for a stamp (deg)
 *   stepFor(member)                  1 = pick the aisles, 2 = rate films
 *   progressText(n, target)          "7 of 10"
 *   cleanQuery(text)                 the search text without extra spaces
 *   shouldSearch(text)               true from 2 characters
 *   mergeRated(results, ratings)     search results with my_rating filled in
 *   newStamps(rated, prior)          ratings made on this visit (not the old ones)
 *   shouldSwapAfterRating(value)     the 3D corner replaces a rated film with the next one (not when a rating is removed)
 *   swapDelay(reducedMotion)         how long the rating stays on the box before it is swapped (ms)
 *   swapCandidate(pool, onShelf, rated)  the next film for the swap: not on the shelf, not rated (null: none left)
 *
 * Works in the browser as window.DiscoOnboarding and in Node with require().
 */
(function (root) {
  "use strict";

  const DEFAULT_TARGET = 10; // the API sends the real one as onboarding_target (params.yaml)
  const POSTERS_AT_ONCE = 12;
  const MAX_TURN = 8; // degrees, to each side
  const MIN_QUERY = 2; // characters before the search starts

  function targetOf(target) {
    return Number.isInteger(target) && target > 0 ? target : DEFAULT_TARGET;
  }

  /** Stamped boxes for n ratings: a whole number from 0 up to the target. */
  function stampsFilled(nRatings, target) {
    const max = targetOf(target);
    const n = Math.floor(Number(nRatings));
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(n, max);
  }

  /** True when every box is stamped. */
  function isComplete(n, target) {
    return stampsFilled(n, target) >= targetOf(target);
  }

  /** "7 of 10" */
  function progressText(n, target) {
    return `${stampsFilled(n, target)} of ${targetOf(target)}`;
  }

  function idSet(list) {
    if (list instanceof Set) return list;
    if (list instanceof Map) return new Set(list.keys());
    return new Set(Array.isArray(list) ? list : []);
  }

  /**
   * The next poster to show: the first film of the queue whose movie_id is not in
   * shown, skipped or rated (arrays, Sets or Maps of ids). A film is never shown
   * twice. Returns null when the queue has nothing left.
   */
  function nextPoster(queue, shown, skipped, rated) {
    const blocked = [idSet(shown), idSet(skipped), idSet(rated)];
    const list = Array.isArray(queue) ? queue : [];
    for (const film of list) {
      if (!film || film.movie_id == null) continue;
      if (!blocked.some((ids) => ids.has(film.movie_id))) return film;
    }
    return null;
  }

  /** A small whole-number hash of any seed (a member id or a name). */
  function hashOf(value) {
    const text = String(value == null ? "" : value);
    let h = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  /**
   * The turn of stamp number `index`, in degrees from -8 to 8 (never 0, so a stamp
   * always looks hand-made). The same index and seed always give the same angle.
   */
  function stampRotation(index, seed) {
    const h = hashOf(`${seed}:${index}`);
    const steps = MAX_TURN * 2; // 1..16 → -8..8 without 0
    const n = (h % steps) + 1;
    return n <= MAX_TURN ? n - (MAX_TURN + 1) : n - MAX_TURN;
  }

  /** Where a member starts: 1 if no genres are chosen yet, else 2. */
  function stepFor(member) {
    const genres = member && Array.isArray(member.favourite_genres) ? member.favourite_genres : [];
    return genres.length > 0 ? 2 : 1;
  }

  /** The search text: trimmed, with one space between words. */
  function cleanQuery(text) {
    return String(text == null ? "" : text).trim().replace(/\s+/g, " ");
  }

  /** The search starts at 2 characters. */
  function shouldSearch(text) {
    return cleanQuery(text).length >= MIN_QUERY;
  }

  /**
   * Search results with the member's rating on each film (my_rating, or null).
   * ratings: a Map movie_id -> rating, or a list of { movie_id, rating }.
   * Returns new objects; the results are not changed.
   */
  function mergeRated(results, ratings) {
    const known = new Map();
    if (ratings instanceof Map) ratings.forEach((value, id) => known.set(id, value));
    else if (Array.isArray(ratings)) ratings.forEach((r) => r && known.set(r.movie_id, r.rating));
    return (Array.isArray(results) ? results : []).map((film) =>
      Object.assign({}, film, { my_rating: known.has(film.movie_id) ? known.get(film.movie_id) : null })
    );
  }

  /**
   * How many ratings were made on this visit: the rated films that were not rated
   * before. Changing an old rating adds no stamp.
   */
  function newStamps(rated, prior) {
    const before = idSet(prior);
    let n = 0;
    idSet(rated).forEach((id) => {
      if (!before.has(id)) n += 1;
    });
    return n;
  }

  const SWAP_MS = 600; // the member sees the rating was saved, then the box changes
  const SWAP_MS_REDUCED = 300; // reduced motion: the same swap, shorter

  /** True when a rating (0.5 to 5) was saved. Removing a rating (null) swaps nothing. */
  function shouldSwapAfterRating(value) {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
  }

  function swapDelay(reducedMotion) {
    return reducedMotion ? SWAP_MS_REDUCED : SWAP_MS;
  }

  /**
   * The next film for a swapped box, from a list of films (the queue, or the rest of the search results): the first one
   * that is not on the shelf already and not rated. Returns null when there is none.
   */
  function swapCandidate(pool, onShelf, rated) {
    return nextPoster(pool, onShelf, [], rated);
  }

  const api = {
    SWAP_MS,
    SWAP_MS_REDUCED,
    shouldSwapAfterRating,
    swapDelay,
    swapCandidate,
    MIN_QUERY,
    cleanQuery,
    shouldSearch,
    mergeRated,
    newStamps,
    DEFAULT_TARGET,
    POSTERS_AT_ONCE,
    stampsFilled,
    isComplete,
    progressText,
    nextPoster,
    stampRotation,
    stepFor,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DiscoOnboarding = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
