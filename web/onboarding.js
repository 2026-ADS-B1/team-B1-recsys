/*
 * Onboarding of Videoclub Disco Loco (onboarding.html, 01_DESIGN.md §11, US6.12 #192).
 *
 * Step 1 · Pick your aisles: the genres picker (1 to 5) → DiscoStore.setGenres.
 * Step 2 · Rate what you've seen: 12 posters from DiscoStore.onboardingMovies.
 *   Desktop: hover or focus shows the stars and "I haven't seen it" on the poster.
 *   Touch / small screen: a tap opens a bottom sheet with the same two things.
 *   Each rating stamps the next box of the card (the card is the progress bar).
 *   At the target (onboarding_target of /me, 10) → "Card complete!" → the shelf.
 *
 * A search box above the grid finds a film by title (GET /movies?search=) so a member
 * can rate a film they remember; the results replace the suggestions until cleared.
 *
 * The grid never changes size while the pointer is over it: tiles have a fixed box,
 * the stars sit in an overlay inside the tile (CSS :hover / :focus-visible only), and
 * a rating only repaints its own tile and the stamp card.
 *
 * Everything about members and ratings goes through js/store.js. The rules (stamps,
 * next poster, stamp turn, step) are in js/onboarding-logic.js.
 * "Finish later" (always visible) goes to the shelf, which shows how many stamps are
 * left. Coming back resumes: step 2 when there are favourite genres, the stamps
 * start from n_ratings (#193).
 */
