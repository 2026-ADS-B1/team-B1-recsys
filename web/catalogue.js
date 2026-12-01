/*
 * Catalogue page of the web app (US6.4).
 *
 * The page only talks to the API:
 *   GET /movies?page=&page_size=  -> one page of the catalogue (API task #142)
 * The page logic (address, rows, messages) is in js/logic.js.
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
  };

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

      item.append(title, year, genres);
      els.list.appendChild(item);
    });
  }

  async function loadPage(page) {
    els.loading.hidden = false;
    els.message.hidden = true;
    try {
      const response = await fetchWithTimeout(`${API_BASE}${L.catalogueUrl({ page })}`);
      if (!response.ok) {
        els.section.hidden = true;
        showMessage("error", L.catalogueError(false));
        return;
      }
      const data = await response.json();
      const rows = L.toMovieRows(data);
      if (rows.length === 0) {
        els.section.hidden = true;
        showMessage("info", "No movies found.");
        return;
      }
      els.summary.textContent = L.catalogueSummary(data, rows.length);
      renderRows(rows);
      els.section.hidden = false;
    } catch (error) {
      els.section.hidden = true;
      showMessage("error", L.catalogueError(error && error.name === "AbortError"));
    } finally {
      els.loading.hidden = true;
    }
  }

  loadPage(1);
})();
