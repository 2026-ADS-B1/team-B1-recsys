/*
 * The New members corner of the 3D shop: the onboarding (onboarding.html) inside the scene (js/street3d.js).
 *
 * Back-left, left of the desk. On the back wall the STAMP BOARD shows the member's real progress (one box per
 * onboarding_target, stamped = ratings so far; every new rating stamps the next box). Under it a small tasting shelf
 * holds the films to rate as DVD boxes, 12 at a time.
 *
 *   Step 1 (no favourite genres yet): "Pick your aisles", the genres picker on a sheet of paper over the scene.
 *   Step 2: point at or focus a box -> the compact stars and "I haven't seen it" appear over it (HTML, anchored to
 *           the box, nothing moves). "I haven't seen it" swaps that box for the next film; "Load more films"
 *           restocks the shelf; the search finds a film you remember and shows it on the same shelf.
 *   At the target: "Card complete!" on the board, the desk bell, then the walk to your shelf, which restocks.
 *
 * What is kept track of (queue, skipped, rated, search) is js/onboarding-session.js, the same as the 2D page;
 * the rules are js/onboarding-logic.js. Ratings go through js/stars.js and js/store.js.
 *
 *   const welcome = createWelcome(ctx)   ctx: { THREE, scene, camera, L, Store, makeShop, getMember, refreshMember,
 *                                              needsFrame, grayable, reduced, el, goTo, bell, toast }
 *   welcome.prepare()  welcome.show()  welcome.hide()  welcome.pose()  welcome.update(dt)  welcome.layout()
 *   welcome.shop  welcome.open(index)  welcome.moveRight()  welcome.dispose()
 */
