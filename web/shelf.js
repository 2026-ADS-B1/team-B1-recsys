/*
 * Your shelf (shelf.html), the home of the shop for members and guests
 * (01_DESIGN.md §8).
 *
 * Talks to:
 *   GET /moods, GET /genres  -> the mood pills and the genre dropdown
 *   DiscoStore.me()          -> member or guest (and the stamps on the card)
 *   DiscoStore.recommend()   -> the films of the shelves (POST /recommend, n = 20)
 *
 * Member: "Staff picks for you" (8) + "Also worth a look" (12). Guest: one shelf
 * "Popular tonight" and a post-it sign. The pure logic is in js/shelf-logic.js.
 *
 * A click on a box opens the DVD overlay (js/dvd.js) on the list of the page, so
 * Previous / Next go through both shelves. When it closes after a rating
 * (onClose({ ratedSomething }), PR08), the shelf is restocked.
 *
 * Also on window.DiscoShelfPage:
 *   openMovie(movie, list, index)  what a click on a box does
 *   refreshShelf({ toast: true })  asks again and says "Your shelf has been restocked"
 */
(function () {
  "use strict";

  const L = window.RecsysLogic;
  const Shelf = window.DiscoShelfLogic;
  const States = window.DiscoStates;
  const Store = window.DiscoStore;
  const Shell = window.DiscoShell;
  const Counter = window.DiscoCounter;
  const config = window.DiscoConfig || {};
  const pages = config.pages || {};

  const API_BASE = (new URLSearchParams(window.location.search).get("api") || "").replace(/\/$/, "");

  const els = {
    subtitle: document.getElementById("shelf-subtitle"),
    filtersButton: document.getElementById("filters-button"),
    filters: document.getElementById("shelf-filters"),
    moods: document.getElementById("mood-pills"),
    genre: document.getElementById("genre-select"),
    chip: document.getElementById("filter-chip"),
    chipText: document.getElementById("filter-chip-text"),
    chipClear: document.getElementById("filter-chip-clear"),
    stamps: document.getElementById("stamps-banner"),
    sign: document.getElementById("guest-sign"),
    state: document.getElementById("shelf-state"),
    shelves: document.getElementById("shelves"),
    surprise: document.getElementById("surprise-button"),
  };

  const state = {
    member: null,
    counted: false, // true when member came from /me (so n_ratings is known)
    filter: { mood: "", genre: "" },
    movies: [], // every film on the page, in order (Surprise me and openMovie use it)
    request: 0, // id of the last request: older answers are dropped
  };

  // ---------- small helpers ----------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function link(href, text) {
    const a = el("a", "", text);
    a.href = href;
    return a;
  }

  async function getJson(path) {
    const res = await fetch(API_BASE + path, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    return res.json();
  }

  // ---------- who is here ----------

  async function loadMember() {
    try {
      state.member = await Store.me();
      state.counted = true;
    } catch (e) {
      // The API cannot be reached: trust the session; the shelf shows the error.
      state.member = Store.current();
      state.counted = false;
    }
  }

  function renderWho() {
    els.subtitle.textContent = Shelf.shelfTitles({ member: state.member }).subtitle;

    // Guest sign (post-it); "Become a member" is a link once the counter exists (PR06).
    els.sign.textContent = "";
    els.sign.hidden = Boolean(state.member);
    if (!state.member) {
      if (pages.members) {
        els.sign.append("Popular tonight. ", link("members.html", "Become a member"), " to get your own staff picks.");
      } else {
        els.sign.textContent = Shelf.GUEST_SIGN;
      }
    }

    renderBanner();
  }

  // Stamps banner (#193): below the card target, with a link back to onboarding, one to
  // the catalogue, and a button to hide it until the next session (sessionStorage).
  const DISMISS_KEY = "disco.stampsBannerDismissed";

  function bannerDismissed() {
    try {
      return window.sessionStorage.getItem(DISMISS_KEY) === "1";
    } catch (e) {
      return false;
    }
  }

  function renderBanner() {
    const toGo = state.counted ? Shelf.stampsToGo(state.member) : 0;
    els.stamps.textContent = "";
    els.stamps.hidden = toGo === 0 || bannerDismissed();
    if (els.stamps.hidden) return;

    const full = Shelf.bannerText(toGo);
    const lead = full.slice(0, full.length - Shelf.BANNER_LINK.length);
    const text = el("span", "stamps-banner__text");
    text.append(lead);
    if (pages.onboarding) text.appendChild(link(Counter.carryParams("onboarding.html", window.location.search), Shelf.BANNER_LINK));
    else text.append(Shelf.BANNER_LINK);
    text.append(" or ", link(Counter.carryParams("catalogue.html", window.location.search), "browse the catalogue"));

    const close = el("button", "stamps-banner__close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Hide this reminder for now");
    close.addEventListener("click", () => {
      try {
        window.sessionStorage.setItem(DISMISS_KEY, "1");
      } catch (e) {
        /* no storage: it is hidden until the page reloads */
      }
      els.stamps.hidden = true;
      els.filtersButton.focus();
    });
    els.stamps.append(text, close);
  }

  // ---------- filters ----------

  function renderMoods(moods) {
    els.moods.textContent = "";
    moods.forEach((mood) => {
      const pill = el("button", "genre-chip mood-pill", mood);
      pill.type = "button";
      pill.dataset.mood = mood;
      pill.addEventListener("click", () => setFilter("mood", mood));
      els.moods.appendChild(pill);
    });
    syncFilters();
  }

  function renderGenres(genres) {
    L.filterableGenres(genres).forEach((genre) => {
      const option = el("option", "", genre);
      option.value = genre;
      els.genre.appendChild(option);
    });
    syncFilters();
  }

  async function loadFilters() {
    const [moods, genres] = await Promise.allSettled([getJson("/moods"), getJson("/genres")]);
    renderMoods(Shelf.moodList(moods.status === "fulfilled" ? moods.value : null));
    if (genres.status === "fulfilled") renderGenres(genres.value && genres.value.genres);
  }

  // The pills, the dropdown and the chip follow state.filter.
  function syncFilters() {
    els.moods.querySelectorAll(".mood-pill").forEach((pill) => {
      const on = pill.dataset.mood === state.filter.mood;
      pill.classList.toggle("genre-chip--on", on);
      pill.setAttribute("aria-pressed", String(on));
    });
    els.genre.value = state.filter.genre;
    const text = Shelf.filterChipText(state.filter);
    els.chipText.textContent = text;
    els.chip.hidden = !text;
  }

  function setFilter(kind, value) {
    state.filter = Shelf.chooseFilter(state.filter, kind, value);
    syncFilters();
    refreshShelf();
  }

  function toggleFilters() {
    const open = els.filters.hidden;
    els.filters.hidden = !open;
    els.filtersButton.setAttribute("aria-expanded", String(open));
  }

  // ---------- shelves ----------

  function renderShelves(shelves) {
    els.shelves.textContent = "";
    state.movies = [];
    shelves.forEach((shelf) => {
      const section = el("section", `shelf shelf--${shelf.id}`);
      const heading = el("h2", "shelf__title", shelf.title);
      heading.id = `shelf-${shelf.id}`;
      section.setAttribute("aria-labelledby", heading.id);

      const row = el("ul", "shelf__row shelf__row--five"); // 10 films = 2 even rows of 5
      shelf.movies.forEach((movie) => {
        const index = state.movies.length;
        state.movies.push(movie);
        const box = window.DiscoBox.render(movie);
        box.addEventListener("click", () => openMovie(movie, state.movies, index));
        const slot = el("li", "shelf__slot");
        slot.appendChild(box);
        row.appendChild(slot);
      });

      section.append(heading);
      if (shelf.note) section.append(el("p", "hint shelf__note", shelf.note));
      section.append(row);
      els.shelves.appendChild(section);
    });
    els.surprise.hidden = state.movies.length === 0;
  }

  /**
   * Asks POST /recommend again with the current filter and shows the shelves.
   * toast: true says "Your shelf has been restocked" (after rating, PR08).
   */
  async function refreshShelf(options) {
    const { toast = false } = options || {};
    const id = ++state.request;
    const hadShelves = state.movies.length > 0;
    // A restock keeps the old shelf on screen until the new one is here.
    if (!(toast && hadShelves)) {
      els.shelves.textContent = "";
      els.surprise.hidden = true;
      state.movies = [];
      States.loading(els.state);
    }
    els.shelves.setAttribute("aria-busy", "true");

    try {
      const data = await Store.recommend(Shelf.shelfRequest({ member: state.member, ...state.filter }));
      if (id !== state.request) return;
      Shell.setModel(data);
      const shelves = Shelf.shelvesFor(data, state.member);
      const likedCount = (data.recommendations || []).filter((r) => r && r.source === "personal").length;
      els.subtitle.textContent = Shelf.shelfTitles({ member: state.member, likedCount }).subtitle;
      if (!shelves.length) {
        renderShelves([]);
        States.empty(els.state);
        return;
      }
      States.clear(els.state);
      renderShelves(shelves);
      if (toast) Shell.toast("Your shelf has been restocked");
    } catch (e) {
      if (id !== state.request) return;
      renderShelves([]);
      States.error(els.state, { onRetry: () => refreshShelf(options) });
    } finally {
      if (id === state.request) els.shelves.removeAttribute("aria-busy");
    }
  }

  // ---------- opening a film: the DVD overlay (js/dvd.js) ----------

  function boxAt(index) {
    return els.shelves.querySelectorAll(".dvd")[index] || null;
  }

  /** Opens one film of the list in the DVD overlay. */
  function openMovie(movie, list, index) {
    const films = Array.isArray(list) && list.length ? list : [movie];
    const at = films.indexOf(movie) >= 0 ? films.indexOf(movie) : Number(index) || 0;
    window.DiscoDVD.open(films, at, {
      canRate: Boolean(state.member),
      boxFor: (i) => (films === state.movies ? boxAt(i) : null),
      onClose: ({ ratedSomething }) => {
        if (!ratedSomething) return;
        // The count of stamps changed: read the member again, then restock.
        loadMember().then(() => {
          renderBanner();
          refreshShelf({ toast: true });
        });
      },
    });
  }

  // ---------- Surprise me ----------

  function surprise() {
    const boxes = els.shelves.querySelectorAll(".dvd");
    window.DiscoSurprise.run(boxes, (index) => {
      if (index < 0 || !state.movies[index]) return;
      boxes[index].focus();
      openMovie(state.movies[index], state.movies, index);
    });
  }

  // ---------- start ----------

  els.filtersButton.addEventListener("click", toggleFilters);
  els.genre.addEventListener("change", () => setFilter("genre", els.genre.value));
  els.chipClear.addEventListener("click", () => {
    setFilter("none", "");
    els.filtersButton.focus();
  });
  els.surprise.addEventListener("click", surprise);

  // Signed in or out in another tab: show the shelf of whoever is here now.
  Store.onChange(async (member) => {
    const before = state.member ? state.member.id : null;
    const after = member ? member.id : null;
    if (before === after) return;
    await loadMember();
    renderWho();
    refreshShelf();
  });

  async function start() {
    States.loading(els.state);
    loadFilters();
    await loadMember();
    renderWho();
    await refreshShelf();
  }

  window.DiscoShelfPage = { openMovie, refreshShelf };
  start();
})();
