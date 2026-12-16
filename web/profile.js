/*
 * My profile page controller (US6.6 / #190).
 *
 * Talks to:
 *   GET /genres                 -> all available genres
 *   GET /me                     -> user info, favourite_genres, n_ratings
 *   GET /me/ratings             -> saved ratings with movie details
 *   PUT /me/ratings/{movie_id}  -> change a rating (0.5 to 5.0)
 *   DELETE /me/ratings/{movie_id} -> remove a rating
 *   PUT /me/genres              -> save favourite genres
 */
(function () {
  "use strict";

  const L = window.RecsysLogic;
  const P = window.RecsysProfile;

  const API_BASE = (new URLSearchParams(window.location.search).get("api") || "").replace(/\/$/, "");

  const els = {
    subtitle: document.getElementById("profile-subtitle"),
    message: document.getElementById("profile-message"),
    guest: document.getElementById("profile-guest"),
    content: document.getElementById("profile-content"),
    loading: document.getElementById("profile-loading"),
    genresBox: document.getElementById("profile-genres"),
    saveGenres: document.getElementById("save-genres"),
    genresStatus: document.getElementById("genres-status"),
    ratingsSummary: document.getElementById("ratings-summary"),
    ratingsEmpty: document.getElementById("ratings-empty"),
    ratingsList: document.getElementById("ratings-list"),
  };

  const state = {
    allGenres: [],
    selectedGenres: [],
    ratings: [],
  };

  function fetchWithTimeout(url, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), L.TIMEOUT_MS);
    return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
  }

  function currentSession() {
    if (window.RecsysSession) return window.RecsysSession.getSession();
    return P.getSession();
  }

  function showMessage(kind, text) {
    els.message.className = `message message--${kind}`;
    els.message.textContent = text;
    els.message.hidden = false;
  }

  function clearMessage() {
    els.message.hidden = true;
    els.message.textContent = "";
  }

  async function readErrorDetail(response) {
    try {
      const data = await response.json();
      return typeof data.detail === "string" ? data.detail : "";
    } catch (e) {
      return "";
    }
  }

  function renderGenres() {
    els.genresBox.innerHTML = "";
    state.allGenres.forEach((genre) => {
      const btn = document.createElement("button");
      btn.type = "button";
      const active = state.selectedGenres.includes(genre);
      btn.className = active ? "genre-chip genre-chip--active" : "genre-chip";
      btn.textContent = genre;
      btn.setAttribute("aria-pressed", String(active));
      btn.addEventListener("click", () => {
        state.selectedGenres = P.toggleGenre(state.selectedGenres, genre);
        els.genresStatus.hidden = true;
        renderGenres();
      });
      els.genresBox.appendChild(btn);
    });
  }

  function renderRatings() {
    els.ratingsSummary.textContent = P.ratingsSummaryText(state.ratings.length);
    els.ratingsList.innerHTML = "";
    els.ratingsEmpty.hidden = state.ratings.length > 0;

    state.ratings.forEach((item) => {
      const li = document.createElement("li");
      li.className = "movie-row";

      const poster = window.RecsysPoster.render(item, "movie-row");

      const info = document.createElement("div");
      info.className = "movie-row__info";

      const title = document.createElement("h3");
      title.className = "movie-row__title";
      title.textContent = item.year ? `${item.title} (${item.year})` : item.title;

      const genres = document.createElement("div");
      genres.className = "movie-row__genres";
      item.genres.forEach((g) => {
        const chip = document.createElement("span");
        chip.className = "chip";
        chip.textContent = g;
        genres.appendChild(chip);
      });

      info.append(title, genres);

      const controls = document.createElement("div");
      controls.className = "profile-rating-controls";

      const select = document.createElement("select");
      select.setAttribute("aria-label", `Rating for ${item.title}`);
      P.STAR_VALUES.forEach((val) => {
        const opt = document.createElement("option");
        opt.value = String(val);
        opt.textContent = P.formatRating(val);
        if (val === item.rating) opt.selected = true;
        select.appendChild(opt);
      });
      select.addEventListener("change", () => onChangeRating(item.movieId, Number(select.value), select));

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "button button--ghost button--sm";
      removeBtn.textContent = "Remove";
      removeBtn.addEventListener("click", () => onRemoveRating(item.movieId, removeBtn));

      controls.append(select, removeBtn);
      li.append(poster, info, controls);
      els.ratingsList.appendChild(li);
    });
  }

  async function onChangeRating(movieId, rating, selectEl) {
    clearMessage();
    const session = currentSession();
    if (!session) {
      showGuestState();
      return;
    }
    selectEl.disabled = true;
    try {
      const response = await fetchWithTimeout(`${API_BASE}/me/ratings/${movieId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...P.authHeaders(session),
        },
        body: JSON.stringify({ rating }),
      });
      if (response.status === 401) {
        showGuestState();
        return;
      }
      if (!response.ok) {
        const detail = await readErrorDetail(response);
        showMessage("error", P.profileErrorMessage(response.status, detail));
        renderRatings();
        return;
      }
      const target = state.ratings.find((r) => r.movieId === movieId);
      if (target) target.rating = rating;
    } catch (error) {
      showMessage("error", L.errorForNetwork(error && error.name === "AbortError").message);
      renderRatings();
    } finally {
      selectEl.disabled = false;
    }
  }

  async function onRemoveRating(movieId, btnEl) {
    clearMessage();
    const session = currentSession();
    if (!session) {
      showGuestState();
      return;
    }
    btnEl.disabled = true;
    try {
      const response = await fetchWithTimeout(`${API_BASE}/me/ratings/${movieId}`, {
        method: "DELETE",
        headers: P.authHeaders(session),
      });
      if (response.status === 401) {
        showGuestState();
        return;
      }
      if (!response.ok) {
        const detail = await readErrorDetail(response);
        showMessage("error", P.profileErrorMessage(response.status, detail));
        btnEl.disabled = false;
        return;
      }
      state.ratings = state.ratings.filter((r) => r.movieId !== movieId);
      renderRatings();
    } catch (error) {
      showMessage("error", L.errorForNetwork(error && error.name === "AbortError").message);
      btnEl.disabled = false;
    }
  }

  async function onSaveGenres() {
    clearMessage();
    els.genresStatus.hidden = true;
    const session = currentSession();
    if (!session) {
      showGuestState();
      return;
    }
    els.saveGenres.disabled = true;
    try {
      const response = await fetchWithTimeout(`${API_BASE}/me/genres`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...P.authHeaders(session),
        },
        body: JSON.stringify({ genres: state.selectedGenres }),
      });
      if (response.status === 401) {
        showGuestState();
        return;
      }
      if (!response.ok) {
        const detail = await readErrorDetail(response);
        showMessage("error", P.profileErrorMessage(response.status, detail));
        return;
      }
      const data = await response.json();
      state.selectedGenres = Array.isArray(data.favourite_genres) ? data.favourite_genres : [];
      renderGenres();
      els.genresStatus.textContent = "Favourite genres saved.";
      els.genresStatus.hidden = false;
    } catch (error) {
      showMessage("error", L.errorForNetwork(error && error.name === "AbortError").message);
    } finally {
      els.saveGenres.disabled = false;
    }
  }

  function showGuestState() {
    els.loading.hidden = true;
    els.content.hidden = true;
    els.guest.hidden = false;
  }

  async function init() {
    els.saveGenres.addEventListener("click", onSaveGenres);
    const session = currentSession();
    if (!session) {
      showGuestState();
      return;
    }

    try {
      const headers = P.authHeaders(session);
      const [meRes, ratingsRes, genresRes] = await Promise.all([
        fetchWithTimeout(`${API_BASE}/me`, { headers }),
        fetchWithTimeout(`${API_BASE}/me/ratings`, { headers }),
        fetchWithTimeout(`${API_BASE}/genres`, {}),
      ]);

      if (meRes.status === 401 || ratingsRes.status === 401) {
        showGuestState();
        return;
      }

      if (!meRes.ok || !ratingsRes.ok) {
        const detail = await readErrorDetail(meRes.ok ? ratingsRes : meRes);
        showMessage("error", P.profileErrorMessage(meRes.ok ? ratingsRes.status : meRes.status, detail));
        els.loading.hidden = true;
        return;
      }

      const me = await meRes.json();
      const ratingsData = await ratingsRes.json();
      const genresData = genresRes.ok ? await genresRes.json() : { genres: [] };

      els.subtitle.textContent = `Signed in as ${me.display_name || me.username}`;
      state.allGenres = L.filterableGenres(genresData.genres || []);
      state.selectedGenres = Array.isArray(me.favourite_genres) ? me.favourite_genres : [];
      state.ratings = P.toProfileRatings(ratingsData);

      renderGenres();
      renderRatings();

      els.loading.hidden = true;
      els.guest.hidden = true;
      els.content.hidden = false;
    } catch (error) {
      els.loading.hidden = true;
      showMessage("error", L.errorForNetwork(error && error.name === "AbortError").message);
    }
  }

  init();
})();