export function createWelcome(ctx) {
  const { THREE, scene, camera, L, Store, getMember, refreshMember, needsFrame, grayable, reduced, el } = ctx;
  const O = window.DiscoOnboarding;
  const W = L.WELCOME;
  const SEARCH_DELAY = 300;

  const session = window.DiscoOnboardingSession.create({ Store, apiBase: ctx.apiBase || "" });
  const state = {
    step: 0, // 1 pick your aisles, 2 rate films
    shelf: [], // the film in each box now (null: nothing there)
    suggestions: [], // what the shelf showed before a search
    query: "",
    hover: null,
    pinned: null,
    busy: false,
    finished: false,
    active: false,
    stamp: null, // { index, t }: the stamp coming down
    reserve: [], // the rest of the search results: the next films for swapped boxes while you search
  };
  const swaps = new Map(); // movie_id -> timer: a rated film that is about to leave its box
  let prepared = null;
  let bar = null;
  let paper = null;
  let rate = null; // the overlay with the stars
  let keyList = null;
  let searchTimer = null;
  let searchToken = 0;
  let searchAbort = null;
  let overlayFilm = null;
  let finishTimer = null;

  const shop = ctx.makeShop({ slot: (row, i) => L.welcomeSlot(row, i), plaque: () => null });
  const baseSetHover = shop.setHover;
  shop.setHover = (hit) => {
    baseSetHover(hit);
    state.hover = hit && hit.type === "box" ? hit.index : null;
    syncOverlay();
  };

  // ---------- the stamp board ----------

  const boardCanvas = document.createElement("canvas");
  boardCanvas.width = 1024;
  boardCanvas.height = Math.round(1024 * (W.boardH / W.boardW));
  const boardTexture = new THREE.CanvasTexture(boardCanvas);
  boardTexture.colorSpace = THREE.SRGBColorSpace;
  boardTexture.anisotropy = 4;
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(W.boardW, W.boardH),
    new THREE.MeshStandardMaterial({ map: boardTexture, roughness: 0.7, emissive: new THREE.Color(0xffffff), emissiveMap: boardTexture, emissiveIntensity: 0.3 })
  );
  board.position.set(W.x, W.boardY, W.wallZ + 0.07);
  scene.add(board);
  if (grayable) grayable(board);

  const ease = (t) => 1 - Math.pow(1 - t, 3);

  /** The layout of the boxes on the board for a target: columns, rows and the size of a box (in canvas pixels). */
  function boardGrid(target, w, h) {
    const cols = Math.min(5, Math.max(1, target));
    const rows = Math.ceil(target / cols);
    const gap = 16;
    const top = h * 0.4;
    const size = Math.floor(Math.min((w - 140 - gap * (cols - 1)) / cols, (h * 0.95 - top - gap * (rows - 1)) / rows));
    const left = (w - (cols * size + (cols - 1) * gap)) / 2;
    return { cols, rows, gap, top, size, left };
  }

  function drawBoard() {
    const c = boardCanvas.getContext("2d");
    const w = boardCanvas.width;
    const h = boardCanvas.height;
    const target = session.state.target;
    const filled = session.stampsNow();
    c.fillStyle = "#cdb98d";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#5a4a2c";
    c.lineWidth = 6;
    c.strokeRect(8, 8, w - 16, h - 16);
    c.fillStyle = "#3d2c06";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = '64px "DM Serif Display", Georgia, serif';
    c.fillText("New members", w / 2, h * 0.15);
    c.font = '30px "Special Elite", "Courier New", monospace';
    c.fillText(`Rate ${target} films. Stamp your card.`, w / 2, h * 0.29);
    const grid = boardGrid(target, w, h);
    for (let i = 0; i < target; i += 1) {
      const x = grid.left + (i % grid.cols) * (grid.size + grid.gap);
      const y = grid.top + Math.floor(i / grid.cols) * (grid.size + grid.gap);
      c.strokeStyle = "#5a4a2c";
      c.lineWidth = 4;
      c.setLineDash([8, 6]);
      c.strokeRect(x, y, grid.size, grid.size);
      c.setLineDash([]);
      if (i < filled) {
        const coming = state.stamp && state.stamp.index === i;
        const p = coming ? ease(Math.min(1, state.stamp.t)) : 1;
        stampMark(c, x + grid.size / 2, y + grid.size / 2, grid.size, i, coming ? 1 + (1 - p) * 0.9 : 1, coming ? p : 1);
      } else {
        c.fillStyle = "rgba(61,44,6,0.5)";
        c.font = `${Math.round(grid.size * 0.36)}px "Special Elite", "Courier New", monospace`;
        c.fillText(String(i + 1), x + grid.size / 2, y + grid.size / 2 + 2);
      }
    }
    if (state.finished || O.isComplete(filled, target)) {
      c.save();
      c.translate(w / 2, h * 0.62);
      c.rotate(-0.08);
      c.fillStyle = "rgba(160,30,30,0.93)";
      c.fillRect(-w * 0.42, -h * 0.13, w * 0.84, h * 0.26);
      c.fillStyle = "#fff4d6";
      c.font = '78px "Shrikhand", "DM Serif Display", Georgia, serif';
      c.fillText("Card complete!", 0, 4);
      c.restore();
    }
    boardTexture.needsUpdate = true;
    needsFrame();
  }

  /** A stamp: a red ring with a star, turned a little by hand (always the same turn for the same box). */
  function stampMark(c, cx, cy, size, index, scale, alpha) {
    c.save();
    c.translate(cx, cy);
    c.rotate((O.stampRotation(index, session.state.seed) * Math.PI) / 180);
    c.scale(scale, scale);
    c.globalAlpha = alpha;
    const r = size * 0.4;
    c.strokeStyle = "#a01e1e";
    c.fillStyle = "#a01e1e";
    c.lineWidth = Math.max(4, size * 0.06);
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.stroke();
    c.font = `${Math.round(size * 0.6)}px "Special Elite", "Courier New", monospace`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText("★", 0, 3);
    c.restore();
  }

  function startStamp(index) {
    state.stamp = { index, t: reduced ? 0.5 : 0 }; // reduced motion: shorter, but still seen
  }

  // ---------- the bar ----------

  function setStatus(text) {
    if (bar) bar.note.textContent = text;
  }

  function buildBar() {
    const root = el("div", "shop-bar welcome3d");
    root.hidden = true;
    const row = el("div", "shop-bar__row");
    const title = el("h1", "shop-bar__title", "New members");
    const step = el("span", "welcome3d__step");
    const count = el("span", "welcome3d__count");
    count.setAttribute("aria-live", "polite");

    const search = el("div", "welcome3d__search");
    search.setAttribute("role", "search");
    const label = el("label", "visually-hidden", "Search a film you've seen");
    label.htmlFor = "welcome3d-search";
    const input = el("input", "ob-search__input welcome3d__input");
    input.id = "welcome3d-search";
    input.type = "search";
    input.placeholder = "Search a film you've seen…";
    input.autocomplete = "off";
    input.spellcheck = false;
    const clear = el("button", "ob-search__clear", "×");
    clear.type = "button";
    clear.setAttribute("aria-label", "Clear the search");
    clear.hidden = true;
    search.append(label, input, clear);
    const back = el("button", "button button--secondary button--sm", "Back to suggestions");
    back.type = "button";
    back.hidden = true;

    const more = el("button", "button button--secondary button--sm", "Load more films");
    more.type = "button";
    const later = el("button", "button button--secondary button--sm", "Finish later");
    later.type = "button";
    later.addEventListener("click", () => ctx.goTo("shelf"));

    row.append(title, step, count, search, back, more, later);
    const note = el("p", "shop-bar__note");
    note.setAttribute("role", "status");
    root.append(row, note);
    document.body.appendChild(root);

    input.addEventListener("input", onSearchInput);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") event.preventDefault();
      else if (event.key === "Escape" && input.value) {
        event.preventDefault();
        event.stopPropagation();
        clearSearch();
      }
    });
    clear.addEventListener("click", () => clearSearch(true));
    back.addEventListener("click", () => clearSearch(true));
    more.addEventListener("click", () => {
      if (!state.busy) restock();
    });
    return { root, step, count, search, input, clear, back, more, later, note };
  }

  function syncBar() {
    if (!bar) return;
    const n = session.stampsNow();
    const done = O.isComplete(n, session.state.target);
    bar.step.textContent = state.step === 1 ? "Step 1 of 2" : "Step 2 of 2";
    bar.count.textContent = state.step === 2 || done ? O.progressText(n, session.state.target) : "";
    const rating = state.step === 2 && !done;
    bar.search.hidden = !rating;
    bar.more.hidden = !rating || Boolean(state.query) || !session.canTakeMore();
    bar.back.hidden = !state.query;
    bar.clear.hidden = !bar.input.value;
    bar.later.textContent = done ? "Back to your shelf" : "Finish later";
  }

  // ---------- step 1: pick your aisles ----------

  function buildPaper() {
    const root = el("section", "welcome3d__paper");
    root.hidden = true;
    root.setAttribute("aria-labelledby", "welcome3d-paper-title");
    const h = el("h2", "", "Pick your aisles");
    h.id = "welcome3d-paper-title";
    const hint = el("p", "hint", "Choose 1 to 5 genres you like. We start your shelf there.");
    const genres = el("div");
    const error = el("p", "field__error");
    error.setAttribute("role", "alert");
    error.hidden = true;
    const next = el("button", "button button--primary", "Next");
    next.type = "button";
    next.disabled = true;
    root.append(h, hint, genres, error, next);
    document.body.appendChild(root);
    next.addEventListener("click", async () => {
      error.hidden = true;
      next.disabled = true;
      try {
        await session.setGenres(session.state.picked);
      } catch (e) {
        error.textContent = e && e.detail && e.status !== 0 ? e.detail : "Be kind, rewind. The shop is closed for a moment.";
        error.hidden = false;
        next.disabled = false;
        return;
      }
      await toRating();
    });
    return { root, genres, next, error };
  }

  async function toPickGenres() {
    state.step = 1;
    paper.root.hidden = !state.active;
    bar.root.classList.add("welcome3d--paper");
    setStatus("Rewinding…");
    try {
      const all = await session.loadGenres();
      paper.genres.textContent = "";
      paper.genres.appendChild(
        window.DiscoGenresPicker.render({
          genres: all,
          selected: session.state.picked,
          onChange: (selected) => {
            session.state.picked = selected;
            paper.next.disabled = selected.length < 1 || selected.length > 5;
          },
        })
      );
      paper.next.disabled = session.state.picked.length < 1 || session.state.picked.length > 5;
      setStatus("");
    } catch (e) {
      setStatus("Be kind, rewind. The shop is closed for a moment.");
    }
    syncBar();
  }

  // ---------- step 2: the tasting shelf ----------

  const stickerOf = (movie) => {
    const mine = session.state.mine.get(movie.movie_id);
    return mine === undefined ? null : { top: "", tag: `Seen ★${mine}` };
  };

  function cancelSwaps() {
    swaps.forEach((timer) => window.clearTimeout(timer));
    swaps.clear();
  }

  function stock(list) {
    cancelSwaps();
    state.shelf = list.slice();
    shop.setStock(L.welcomeRows(state.shelf.filter(Boolean)), { stickerOf });
    buildKeyList();
    syncBar();
    needsFrame();
  }

  async function takeMany(count) {
    const list = [];
    for (let i = 0; i < count; i += 1) {
      const film = await session.takeFilm();
      if (!film) break;
      list.push(film);
    }
    return list;
  }

  async function restock() {
    state.busy = true;
    bar.more.disabled = true;
    setStatus("Rewinding…");
    try {
      const films = await takeMany(O.POSTERS_AT_ONCE);
      state.suggestions = films;
      stock(films);
      setStatus(films.length ? "" : "That is every film for your aisles.");
    } catch (e) {
      setStatus("Be kind, rewind. The shop is closed for a moment.");
    } finally {
      state.busy = false;
      bar.more.disabled = false;
      syncBar();
    }
  }

  async function toRating() {
    state.step = 2;
    paper.root.hidden = true;
    bar.root.classList.remove("welcome3d--paper");
    setStatus(`Rate the films you know to fill your card (${session.state.target} stamps). Low ratings count too.`);
    drawBoard();
    syncBar();
    if (O.isComplete(session.stampsNow(), session.state.target)) {
      state.finished = true;
      drawBoard();
      setStatus("Your card is complete!");
      syncBar();
      return;
    }
    if (!state.suggestions.length) await restock();
    else stock(state.query ? state.shelf.filter(Boolean) : state.suggestions.filter(Boolean));
    setStatus(`Rate the films you know to fill your card (${session.state.target} stamps). Low ratings count too.`);
  }

  // ---------- the stars over a box ----------

  function buildRate() {
    const root = el("div", "welcome3d__rate");
    root.hidden = true;
    root.setAttribute("role", "group");
    const slot = el("div", "ob-film__stars");
    const skip = el("button", "ob-film__skip", "I haven't seen it");
    skip.type = "button";
    root.append(slot, skip);
    document.body.appendChild(root);
    skip.addEventListener("click", () => skipFilm(overlayIndex()));
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        const i = overlayIndex();
        state.pinned = null;
        syncOverlay();
        const button = keyList && keyList.children[i] && keyList.children[i].firstChild;
        if (button) button.focus({ preventScroll: true });
      }
    });
    root.addEventListener("focusout", (event) => {
      if (!root.contains(event.relatedTarget) && state.pinned !== null) {
        state.pinned = null;
        syncOverlay();
      }
    });
    return { root, slot, skip };
  }

  const overlayIndex = () => (state.pinned !== null ? state.pinned : state.hover);

  function syncOverlay() {
    if (!rate) return;
    const index = overlayIndex();
    const film = index !== null && state.active && state.step === 2 ? state.shelf[index] : null;
    const rect = film ? shop.screenRect(index) : null;
    if (!film || !rect) {
      rate.root.hidden = true;
      overlayFilm = null;
      return;
    }
    if (overlayFilm !== film) {
      overlayFilm = film;
      rate.slot.textContent = "";
      window.DiscoStars.render(
        rate.slot,
        { movie_id: film.movie_id, title: film.title, my_rating: session.state.mine.has(film.movie_id) ? session.state.mine.get(film.movie_id) : null },
        { canRate: true, compact: true, quiet: true, onChange: (value) => onRated(film, value) }
      );
      rate.root.setAttribute("aria-label", `Rate ${film.title}`);
    }
    const seen = session.state.mine.has(film.movie_id);
    const solo = Boolean(state.query);
    rate.root.classList.toggle("welcome3d__rate--solo", solo);
    rate.skip.hidden = solo;
    rate.skip.style.visibility = seen ? "hidden" : "visible"; // a film you rated keeps its place, so the stars never move
    rate.skip.tabIndex = seen || solo ? -1 : 0;
    // over the lower part of the box; wider than the small box so the stars are easy to hit
    const width = 164;
    const left = Math.min(window.innerWidth - width - 8, Math.max(8, rect.left + rect.width / 2 - width / 2));
    rate.root.style.left = `${left}px`;
    rate.root.style.top = `${Math.min(window.innerHeight - 100, rect.top + rect.height * 0.5)}px`;
    rate.root.style.width = `${width}px`;
    rate.root.hidden = false;
  }

  function onRated(film, value) {
    const result = session.rate(film.movie_id, value);
    const index = state.shelf.indexOf(film);
    if (index >= 0) shop.replaceBox(index, film, { stickerOf, grow: false }); // "Seen ★4" on the box while the stamp lands
    if (index >= 0) scheduleSwap(film, value);
    if (result.added) {
      startStamp(result.now - 1);
      if (ctx.toast) ctx.toast("Rating saved");
    }
    drawBoard();
    buildKeyList();
    syncBar();
    syncOverlay();
    if (result.complete) complete();
  }

  // After a rating the box keeps the film for a moment (you see it was saved), then it gets the next film, in the same
  // slot. A removed rating swaps nothing. The stamp stays on the board.
  function scheduleSwap(film, value) {
    const id = film.movie_id;
    window.clearTimeout(swaps.get(id));
    swaps.delete(id);
    if (!O.shouldSwapAfterRating(value)) return;
    swaps.set(id, window.setTimeout(() => swapRated(film), O.swapDelay(reduced)));
  }

  async function swapRated(film) {
    swaps.delete(film.movie_id);
    const index = state.shelf.indexOf(film);
    if (state.finished) return; // the card is complete: the board and the walk to your shelf take over
    if (index < 0 || !session.state.mine.has(film.movie_id)) return; // the shelf changed, or the rating was removed
    let next = null;
    try {
      next = state.query
        ? O.swapCandidate(state.reserve, state.shelf.filter(Boolean).map((f) => f.movie_id), session.state.mine)
        : await session.takeFilm(); // never shown, skipped or rated before
    } catch (e) {
      /* no new film: the box just goes empty */
    }
    if (state.shelf[index] !== film) return; // the shelf changed while the film was coming
    if (state.query && next) state.reserve = state.reserve.filter((f) => f.movie_id !== next.movie_id);
    state.shelf[index] = next;
    if (!state.query) state.suggestions[index] = next;
    if (next) shop.replaceBox(index, next, { stickerOf, fast: reduced });
    else shop.setHidden(index, true);
    state.pinned = state.pinned === index ? null : state.pinned;
    overlayFilm = null;
    buildKeyList();
    syncBar();
    syncOverlay();
    needsFrame();
  }

  async function skipFilm(index) {
    const film = state.shelf[index];
    if (!film || session.state.mine.has(film.movie_id) || state.query) return;
    session.skip(film.movie_id);
    state.pinned = null;
    let next = null;
    try {
      next = await session.takeFilm();
    } catch (e) {
      /* no new film: the box just goes empty */
    }
    state.shelf[index] = next;
    state.suggestions[index] = next;
    if (next) shop.replaceBox(index, next, { stickerOf });
    else shop.setHidden(index, true);
    overlayFilm = null;
    buildKeyList();
    syncBar();
    syncOverlay();
    const button = keyList && keyList.children[index] && keyList.children[index].firstChild;
    if (button) button.focus({ preventScroll: true });
  }

  // ---------- the keyboard: one button per film ----------

  function buildKeyList() {
    if (!keyList) {
      keyList = el("ul", "visually-hidden");
      keyList.setAttribute("aria-label", "Films to rate");
      document.body.appendChild(keyList);
    }
    keyList.hidden = !state.active || state.step !== 2;
    keyList.textContent = "";
    state.shelf.forEach((film, i) => {
      const item = el("li");
      if (film) {
        const mine = session.state.mine.get(film.movie_id);
        const text = `${film.title}, ${mine === undefined ? "not rated yet" : `your rating ${mine}`}. Press Enter to rate.`;
        const button = el("button", "", text);
        button.type = "button";
        button.addEventListener("focus", () => {
          if (state.pinned === i) return;
          state.pinned = null;
          shop.setHover({ type: "box", index: i, movie: film });
        });
        button.addEventListener("blur", () => {
          if (state.pinned === null) shop.setHover(null);
        });
        button.addEventListener("click", () => api.open(i));
        item.appendChild(button);
      }
      keyList.appendChild(item);
    });
  }

  // ---------- search to rate ----------

  function onSearchInput() {
    window.clearTimeout(searchTimer);
    const text = O.cleanQuery(bar.input.value);
    bar.clear.hidden = !bar.input.value;
    if (!text) {
      clearSearch();
      return;
    }
    searchTimer = window.setTimeout(() => runSearch(text), SEARCH_DELAY);
  }

  async function runSearch(text) {
    const token = (searchToken += 1);
    if (searchAbort) searchAbort.abort();
    searchAbort = typeof AbortController === "function" ? new AbortController() : null;
    if (!O.shouldSearch(text)) {
      setStatus("Keep typing: at least 2 letters.");
      return;
    }
    setStatus("Rewinding…");
    try {
      const all = await session.search(text, searchAbort ? searchAbort.signal : undefined, 2 * O.POSTERS_AT_ONCE);
      if (token !== searchToken) return; // an older query
      const found = all.slice(0, O.POSTERS_AT_ONCE);
      state.query = text;
      state.pinned = null;
      state.reserve = all.slice(O.POSTERS_AT_ONCE); // the next films for the boxes you rate
      stock(found);
      setStatus(found.length ? `Results for “${text}”` : "No films found. Try another title.");
    } catch (e) {
      if (token !== searchToken || (e && e.name === "AbortError")) return;
      setStatus("Be kind, rewind. The shop is closed for a moment.");
    }
  }

  /** Back to the suggestions, exactly as they were. */
  function clearSearch(clearText) {
    window.clearTimeout(searchTimer);
    searchToken += 1;
    if (searchAbort) searchAbort.abort();
    searchAbort = null;
    if (clearText) bar.input.value = "";
    if (!state.query) {
      syncBar();
      return;
    }
    state.query = "";
    state.reserve = [];
    state.pinned = null;
    restoreSuggestions();
    setStatus(`Rate the films you know to fill your card (${session.state.target} stamps). Low ratings count too.`);
    if (clearText) bar.input.focus({ preventScroll: true });
  }

  /** The suggestions as they were, except the films you rated while searching: those boxes get the next film. */
  async function restoreSuggestions() {
    const list = state.suggestions.filter(Boolean);
    stock(list);
    for (let i = 0; i < list.length; i += 1) {
      if (!session.state.mine.has(list[i].movie_id)) continue;
      let next = null;
      try {
        next = await session.takeFilm();
      } catch (e) {
        /* no new film */
      }
      if (state.query || state.shelf[i] !== list[i]) return; // another search or shelf took over
      state.shelf[i] = next;
      state.suggestions = state.shelf.slice();
      if (next) shop.replaceBox(i, next, { stickerOf, fast: reduced });
      else shop.setHidden(i, true);
    }
    buildKeyList();
    syncBar();
  }

  // ---------- complete ----------

  function complete() {
    if (state.finished) return;
    state.finished = true;
    state.pinned = null;
    syncOverlay();
    setStatus("Card complete!");
    if (ctx.bell) ctx.bell(); // the brass bell on the desk (only with the music on)
    drawBoard();
    syncBar();
    // let the last stamp land, then walk to the shelf, which restocks with your own picks
    finishTimer = window.setTimeout(() => ctx.goTo("shelf", { toast: "Your shelf has been restocked" }), reduced ? 1400 : 2200);
  }

  // ---------- the place ----------

  async function load() {
    if (!bar) bar = buildBar();
    if (!paper) paper = buildPaper();
    if (!rate) rate = buildRate();
    const member = (await refreshMember()) || getMember();
    if (!member) return;
    await session.start(member);
    state.finished = O.isComplete(session.stampsNow(), session.state.target);
    drawBoard();
    if (O.stepFor(session.state.member) === 1) await toPickGenres();
    else await toRating();
  }

  const api = {
    shop,
    prepare() {
      prepared = load();
      prepared.catch((e) => console.warn("street3d: the New members corner could not be prepared", e));
      return prepared;
    },
    show() {
      state.active = true;
      if (bar) bar.root.hidden = false;
      if (paper) paper.root.hidden = state.step !== 1;
      if (keyList) keyList.hidden = state.step !== 2;
      drawBoard();
      needsFrame();
    },
    hide() {
      state.active = false;
      state.pinned = null;
      state.hover = null;
      window.clearTimeout(finishTimer);
      cancelSwaps();
      [bar && bar.root, paper && paper.root, rate && rate.root].forEach((node) => node && (node.hidden = true));
      if (keyList) keyList.hidden = true;
    },
    pose: () => L.welcomePose(window.innerWidth, window.innerHeight),
    update(dt) {
      shop.update(dt);
      if (state.stamp) {
        state.stamp.t += dt / (reduced ? 0.25 : 0.45);
        if (state.stamp.t >= 1) state.stamp = null;
        drawBoard();
      }
    },
    /** The window or the camera changed: the stars follow their box. */
    layout() {
      syncOverlay();
    },
    covered: false,
    moveRight() {},
    open(index) {
      if (!state.shelf[index]) return;
      state.pinned = index;
      shop.setHover({ type: "box", index, movie: state.shelf[index] });
      syncOverlay();
      const handle = rate && rate.slot.querySelector("[role=slider], button");
      if (handle) handle.focus({ preventScroll: true });
    },
    dispose() {
      window.clearTimeout(searchTimer);
      window.clearTimeout(finishTimer);
      cancelSwaps();
      if (searchAbort) searchAbort.abort();
      shop.dispose();
      scene.remove(board);
      board.geometry.dispose();
      board.material.dispose();
      boardTexture.dispose();
      [bar && bar.root, paper && paper.root, rate && rate.root, keyList].forEach((node) => node && node.remove());
    },
  };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => drawBoard());
  return api;
}