(function () {
  "use strict";

  const L = window.RecsysLogic;
  const O = window.DiscoOnboarding;
  const Store = window.DiscoStore;
  const Shell = window.DiscoShell;
  const States = window.DiscoStates;
  const Counter = window.DiscoCounter;
  const Genres = window.DiscoGenresPicker;
  const Stars = window.DiscoStars;
  const Box = window.DiscoBox;
  const Sheet = window.DiscoSheet;

  const search = window.location.search;
  const API_BASE = (new URLSearchParams(search).get("api") || "").replace(/\/$/, "");
  const TOUCH_QUERY = "(hover: none), (max-width: 639px)";
  const STAMP_MS = 450; // the stamp animation, before "Card complete!"
  const SEARCH_DELAY = 300; // ms after the last key
  const SEARCH_SIZE = 12;

  const byId = (id) => document.getElementById(id);
  const els = {
    stepLabel: byId("ob-step-label"),
    state: byId("ob-state"),
    step1: byId("ob-step1"),
    genres: byId("ob-genres"),
    genresError: byId("ob-genres-error"),
    next: byId("ob-next"),
    step2: byId("ob-step2"),
    hint: byId("ob-hint"),
    body: byId("ob-films-body"),
    grid: byId("ob-grid"),
    search: byId("ob-search"),
    searchClear: byId("ob-search-clear"),
    searchBack: byId("ob-search-back"),
    results: byId("ob-results"),
    resultsState: byId("ob-results-state"),
    gridState: byId("ob-grid-state"),
    more: byId("ob-more"),
    done: byId("ob-done"),
    go: byId("ob-go"),
    boxes: byId("ob-boxes"),
    count: byId("ob-count"),
  };

  const state = {
    member: null,
    target: O.DEFAULT_TARGET,
    base: 0, // ratings the member had before this visit (they already stamp the card)
    seed: "",
    picked: [],
    allGenres: [],
    queue: [], // films from the store not on the screen yet
    shown: new Set(), // every film put on the grid, ever
    skipped: new Set(),
    mine: new Map(), // movie_id -> rating, all the member's ratings known here
    prior: new Set(), // films rated before this visit (they are already in `base`)
    tiles: new Map(), // suggestions: movie_id -> { item, film, skip }
    resultTiles: new Map(), // search results: movie_id -> { item, film, skip }
    touched: new Set(), // films rated or changed while a search was open
    query: "", // the search text now on the screen ("" = suggestions)
    exhausted: false,
    busy: false,
    stamped: 0,
    finished: false,
  };

  const touchQuery = window.matchMedia ? window.matchMedia(TOUCH_QUERY) : null;
  const reduceQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const isTouch = () => Boolean(touchQuery && touchQuery.matches);
  const reduced = () => Boolean(reduceQuery && reduceQuery.matches);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null && text !== "") node.textContent = text;
    return node;
  }

  function toCounter() {
    window.location.replace(Counter.carryParams("members.html", search));
  }

  const stampsNow = () => O.stampsFilled(state.base + O.newStamps(state.mine, state.prior), state.target);

  // ---------- steps ----------

  function showStep(step) {
    els.step1.hidden = step !== 1;
    els.step2.hidden = step !== 2;
    els.stepLabel.textContent = `Step ${step} of 2`;
  }

  // ---------- step 1 · pick your aisles ----------

  async function loadGenres() {
    States.loading(els.state);
    els.step1.hidden = true;
    try {
      if (!state.allGenres.length) {
        const res = await fetch(`${API_BASE}/genres`, { headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error(`/genres answered ${res.status}`);
        state.allGenres = L.filterableGenres((await res.json()).genres || []);
      }
    } catch (e) {
      States.error(els.state, { onRetry: loadGenres });
      return;
    }
    States.clear(els.state);
    showStep(1);
    els.genres.textContent = "";
    els.genres.appendChild(
      Genres.render({
        genres: state.allGenres,
        selected: state.picked,
        onChange: (selected) => {
          state.picked = selected;
          syncNext();
        },
      })
    );
    syncNext();
  }

  function syncNext() {
    const n = state.picked.length;
    els.next.disabled = n < 1 || n > 5;
  }

  async function onNext() {
    els.genresError.hidden = true;
    els.next.disabled = true;
    try {
      state.member.favourite_genres = await Store.setGenres(state.picked);
    } catch (e) {
      els.genresError.textContent =
        e && e.detail && e.status !== 0 ? e.detail : "Be kind, rewind. The shop is closed for a moment.";
      els.genresError.hidden = false;
      syncNext();
      return;
    }
    startRating();
  }

  // ---------- the films ----------

  /** More films into the queue, never ones that are on the screen, skipped, rated or queued. */
  async function refill() {
    const exclude = new Set([...state.shown, ...state.skipped, ...state.mine.keys()]);
    state.queue.forEach((film) => exclude.add(film.movie_id));
    const films = await Store.onboardingMovies({ n: O.POSTERS_AT_ONCE, exclude: Array.from(exclude) });
    const fresh = films.filter((film) => film && !exclude.has(film.movie_id));
    if (!fresh.length) state.exhausted = true;
    state.queue.push(...fresh);
  }

  /** The next film to put on the grid, or null when the shop has no more. */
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

  function syncMore() {
    els.more.hidden = state.exhausted && !O.nextPoster(state.queue, state.shown, state.skipped, state.mine);
  }

  async function addFilms(count) {
    state.busy = true;
    els.more.disabled = true;
    els.body.setAttribute("aria-busy", "true");
    const firstNew = els.grid.children.length;
    try {
      for (let i = 0; i < count; i += 1) {
        const film = await takeFilm();
        if (!film) break;
        els.grid.appendChild(buildTile(film));
      }
      States.clear(els.gridState);
      if (!els.grid.children.length) {
        States.empty(els.gridState, { title: "This aisle is empty", hint: "You have rated every film we had for you." });
      } else if (els.grid.children.length === firstNew && state.exhausted) {
        States.empty(els.gridState, { title: "That is every film for your aisles", hint: "" });
      }
    } catch (e) {
      States.error(els.gridState, { onRetry: () => addFilms(count) });
    } finally {
      state.busy = false;
      els.more.disabled = false;
      els.body.setAttribute("aria-busy", "false");
      syncMore();
    }
  }

  // ---------- a poster ----------

  const registryOf = (inSearch) => (inSearch ? state.resultTiles : state.tiles);

  /**
   * One tile. Its box is fixed by CSS (poster ratio + two lines of title), so nothing
   * that happens inside it (overlay, sticker, a poster that loads) moves the grid.
   * options.search: a search result (no "I haven't seen it").
   */
  function buildTile(film, options) {
    const inSearch = Boolean(options && options.search);
    const item = el("li", "ob-film");
    item.dataset.movieId = String(film.movie_id);
    const frame = el("div", "ob-film__frame");
    frame.appendChild(
      window.RecsysPoster.render(
        { title: film.title, year: film.year, genres: film.genres, posterUrl: L.posterUrlOf(film.poster_url) },
        "card"
      )
    );
    item.append(frame, el("p", "ob-film__title", film.title || "Unknown title"));
    registryOf(inSearch).set(film.movie_id, { item, film, inSearch, skip: null });
    addControls(film, inSearch);
    paintRating(film.movie_id);
    return item;
  }

  function movieFor(film) {
    return {
      movie_id: film.movie_id,
      title: film.title,
      my_rating: state.mine.has(film.movie_id) ? state.mine.get(film.movie_id) : null,
    };
  }

  /** Desktop: the stars and the skip button on the poster. Touch: a button that opens the sheet. */
  function addControls(film, inSearch) {
    const tile = registryOf(inSearch).get(film.movie_id);
    if (!tile) return;
    const frame = tile.item.querySelector(".ob-film__frame");
    frame.querySelectorAll(".ob-film__actions, .ob-film__open").forEach((node) => node.remove());
    tile.skip = null;

    if (isTouch()) {
      const open = el("button", "ob-film__open");
      open.type = "button";
      open.setAttribute("aria-label", `Rate ${film.title}`);
      open.addEventListener("click", () => openSheet(film, inSearch));
      frame.appendChild(open);
      return;
    }
    const actions = el("div", "ob-film__actions");
    actions.setAttribute("role", "group");
    actions.setAttribute("aria-label", `Rate ${film.title}`);
    const slot = el("div", "ob-film__stars");
    Stars.render(slot, movieFor(film), {
      canRate: true,
      compact: true,
      quiet: true,
      onChange: (value) => onRated(film, value),
    });
    actions.appendChild(slot);
    if (!inSearch) {
      // The skip button keeps its place (it is only switched off), so the stars never move.
      const skip = el("button", "ob-film__skip", "I haven't seen it");
      skip.type = "button";
      skip.addEventListener("click", () => skipFilm(film));
      actions.appendChild(skip);
      tile.skip = skip;
    }
    frame.appendChild(actions);
  }

  /** The mustard "your rating" sticker on the tile(s) of this film. No layout change: it is absolute. */
  function paintRating(movieId) {
    [state.tiles, state.resultTiles].forEach((registry) => {
      const tile = registry.get(movieId);
      if (!tile) return;
      const frame = tile.item.querySelector(".ob-film__frame");
      frame.querySelectorAll(".my-sticker").forEach((node) => node.remove());
      const rating = state.mine.get(movieId);
      tile.item.classList.toggle("ob-film--rated", rating !== undefined);
      if (rating !== undefined) {
        const sticker = Box.ratingSticker(`Rated ★${rating}`);
        sticker.classList.add("ob-film__sticker");
        frame.appendChild(sticker);
      }
      if (tile.skip) {
        const off = rating !== undefined;
        tile.skip.classList.toggle("ob-film__skip--off", off);
        tile.skip.disabled = off;
        tile.skip.tabIndex = off ? -1 : 0;
      }
    });
  }

  function onRated(film, value) {
    const before = stampsNow();
    const id = film.movie_id;
    if (value === null) {
      state.mine.delete(id);
      if (state.prior.delete(id)) state.base = Math.max(0, state.base - 1); // an old rating is removed
    } else {
      state.mine.set(id, value);
    }
    if (state.query) state.touched.add(id);
    paintRating(id); // only this tile; the grid is not drawn again
    drawCard();
    const now = stampsNow();
    if (now > before) Shell.toast("Rating saved");
    if (O.isComplete(now, state.target)) complete();
  }

  async function skipFilm(film) {
    const tile = state.tiles.get(film.movie_id);
    if (!tile || state.mine.has(film.movie_id)) return;
    state.skipped.add(film.movie_id);
    state.tiles.delete(film.movie_id);
    let next = null;
    try {
      next = await takeFilm();
    } catch (e) {
      /* no new poster: this one just goes away */
    }
    if (next) {
      // The new tile takes the same place and the same box; its poster fades in.
      const fresh = buildTile(next);
      fresh.classList.add("ob-film--new");
      tile.item.replaceWith(fresh);
      const first = fresh.querySelector("button, [tabindex]");
      if (first && !isTouch()) first.focus({ preventScroll: true });
    } else {
      tile.item.remove();
      els.more.focus({ preventScroll: true });
    }
    syncMore();
  }

  // ---------- the sheet on touch screens ----------

  function openSheet(film, inSearch) {
    const content = el("div", "ob-sheet");
    content.appendChild(el("p", "ob-sheet__title", film.title));
    const slot = el("div", "ob-sheet__stars");
    let sheet = null;
    Stars.render(slot, movieFor(film), {
      canRate: true,
      quiet: true,
      onChange: (value) => {
        onRated(film, value);
        if (value !== null && sheet) sheet.close();
      },
    });
    content.appendChild(slot);
    if (!inSearch && !state.mine.has(film.movie_id)) {
      const skip = el("button", "button button--secondary ob-sheet__skip", "I haven't seen it");
      skip.type = "button";
      skip.addEventListener("click", () => {
        if (sheet) sheet.close();
        skipFilm(film);
      });
      content.appendChild(skip);
    }
    sheet = Sheet.open(content, { label: "Rate this film" });
  }

  // ---------- search to rate ----------

  let searchTimer = null;
  let searchToken = 0; // only the latest query may draw
  let searchAbort = null;

  function setSearchView(active) {
    els.grid.hidden = active;
    els.gridState.hidden = active || !els.gridState.firstChild;
    els.more.parentElement.hidden = active;
    els.results.hidden = !active;
    els.resultsState.hidden = !active || !els.resultsState.firstChild;
    els.searchBack.hidden = !active;
    els.searchClear.hidden = !els.search.value;
  }

  function resetResults() {
    els.results.textContent = "";
    state.resultTiles.clear();
    States.clear(els.resultsState);
  }

  /** The text changed: wait for a pause, then search. */
  function onSearchInput() {
    window.clearTimeout(searchTimer);
    els.searchClear.hidden = !els.search.value;
    const text = O.cleanQuery(els.search.value);
    if (!text) {
      clearSearch(false);
      return;
    }
    searchTimer = window.setTimeout(() => runSearch(text), SEARCH_DELAY);
  }

  async function runSearch(text) {
    const token = (searchToken += 1);
    if (searchAbort) searchAbort.abort();
    searchAbort = null;
    state.query = text;
    resetResults();
    setSearchView(true);
    if (!O.shouldSearch(text)) {
      els.resultsState.hidden = false;
      els.resultsState.appendChild(el("p", "state__hint", "Keep typing: at least 2 letters."));
      return;
    }
    States.loading(els.resultsState);
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    searchAbort = controller;
    try {
      const url = `${API_BASE}/movies?search=${encodeURIComponent(text)}&order=most_rated&page_size=${SEARCH_SIZE}`;
      const res = await fetch(url, { headers: { Accept: "application/json" }, signal: controller ? controller.signal : undefined });
      if (!res.ok) throw new Error(`/movies answered ${res.status}`);
      const data = await res.json();
      if (token !== searchToken) return; // an older query: ignore it
      const found = O.mergeRated(Array.isArray(data.movies) ? data.movies : [], state.mine).slice(0, SEARCH_SIZE);
      States.clear(els.resultsState);
      if (!found.length) {
        States.empty(els.resultsState, { title: "No films found. Try another title.", hint: "" });
        return;
      }
      found.forEach((film) => els.results.appendChild(buildTile(film, { search: true })));
    } catch (e) {
      if (token !== searchToken || (e && e.name === "AbortError")) return;
      States.error(els.resultsState, { onRetry: () => runSearch(text) });
    }
  }

  /** Back to the suggestions, exactly as they were. */
  function clearSearch(focusBox) {
    window.clearTimeout(searchTimer);
    searchToken += 1; // answers still on the way are ignored
    if (searchAbort) searchAbort.abort();
    searchAbort = null;
    if (focusBox !== false) els.search.value = "";
    if (!els.search.value) state.query = "";
    // A film rated in the results: its suggestion tile gets the same stars and sticker.
    state.touched.forEach((id) => {
      const tile = state.tiles.get(id);
      if (tile) addControls(tile.film, false);
      paintRating(id);
    });
    state.touched.clear();
    resetResults();
    setSearchView(false);
    state.query = "";
    if (focusBox) els.search.focus();
  }

  // ---------- the stamp card ----------

  function buildBoxes() {
    els.boxes.textContent = "";
    els.boxes.setAttribute("aria-valuemax", String(state.target));
    for (let i = 0; i < state.target; i += 1) {
      const box = el("span", "ob-box");
      box.setAttribute("aria-hidden", "true");
      els.boxes.appendChild(box);
    }
    state.stamped = 0;
  }

  function stampMark(index, animate) {
    const stamp = el("span", animate ? "ob-stamp ob-stamp--new" : "ob-stamp", "★");
    stamp.style.setProperty("--turn", `${O.stampRotation(index, state.seed)}deg`);
    return stamp;
  }

  /** Stamps the boxes up to the count (the new ones animate), or lifts the last ones. */
  function drawCard(initial) {
    const n = stampsNow();
    const boxes = els.boxes.children;
    for (let i = 0; i < boxes.length; i += 1) {
      const has = boxes[i].firstChild !== null;
      if (i < n && !has) boxes[i].appendChild(stampMark(i, !initial && !reduced()));
      else if (i >= n && has) boxes[i].textContent = "";
    }
    state.stamped = n;
    els.boxes.setAttribute("aria-valuenow", String(n));
    els.boxes.setAttribute("aria-valuetext", `${O.progressText(n, state.target)} stamps`);
    els.count.textContent = O.progressText(n, state.target);
  }

  // ---------- complete ----------

  function complete() {
    if (state.finished) return;
    state.finished = true;
    const show = () => {
      els.body.hidden = true;
      els.done.hidden = false;
      els.hint.hidden = true;
      els.go.focus();
    };
    if (reduced()) show();
    else window.setTimeout(show, STAMP_MS);
  }

  function goToShelf() {
    Shell.flash("Your shelf has been restocked");
    window.location.assign(Counter.carryParams("shelf.html", search));
  }

  // ---------- start ----------

  async function startRating() {
    showStep(2);
    States.clear(els.state);
    els.hint.textContent = `Rate the films you know to fill your card (${state.target} stamps). Low ratings count too.`;
    state.seed = state.member.id != null ? state.member.id : state.member.username || "";
    state.base = state.member.n_ratings || 0;
    // The ratings from before: a film rated again from the search adds no stamp.
    try {
      (await Store.ratings()).forEach((r) => {
        state.mine.set(r.movie_id, r.rating);
        state.prior.add(r.movie_id);
      });
    } catch (e) {
      /* without them the search cannot mark old ratings; stamps still count from n_ratings */
    }
    buildBoxes();
    drawCard(true);
    if (O.isComplete(stampsNow(), state.target)) {
      state.finished = true;
      els.body.hidden = true;
      els.done.hidden = false;
      els.hint.hidden = true;
      return;
    }
    await addFilms(O.POSTERS_AT_ONCE);
  }

  async function start() {
    if (!Store.current()) {
      toCounter();
      return;
    }
    States.loading(els.state);
    try {
      state.member = await Store.me();
    } catch (e) {
      States.error(els.state, { onRetry: start });
      return;
    }
    if (!state.member) {
      toCounter();
      return;
    }
    state.target = state.member.onboarding_target || O.DEFAULT_TARGET;
    state.picked = (state.member.favourite_genres || []).slice();

    if (O.stepFor(state.member) === 2) {
      startRating();
    } else {
      loadGenres();
    }
  }

  els.next.addEventListener("click", onNext);
  els.more.addEventListener("click", () => {
    if (!state.busy) addFilms(O.POSTERS_AT_ONCE);
  });
  els.go.addEventListener("click", goToShelf);
  byId("ob-later").addEventListener("click", () => {
    window.location.assign(Counter.carryParams("shelf.html", search));
  });
  els.search.addEventListener("input", onSearchInput);
  els.search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") event.preventDefault(); // not a form: nothing to submit
    else if (event.key === "Escape" && els.search.value) {
      event.preventDefault();
      clearSearch(true);
    }
  });
  els.searchClear.addEventListener("click", () => clearSearch(true));
  els.searchBack.addEventListener("click", () => clearSearch(true));
  if (touchQuery && touchQuery.addEventListener) {
    touchQuery.addEventListener("change", () => {
      [[state.tiles, false], [state.resultTiles, true]].forEach(([registry, inSearch]) => {
        registry.forEach(({ film }) => {
          addControls(film, inSearch);
          paintRating(film.movie_id);
        });
      });
    });
  }

  start();
})();
