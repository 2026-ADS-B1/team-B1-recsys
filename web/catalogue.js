/*
 * Catalogue page of the web app (US6.4).
 *
 * The page only talks to the API:
 *   GET /genres  -> genres for the filter
 *   GET /movies?search=&genre=&director=&decade=&order=&page=&page_size=  -> one page of the catalogue
 * The page logic (address, paging, rows, messages) is in js/logic.js.
 */
(function () {
  "use strict";

  const L = window.RecsysLogic;

  // Same address as the API (the API serves this page). Can be changed with ?api=http://host:port
  const API_BASE = (new URLSearchParams(window.location.search).get("api") || "").replace(/\/$/, "");

  const els = {
    message: document.getElementById("catalogue-message"),
    section: document.getElementById("catalogue"),
    summary: document.getElementById("catalogue-summary"),
    list: document.getElementById("movie-list"),
    loading: document.getElementById("catalogue-loading"),
    chips: document.getElementById("genre-chips"),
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

  // What the user has chosen: page number, genres, search text, director, decade and order.
  const state = { page: 1, genres: [], search: "", director: "", decade: "", order: "most_rated" };
  let searchTimer = null;
  let directorTimer = null;
  let lastRequest = 0; // only the answer of the last request is shown

  function fetchWithTimeout(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), L.TIMEOUT_MS);
    return fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timer));
  }

  function showMessage(kind, text) {
    els.message.className = `message message--${kind}`;
    els.message.textContent = text;
    els.message.hidden = false;
  }

  // ---------- genre filter ----------

  function renderGenreChips(genres) {
    els.chips.innerHTML = "";
    genres.forEach((genre) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "genre-chip";
      chip.textContent = genre;
      chip.dataset.genre = genre;
      chip.setAttribute("aria-pressed", "false");
      chip.addEventListener("click", () => {
        state.genres = L.toggleGenre(state.genres, genre);
        state.page = 1;
        updateGenreChips();
        loadPage();
      });
      els.chips.appendChild(chip);
    });
  }

  function updateGenreChips() {
    els.chips.querySelectorAll(".genre-chip").forEach((chip) => {
      const on = state.genres.includes(chip.dataset.genre);
      chip.classList.toggle("genre-chip--on", on);
      chip.setAttribute("aria-pressed", String(on));
    });
    els.clearGenres.hidden = state.genres.length === 0;
  }

  async function loadGenres() {
    try {
      const response = await fetchWithTimeout(`${API_BASE}/genres`);
      if (!response.ok) return;
      const data = await response.json();
      renderGenreChips(L.filterableGenres(data.genres));
    } catch (error) {
      // The catalogue itself shows the "not available" message.
    }
  }

  // ---------- list and pages ----------

  function renderRows(rows) {
    els.list.innerHTML = "";
    rows.forEach((row) => {
      const item = document.createElement("li");
      item.className = "movie";

      const title = document.createElement("h3");
      title.className = "movie__title";
      title.textContent = row.title;

      const year = document.createElement("span");
      year.className = "movie__year";
      year.textContent = row.year ? String(row.year) : "Year unknown";

      const genres = document.createElement("div");
      genres.className = "card__genres";
      row.genres.forEach((g) => {
        const chip = document.createElement("span");
        chip.className = "chip";
        chip.textContent = g;
        genres.appendChild(chip);
      });

      const rating = document.createElement("div");
      rating.className = row.ratingsCount ? "movie__rating" : "movie__rating movie__rating--none";
      const stars = document.createElement("span");
      stars.className = "movie__stars";
      stars.textContent = row.rating;
      rating.appendChild(stars);
      if (row.ratingsCount) {
        const count = document.createElement("span");
        count.className = "movie__count";
        count.textContent = row.ratingsCount;
        rating.appendChild(count);
      }

      const poster = window.RecsysPoster.render(row, "thumb");

      item.append(poster, title, year, genres, rating);
      els.list.appendChild(item);
    });
  }

  function renderPager(info) {
    els.pageText.textContent = info.text;
    els.previous.disabled = !info.hasPrevious;
    els.next.disabled = !info.hasNext;
    els.pager.hidden = info.totalPages === 1; // nothing to move to
  }

  async function loadPage() {
    const request = ++lastRequest;
    els.loading.hidden = false;
    els.message.hidden = true;
    try {
      const url = L.catalogueUrl(state);
      const response = await fetchWithTimeout(`${API_BASE}${url}`);
      if (request !== lastRequest) return; // the user typed again meanwhile
      if (!response.ok) {
        els.section.hidden = true;
        showMessage("error", L.catalogueError(false));
        return;
      }
      const data = await response.json();
      if (request !== lastRequest) return;
      const rows = L.toMovieRows(data);
      if (rows.length === 0) {
        els.section.hidden = true;
        showMessage("info", L.noMoviesMessage(state));
        return;
      }
      els.summary.textContent = L.catalogueSummary(data, rows.length);
      renderRows(rows);
      renderPager(L.pageInfo(data));
      els.section.hidden = false;
    } catch (error) {
      if (request !== lastRequest) return;
      els.section.hidden = true;
      showMessage("error", L.catalogueError(error && error.name === "AbortError"));
    } finally {
      if (request === lastRequest) els.loading.hidden = true;
    }
  }

  function goToPage(page) {
    state.page = page;
    loadPage();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---------- search by title ----------

  // Searches while typing, a moment after the last key (not on every key).
  els.search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const text = L.cleanSearch(els.search.value);
      if (text === state.search) return;
      state.search = text;
      state.page = 1;
      loadPage();
    }, L.SEARCH_DELAY_MS);
  });

  // ---------- director, decade and order ----------

  // Searches while typing, like the title.
  els.director.addEventListener("input", () => {
    clearTimeout(directorTimer);
    directorTimer = setTimeout(() => {
      const name = L.cleanSearch(els.director.value);
      if (name === state.director) return;
      state.director = name;
      state.page = 1;
      loadPage();
    }, L.SEARCH_DELAY_MS);
  });

  els.decade.addEventListener("change", () => {
    state.decade = els.decade.value;
    state.page = 1;
    loadPage();
  });

  els.order.addEventListener("change", () => {
    state.order = els.order.value;
    state.page = 1;
    loadPage();
  });

  // ---------- start ----------

  els.previous.addEventListener("click", () => goToPage(state.page - 1));
  els.next.addEventListener("click", () => goToPage(state.page + 1));
  els.clearGenres.addEventListener("click", () => {
    state.genres = [];
    state.page = 1;
    updateGenreChips();
    loadPage();
  });

  loadGenres();
  loadPage();
  if (window.RecsysSession) {
    window.RecsysSession.renderTopbarSession(document.getElementById("session-bar"), {
      apiBase: API_BASE,
    });
  }
})();
