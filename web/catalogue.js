/*
 * Catalogue page: the aisles of the shop (US6.4, restyled in US6.10 #251, 01_DESIGN.md §10).
 *
 * Talks to:
 *   GET /genres  -> genres for the filter
 *   GET /movies?search=&genre=&director=&decade=&order=&page=&page_size=  -> one page of the catalogue
 *   DiscoStore.ratings()  -> once per page load (and after rating), for the "Seen" stickers
 * A click on a film opens the DVD case (js/dvd.js) with the page as the list; the case
 * flies out of the box of the tile. Surprise me (js/surprise.js) picks one of them.
 * Below 640px the filter bar moves into a bottom sheet (js/sheet.js).
 * The page logic (address, paging, rows, messages) is in js/logic.js.
 * Loading, empty ("This aisle is empty") and "shop closed" states come from
 * js/states.js (DiscoStates).
 */
(function () {
  "use strict";

  const L = window.RecsysLogic;
  const States = window.DiscoStates;
  const Store = window.DiscoStore;
  const Shell = window.DiscoShell;
  const Sheet = window.DiscoSheet;

  // Same address as the API (the API serves this page). Can be changed with ?api=http://host:port
  const API_BASE = (new URLSearchParams(window.location.search).get("api") || "").replace(/\/$/, "");

  const els = {
    state: document.getElementById("catalogue-state"),
    section: document.getElementById("catalogue"),
    summary: document.getElementById("catalogue-summary"),
    list: document.getElementById("movie-list"),
    sign: document.getElementById("aisle-sign"),
    filtersButton: document.getElementById("filters-button"),
    filtersHome: document.getElementById("filters-home"),
    filters: document.getElementById("filters"),
    genreDrop: document.getElementById("genre-drop"),
    genreButton: document.getElementById("genre-button"),
    genrePanel: document.getElementById("genre-panel"),
    genreOptions: document.getElementById("genre-options"),
    surprise: document.getElementById("surprise-button"),
    clearGenres: document.getElementById("clear-genres"),
    previous: document.getElementById("previous-page"),
    next: document.getElementById("next-page"),
    pageText: document.getElementById("page-text"),
    pager: document.getElementById("pager"),
    search: document.getElementById("search"),
    director: document.getElementById("director"),
    decade: document.getElementById("decade"),
    order: document.getElementById("order"),
  };

  let movies = []; // the films of the page on screen, in order (the DVD case goes through them)
  let seen = new Map(); // movie_id -> the member's rating (empty for a guest)

  function fetchWithTimeout(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), L.TIMEOUT_MS);
    return fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timer));
  }

  // What the user has chosen (page, genres, search, director, decade, order) and what comes back:
  // js/catalogue-query.js, shared with the 3D aisle. Only the answer of the last request is shown.
  const query = window.DiscoCatalogueQuery.create({
    logic: L,
    fetchJson: async (path) => {
      const response = await fetchWithTimeout(`${API_BASE}${path}`);
      if (!response.ok) throw new Error(`${path} answered ${response.status}`);
      return response.json();
    },
    onChange: () => updateGenres(),
    onLoading: (on) => setBusy(on),
    onResult: (result) => showResult(result),
    onEmpty: ({ hint }) => showEmpty(hint),
    onError: () => showClosed(),
  });
  const state = query.state;

  // The API could not be reached: closed-shop state; Try again loads the genres
  // (if they are still missing) and the page again.
  function showClosed() {
    els.section.hidden = true;
    els.section.classList.remove("results--busy");
    els.surprise.hidden = true;
    States.error(els.state, {
      onRetry: () => {
        if (els.genreOptions.children.length === 0) loadGenres();
        query.load();
      },
    });
  }

  // ---------- genre filter: a dropdown with checkboxes ----------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function renderGenreOptions(genres) {
    els.genreOptions.textContent = "";
    genres.forEach((genre) => {
      const label = el("label", "genre-drop__option");
      const box = el("input");
      box.type = "checkbox";
      box.value = genre;
      box.addEventListener("change", () => query.toggleGenre(genre));
      label.append(box, el("span", "", genre));
      els.genreOptions.appendChild(label);
    });
  }

  // The checkboxes, the button and the aisle sign follow state.genres.
  function updateGenres() {
    els.genreOptions.querySelectorAll("input").forEach((box) => {
      box.checked = state.genres.includes(box.value);
    });
    const text = L.genreButtonText(state.genres);
    els.genreButton.textContent = text;
    // none chosen: the label "Genre" above the button names it (its text says All genres)
    if (state.genres.length) els.genreButton.setAttribute("aria-label", `Genre: ${state.genres.join(", ")}`);
    else els.genreButton.removeAttribute("aria-label");
    els.clearGenres.hidden = state.genres.length === 0;
    els.sign.textContent = L.aisleTitle(state.genres);
  }

  function openGenres(open) {
    els.genrePanel.hidden = !open;
    els.genreButton.setAttribute("aria-expanded", String(open));
    if (open) keepInside(els.genrePanel); // inside the window: it scrolls inside when it is taller than what is left
  }

  /** Keeps a dropdown panel inside the window (not under the bottom edge, not past the right edge); phones use the sheet. */
  function keepInside(panel) {
    if (phone.matches) return;
    panel.style.maxHeight = "";
    panel.style.left = "";
    const rect = panel.getBoundingClientRect();
    const room = window.innerHeight - rect.top - 16;
    panel.style.maxHeight = `${Math.max(160, Math.min(rect.height, room))}px`;
    const over = rect.right - (window.innerWidth - 12);
    if (over > 0) panel.style.left = `${-over}px`;
  }

  async function loadGenres() {
    try {
      const response = await fetchWithTimeout(`${API_BASE}/genres`);
      if (!response.ok) return;
      const data = await response.json();
      renderGenreOptions(L.filterableGenres(data.genres));
      updateGenres();
    } catch (error) {
      // The catalogue itself shows the "not available" message.
    }
  }

  // ---------- list and pages ----------

  /** A film of GET /movies as the DVD case wants it (the API fields, cleaned). */
  const toFilm = (movie) => Object.assign({}, movie, L.toBoxMovie(movie));

  function renderTiles(rows) {
    els.list.textContent = "";
    rows.forEach((row, index) => {
      const item = el("li", "catalogue-tile");
      item.dataset.movieId = String(row.movieId);

      // A real DVD box (with its TOP sticker): the case flies out of it and back.
      const box = window.DiscoBox.render(movies[index]);

      const info = el("div", "catalogue-tile__info");
      const title = el("h3", "catalogue-tile__title", row.title);
      title.title = row.title; // the whole title when two lines cut it
      const year = el("span", "movie__year", row.year ? String(row.year) : "Year unknown");
      const rating = el("div", row.ratingsCount ? "movie__rating" : "movie__rating movie__rating--none");
      rating.appendChild(el("span", "movie__stars", row.rating));
      if (row.ratingsCount) rating.appendChild(el("span", "movie__count", row.ratingsCount));
      info.append(title, year, rating);

      item.append(box, info);
      // The whole tile opens the film; the box is the button for the keyboard.
      item.addEventListener("click", () => openMovie(index));
      els.list.appendChild(item);
    });
    updateSeen();
  }

  // ---------- "Seen" stickers ----------

  // Changes only the stickers, so the grid, the focus and the scroll stay.
  function updateSeen() {
    els.list.querySelectorAll(".catalogue-tile").forEach((tile, index) => {
      const box = tile.querySelector(".dvd");
      const front = box.querySelector(".dvd__front");
      const old = front.querySelector(".my-sticker");
      if (old) old.remove();
      const movie = movies[index];
      const name = window.DiscoBox.nameOf(movie, L.hasTopSticker(movie));
      const text = L.seenSticker(seen, tile.dataset.movieId);
      // The front of the box is hidden from screen readers: the button's name says it.
      box.setAttribute("aria-label", text ? `${name}, ${text}` : name);
      if (text) front.appendChild(window.DiscoBox.ratingSticker(text));
    });
  }

  async function loadSeen() {
    if (!Store.current()) {
      seen = new Map();
    } else {
      try {
        seen = L.ratingsById(await Store.ratings());
      } catch (e) {
        if (e && e.status === 401) seen = new Map();
        else Shell.toast("Your ratings could not be loaded");
      }
    }
    updateSeen();
  }

  // ---------- the DVD case and Surprise me ----------

  function openMovie(index) {
    const films = movies;
    if (!films[index]) return;
    films.forEach((film) => {
      film.my_rating = seen.has(film.movie_id) ? seen.get(film.movie_id) : null;
    });
    window.DiscoDVD.open(films, index, {
      canRate: Boolean(Store.current()),
      boxFor: (i) => (films === movies ? els.list.querySelectorAll(".dvd")[i] || null : null),
      onClose: ({ ratedSomething }) => {
        if (ratedSomething) loadSeen();
      },
    });
  }

  function surprise() {
    const films = movies;
    const boxes = els.list.querySelectorAll(".dvd");
    window.DiscoSurprise.run(boxes, (index) => {
      if (index < 0 || films !== movies) return; // the page changed while the light ran
      boxes[index].focus();
      openMovie(index);
    });
  }

  // ---------- filters on a phone: the bar goes into a bottom sheet ----------

  const phone = window.matchMedia("(max-width: 639.98px)");
  let filtersSheet = null;

  function openFilters() {
    filtersSheet = Sheet.open(els.filters, {
      label: "Filters",
      onClose: () => {
        openGenres(false);
        els.filtersHome.appendChild(els.filters);
        filtersSheet = null;
      },
    });
  }

  function renderPager(info) {
    els.pageText.textContent = L.shelfText(info.page, info.total, info.pageSize);
    els.previous.disabled = !info.hasPrevious;
    els.next.disabled = !info.hasNext;
    els.pager.hidden = info.totalPages === 1; // nothing to move to
  }

  // The old list stays (dimmed) under the rewinding tape until the new one arrives.
  function setBusy(on) {
    if (on) {
      States.loading(els.state);
      els.section.classList.add("results--busy");
      els.section.setAttribute("aria-busy", "true");
    } else {
      els.section.classList.remove("results--busy");
      els.section.removeAttribute("aria-busy");
    }
  }

  function showEmpty(hint) {
    els.section.hidden = true;
    els.surprise.hidden = true;
    movies = [];
    // "This aisle is empty" + what was searched ("No movies found for …").
    States.empty(els.state, {
      title: States.messageFor("empty", "aisle").title,
      hint,
    });
  }

  function showResult(result) {
    States.clear(els.state);
    els.summary.textContent = result.summary;
    movies = result.movies;
    renderTiles(result.rows);
    renderPager(result.info);
    els.section.hidden = false;
    els.surprise.hidden = false;
  }

  function goToPage(page) {
    query.goToPage(page);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---------- search by title ----------

  // Searches while typing, a moment after the last key (not on every key).
  els.search.addEventListener("input", () => query.setSearch(els.search.value));

  // ---------- director, decade and order ----------

  // Searches while typing, like the title.
  els.director.addEventListener("input", () => query.setDirector(els.director.value));
  els.decade.addEventListener("change", () => query.setDecade(els.decade.value));
  els.order.addEventListener("change", () => query.setOrder(els.order.value));

  // ---------- start ----------

  els.previous.addEventListener("click", () => goToPage(state.page - 1));
  els.next.addEventListener("click", () => goToPage(state.page + 1));
  els.clearGenres.addEventListener("click", () => {
    query.clearGenres();
    els.genreButton.focus(); // the Clear button is gone
  });

  els.genreButton.addEventListener("click", () => openGenres(els.genrePanel.hidden));
  els.genreDrop.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || els.genrePanel.hidden) return;
    openGenres(false);
    els.genreButton.focus();
  });
  els.genreDrop.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !els.genreDrop.contains(event.relatedTarget)) openGenres(false);
  });
  document.addEventListener("click", (event) => {
    if (!els.genreDrop.contains(event.target)) openGenres(false);
  });

  els.surprise.addEventListener("click", surprise);
  els.filtersButton.addEventListener("click", openFilters);
  phone.addEventListener("change", () => {
    if (!phone.matches && filtersSheet) filtersSheet.close();
  });

  // Signed in or out in another tab: the stickers are those of whoever is here now.
  let memberId = Store.current() ? Store.current().id : null;
  Store.onChange((member) => {
    const id = member ? member.id : null;
    if (id === memberId) return;
    memberId = id;
    loadSeen();
  });

  loadGenres();
  query.load();
  loadSeen();
})();
