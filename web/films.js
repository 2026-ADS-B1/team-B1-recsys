/*
 * Your films (films.html), the member's shelf at home (01_DESIGN.md §12,
 * US6.10 #250). It replaces Dídac's temporary profile.html (#190).
 *
 * Talks to (everything about the member goes through js/store.js):
 *   DiscoStore.me()                 the member; a guest goes to the counter
 *   DiscoStore.ratings()            GET /me/ratings
 *   DiscoStore.movieDetails(id)     GET /movies/{id}: runtime, mean… (6 at a time,
 *                                   kept in memory while the page is open)
 *   DiscoStore.updateCard(changes)  PUT /me/card
 *   DiscoStore.setGenres(genres)    PUT /me/genres
 *   GET /genres                     the cards of the favourite-genres dialog
 * Rating again (or removing a rating) happens in the DVD case (js/dvd.js with the
 * stars of js/stars.js); the page reads the ratings again when it closes.
 *
 * films.html#edit-card (the header menu) opens the Edit your card dialog.
 * The pure logic is in js/stats.js.
 */
(function () {
  "use strict";

  const L = window.RecsysLogic;
  const S = window.DiscoStats;
  const Store = window.DiscoStore;
  const Shell = window.DiscoShell;
  const States = window.DiscoStates;
  const Card = window.DiscoCard;
  const Counter = window.DiscoCounter;
  const Member = window.DiscoMember;
  const Pickers = window.DiscoAvatarPicker;
  const Genres = window.DiscoGenresPicker;
  const Messages = window.RecsysProfile;

  const search = window.location.search;
  const API_BASE = (new URLSearchParams(search).get("api") || "").replace(/\/$/, "");
  const DETAILS_AT_ONCE = 6;
  const EDIT_CARD_HASH = "#edit-card";

  const byId = (id) => document.getElementById(id);
  const els = {
    state: byId("films-state"),
    content: byId("films-content"),
    card: byId("films-card"),
    genresLine: byId("films-genres"),
    statFilms: byId("stat-films"),
    statSpread: byId("stat-spread"),
    statKindness: byId("stat-kindness"),
    statHours: byId("stat-hours"),
    empty: byId("films-empty"),
    tools: byId("films-tools"),
    genreField: byId("films-genre-field"),
    genre: byId("films-genre"),
    sort: byId("films-sort"),
    loading: byId("films-loading"),
    none: byId("films-none"),
    list: byId("films-list"),
    cardDialog: byId("card-dialog"),
    cardForm: byId("card-form"),
    cardName: byId("card-name"),
    cardUsername: byId("card-username"),
    cardSave: byId("card-save"),
    preview: byId("card-preview"),
    rooms: byId("room-options"),
    avatars: byId("avatar-options"),
    genresDialog: byId("genres-dialog"),
    genresBox: byId("genres-box"),
    genresError: byId("genres-error"),
    genresSave: byId("genres-save"),
  };

  const state = {
    member: null,
    ratings: [],
    details: new Map(), // movie_id -> GET /movies/{id}, while the page is open
    detailsReady: false,
    view: "shelf",
    filter: "all",
    genre: "",
    sort: "recent",
    shown: [], // the films on screen, in order (the DVD case goes through them)
    allGenres: [],
    picked: [],
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function toCounter() {
    window.location.replace(Counter.carryParams("members.html", search));
  }

  const nameOf = (film) =>
    `${film.title}${Number.isInteger(film.year) ? ` (${film.year})` : ""}, your rating ${film.my_rating} ${film.my_rating === 1 ? "star" : "stars"}`;

  // ---------- card and stats ----------

  function memberWithTaste(member) {
    return Object.assign({}, member, { taste: Member.tasteOf(state.ratings, state.details) });
  }

  function renderCard() {
    els.card.textContent = "";
    els.card.appendChild(Card.render(memberWithTaste(state.member), { size: "big" }));
    const genres = state.member.favourite_genres || [];
    els.genresLine.textContent = genres.length ? `Favourite genres: ${genres.join(" · ")}` : "No favourite genres yet.";
  }

  function renderSpread() {
    const bars = S.spread(state.ratings);
    const max = Math.max(1, ...bars.map((b) => b.count));
    const chart = el("div", "spread");
    chart.setAttribute("role", "img");
    const said = bars.filter((b) => b.count).map((b) => `${b.count} at ${b.value}`);
    chart.setAttribute("aria-label", said.length ? `Ratings by stars: ${said.join(", ")}.` : "No ratings yet.");
    const columns = el("div", "spread__bars");
    bars.forEach((bar) => {
      const column = el("span", "spread__column");
      column.title = `${bar.value}★: ${bar.count}`;
      const fill = el("span", "spread__bar");
      fill.style.height = `${(bar.count / max) * 100}%`;
      column.append(el("span", "spread__count", bar.count ? String(bar.count) : ""), fill);
      columns.appendChild(column);
    });
    const axis = el("div", "spread__axis");
    axis.append(el("span", "", "0.5★"), el("span", "", "5★"));
    chart.append(columns, axis);
    els.statSpread.textContent = "";
    els.statSpread.appendChild(chart);
  }

  function renderStats() {
    els.statFilms.textContent = S.filmsSummary(state.ratings);
    renderSpread();
    if (!state.detailsReady) {
      els.statKindness.textContent = "Rewinding…";
      els.statHours.textContent = "Rewinding…";
      return;
    }
    els.statKindness.textContent = S.kindness(state.ratings, state.details).text;
    els.statHours.textContent = `${S.hoursOfCinema(state.ratings, state.details).toLocaleString("en-US")} h`;
  }

  // ---------- the films ----------

  function ratingSticker(film) {
    const sticker = el("span", "my-sticker", `${film.my_rating}★`);
    sticker.setAttribute("aria-hidden", "true");
    return sticker;
  }

  function shelfItem(film, index) {
    const box = window.DiscoBox.render(film);
    box.setAttribute("aria-label", nameOf(film));
    box.querySelector(".dvd__front").appendChild(ratingSticker(film));
    box.addEventListener("click", () => openFilm(index));
    const item = el("li", "shelf__slot");
    item.appendChild(box);
    return item;
  }

  function gridItem(film, index) {
    const button = el("button", "film-row");
    button.type = "button";
    button.dataset.movieId = String(film.movie_id);
    button.setAttribute("aria-label", nameOf(film));

    const poster = window.RecsysPoster.render(
      { title: film.title, year: film.year, genres: film.genres, posterUrl: L.posterUrlOf(film.poster_url) },
      "movie-row"
    );

    const info = el("span", "film-row__info");
    const title = el("span", "film-row__title", film.title);
    if (Number.isInteger(film.year)) title.append(" ", el("span", "movie__year", `(${film.year})`));
    const genres = el("span", "movie-row__genres");
    film.genres.forEach((genre) => genres.appendChild(el("span", "chip", genre)));
    info.append(title, genres);
    if (Number.isFinite(film.mean_rating)) {
      info.appendChild(el("span", "movie__count", `Shop average ★ ${film.mean_rating.toFixed(1)}`));
    }

    button.append(poster, info, ratingSticker(film));
    button.addEventListener("click", () => openFilm(index));
    const item = el("li");
    item.appendChild(button);
    return item;
  }

  function renderGenreSelect(films) {
    const genres = S.genresOf(films);
    if (!genres.includes(state.genre)) state.genre = genres[0] || "";
    els.genre.textContent = "";
    genres.forEach((genre) => {
      const option = el("option", "", genre);
      option.value = genre;
      els.genre.appendChild(option);
    });
    els.genre.value = state.genre;
  }

  function renderFilms() {
    const empty = state.ratings.length === 0;
    els.empty.hidden = !empty;
    els.tools.hidden = empty || !state.detailsReady;
    els.loading.hidden = empty || state.detailsReady;
    els.list.textContent = "";
    state.shown = [];
    els.none.hidden = true;
    if (empty || !state.detailsReady) return;

    const films = S.toFilms(state.ratings, state.details);
    renderGenreSelect(films);
    els.genreField.hidden = state.filter !== "genre";
    document.querySelectorAll("[data-view]").forEach((b) => setPressed(b, b.dataset.view === state.view));
    document.querySelectorAll("[data-filter]").forEach((b) => setPressed(b, b.dataset.filter === state.filter));

    state.shown = S.sortFilms(S.filterFilms(films, { filter: state.filter, genre: state.genre }), state.sort);
    els.none.hidden = state.shown.length > 0;
    const shelf = state.view === "shelf";
    els.list.className = shelf ? "shelf__row" : "movie-list";
    state.shown.forEach((film, i) => els.list.appendChild(shelf ? shelfItem(film, i) : gridItem(film, i)));
  }

  function setPressed(button, on) {
    button.setAttribute("aria-pressed", String(on));
    button.classList.toggle("genre-chip--on", on);
  }

  function openFilm(index) {
    const movie = state.shown[index];
    if (!movie) return;
    window.DiscoDVD.open(state.shown, index, {
      canRate: true,
      // The case flies out of the box on the shelf; a grid row has no box.
      boxFor: state.view === "shelf" ? (i) => els.list.querySelectorAll(".dvd")[i] || null : null,
      onClose: ({ ratedSomething }) => {
        if (ratedSomething) reloadRatings(movie.movie_id);
      },
    });
  }

  // ---------- data ----------

  function renderAll() {
    renderCard();
    renderStats();
    renderFilms();
  }

  async function loadDetails() {
    const missing = state.ratings.filter((r) => !state.details.has(r.movie_id));
    await S.mapLimit(missing, DETAILS_AT_ONCE, async (r) => {
      const details = await Store.movieDetails(r.movie_id, { title: r.title });
      state.details.set(r.movie_id, details);
    });
    state.detailsReady = true;
  }

  /** After a rating changed in the DVD case. focusId: the film that was open. */
  async function reloadRatings(focusId) {
    try {
      state.ratings = await Store.ratings();
      await loadDetails();
    } catch (e) {
      if (!e || e.status !== 401) Shell.toast("Your shelf could not be refreshed");
      return;
    }
    const hadFocus = !document.activeElement || document.activeElement === document.body || els.list.contains(document.activeElement);
    renderAll();
    if (!hadFocus) return;
    const next = els.list.querySelector(`[data-movie-id="${Number(focusId)}"]`) || els.list.querySelector("button");
    if (next) next.focus({ preventScroll: true });
  }

  async function load() {
    States.loading(els.state);
    try {
      const member = await Store.me();
      if (!member) {
        toCounter();
        return;
      }
      state.member = member;
      state.ratings = await Store.ratings();
    } catch (e) {
      if (e && e.status === 401) {
        toCounter();
        return;
      }
      States.error(els.state, { onRetry: load });
      return;
    }
    States.clear(els.state);
    els.content.hidden = false;
    renderAll();
    openFromHash();
    await loadDetails();
    renderAll();
  }

  // ---------- Edit your card ----------

  const checked = (name) => {
    const input = els.cardForm.querySelector(`input[name="${name}"]:checked`);
    return input ? input.value : "";
  };
  const pageMode = () => document.documentElement.getAttribute("data-mode");

  function formCard() {
    return {
      display_name: els.cardName.value.trim(),
      card_style: checked("card_style"),
      avatar: checked("avatar"),
    };
  }

  function updatePreview() {
    const form = formCard();
    const card = Card.render(
      Object.assign(memberWithTaste(state.member), form, { display_name: form.display_name || state.member.username })
    );
    els.preview.textContent = "";
    els.preview.appendChild(card);
  }

  function showCardErrors(errors) {
    els.cardForm.querySelectorAll("[data-error-for]").forEach((p) => {
      p.textContent = errors[p.dataset.errorFor] || "";
      p.hidden = !p.textContent;
    });
  }

  function openCardDialog() {
    if (!state.member || els.cardDialog.open) return;
    els.cardName.value = state.member.display_name;
    els.cardUsername.textContent = state.member.username;
    Pickers.renderRooms(els.rooms, { selected: state.member.card_style, mode: pageMode() });
    Pickers.render(els.avatars, { selected: state.member.avatar });
    // A room that is not ready yet is shown as Walnut; it only changes if another one is picked.
    els.cardForm.dataset.room = checked("card_style");
    showCardErrors({});
    els.cardSave.disabled = false;
    updatePreview();
    els.cardDialog.showModal();
  }

  async function saveCard(event) {
    event.preventDefault();
    const form = formCard();
    const changes = {};
    if (form.display_name !== state.member.display_name) changes.display_name = form.display_name;
    if (form.card_style !== els.cardForm.dataset.room) changes.card_style = form.card_style;
    if (form.avatar !== state.member.avatar) changes.avatar = form.avatar;
    if (!Object.keys(changes).length) {
      els.cardDialog.close();
      return;
    }
    showCardErrors({});
    els.cardSave.disabled = true;
    try {
      // The card, the header chip and the room follow by themselves (Store.onChange).
      state.member = await Store.updateCard(changes);
      renderCard();
      els.cardDialog.close();
      Shell.toast("Your card is updated");
    } catch (e) {
      const missing = e && (e.status === 404 || e.status === 405);
      showCardErrors(missing ? { form: "Coming soon" } : Counter.fieldErrorsFrom(e, "signup"));
      els.cardSave.disabled = false;
    }
  }

  function openFromHash() {
    if (window.location.hash === EDIT_CARD_HASH) openCardDialog();
  }

  // Drop #edit-card, so that the menu item opens the dialog again next time.
  function clearHash() {
    if (window.location.hash === EDIT_CARD_HASH) {
      window.history.replaceState(null, "", window.location.pathname + search);
    }
  }

  // ---------- Edit favourite genres ----------

  function syncGenresSave() {
    const n = state.picked.length;
    els.genresSave.disabled = n < 1 || n > 5;
  }

  function showGenresError(text) {
    els.genresError.textContent = text || "";
    els.genresError.hidden = !text;
  }

  async function openGenresDialog() {
    showGenresError("");
    els.genresBox.textContent = "";
    els.genresSave.disabled = true;
    els.genresDialog.showModal();
    try {
      if (!state.allGenres.length) {
        const res = await fetch(`${API_BASE}/genres`, { headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error(`/genres answered ${res.status}`);
        state.allGenres = L.filterableGenres((await res.json()).genres || []);
      }
    } catch (e) {
      showGenresError("Be kind, rewind. The shop is closed for a moment.");
      return;
    }
    state.picked = (state.member.favourite_genres || []).slice();
    els.genresBox.textContent = "";
    els.genresBox.appendChild(
      Genres.render({
        genres: state.allGenres,
        selected: state.picked,
        onChange: (selected) => {
          state.picked = selected;
          syncGenresSave();
        },
      })
    );
    syncGenresSave();
  }

  async function saveGenres() {
    showGenresError("");
    els.genresSave.disabled = true;
    try {
      state.member.favourite_genres = await Store.setGenres(state.picked);
      renderCard();
      els.genresDialog.close();
      Shell.toast("Favourite genres saved");
    } catch (e) {
      showGenresError(Messages.profileErrorMessage(e && e.status, e && e.detail));
      syncGenresSave();
    }
  }

  // ---------- start ----------

  function start() {
    byId("films-browse").href = Counter.carryParams("catalogue.html", search);
    byId("edit-card").addEventListener("click", openCardDialog);
    byId("edit-genres").addEventListener("click", openGenresDialog);
    byId("card-cancel").addEventListener("click", () => els.cardDialog.close());
    byId("genres-cancel").addEventListener("click", () => els.genresDialog.close());
    els.cardForm.addEventListener("submit", saveCard);
    els.cardForm.addEventListener("input", updatePreview);
    els.cardForm.addEventListener("change", updatePreview);
    els.cardDialog.addEventListener("close", clearHash);
    els.genresSave.addEventListener("click", saveGenres);

    document.querySelectorAll("[data-view], [data-filter]").forEach((button) => {
      button.addEventListener("click", () => {
        if (button.dataset.view) state.view = button.dataset.view;
        else state.filter = button.dataset.filter;
        renderFilms();
      });
    });
    els.genre.addEventListener("change", () => {
      state.genre = els.genre.value;
      renderFilms();
    });
    els.sort.addEventListener("change", () => {
      state.sort = els.sort.value;
      renderFilms();
    });
    window.addEventListener("hashchange", openFromHash);
    // The room swatches of the dialog follow dark / light.
    document.addEventListener("disco:theme", (event) => {
      els.rooms.querySelectorAll(".room-option__swatch").forEach((s) => s.setAttribute("data-mode", event.detail.mode));
    });

    // Signed out (or another member, in another tab): this shelf is not theirs.
    Store.onChange((member) => {
      if (!member) toCounter();
      else if (state.member && member.id !== state.member.id) window.location.reload();
      else if (state.member) {
        state.member = Object.assign({}, state.member, member, { favourite_genres: state.member.favourite_genres });
        renderCard();
      }
    });

    if (!Store.current()) {
      toCounter();
      return;
    }
    load();
  }

  start();
})();
