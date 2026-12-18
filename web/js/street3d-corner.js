/*
 * Your films as a corner of the 3D shop (js/street3d.js, 01_DESIGN.md §12).
 *
 * At the back of the shop, right of the desk, behind the aisle: on the BACK wall your member card hangs in
 * a frame (the real markup of js/card.js, laid over the 3D scene as HTML and scaled to the frame, in your room)
 * and a chalkboard shows the four stats of js/stats.js; on the RIGHT wall your rated films stand as DVD boxes with
 * the mustard "your rating" sticker. The camera stands in the middle and turns between the two walls.
 *
 * What is shown and how it is filtered and sorted is js/stats.js, the same as films.js: All / Favourites (4★+) /
 * Genre and Recent / Your rating / Title. 14 films fit on the wall, the next 14 are another "shelf" (← →).
 * Re-rating in the DVD case reads the ratings again: the stats and the shelf follow.
 * Edit your card and Edit favourite genres go to the counter (js/street3d.js, the papers of js/card-editor.js).
 *
 *   const corner = createCorner(ctx)    ctx: { THREE, scene, camera, L, Store, logic, stats, makeShop, getMember,
 *                                             openCase, needsFrame, grayable, reduced, el, editCard, goTo }
 *   corner.prepare()  corner.show()  corner.hide()  corner.pose()  corner.update(dt)
 *   corner.moveRight(m)  corner.turn()  corner.open(index)  corner.shop  corner.dispose()
 */
export function createCorner(ctx) {
  const { THREE, scene, camera, L, Store, logic, stats: S, getMember, openCase, needsFrame, grayable, reduced, el } = ctx;
  const Card = window.DiscoCard;
  const Member = window.DiscoMember;

  const shop = ctx.makeShop({
    slot: (row, i) => L.cornerSlot(row, i),
    plaque: () => null,
  });

  const state = { ratings: [], details: new Map(), detailsReady: false, filter: "all", genre: "", sort: "recent", page: 1 };
  let films = []; // every film of the member after the filter and the sort
  let shown = []; // the films of the shelf on screen (the DVD case goes through them)
  let active = false;
  let prepared = null;
  let loadId = 0;
  let bar = null;
  let keyList = null;

  // ---------- the chalkboard ----------

  const BOARD = { w: 1.14, h: 0.92, x: 4.2, y: 1.55 };
  const boardCanvas = document.createElement("canvas");
  boardCanvas.width = 1024;
  boardCanvas.height = Math.round(1024 * (BOARD.h / BOARD.w));
  const boardTexture = new THREE.CanvasTexture(boardCanvas);
  boardTexture.colorSpace = THREE.SRGBColorSpace;
  boardTexture.anisotropy = 4;
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(BOARD.w, BOARD.h),
    new THREE.MeshStandardMaterial({ map: boardTexture, roughness: 0.9, emissive: new THREE.Color(0xffffff), emissiveMap: boardTexture, emissiveIntensity: 0.22 })
  );
  board.position.set(BOARD.x, BOARD.y, L.CORNER.backZ + 0.065);
  scene.add(board);
  if (grayable) grayable(board);

  function chalk(c, text, x, y, size, align, font) {
    c.fillStyle = "#f1efe6";
    c.textAlign = align || "left";
    c.textBaseline = "middle";
    c.font = `${size}px ${font || '"Special Elite", "Courier New", monospace'}`;
    c.fillText(text, x, y);
  }

  /** One line of chalk that always fits: the size shrinks (down to 60%) until the text is inside maxWidth. */
  function fitChalk(c, text, x, y, maxWidth, size, align, font) {
    let px = size;
    const family = font || '"Special Elite", "Courier New", monospace';
    c.font = `${px}px ${family}`;
    while (c.measureText(text).width > maxWidth && px > size * 0.6) {
      px -= 1;
      c.font = `${px}px ${family}`;
    }
    chalk(c, text, x, y, px, align, font);
  }

  /** The four stats of films.html (js/stats.js), written in chalk. Every text stays inside its column. */
  function drawBoard() {
    const c = boardCanvas.getContext("2d");
    const w = boardCanvas.width;
    const h = boardCanvas.height;
    c.fillStyle = "#223229";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "rgba(255,255,255,0.08)";
    for (let i = 0; i < 60; i++) {
      c.lineWidth = 1 + (i % 3);
      c.beginPath();
      c.moveTo((i * 97) % w, (i * 53) % h);
      c.lineTo(((i * 97) % w) + 180, ((i * 53) % h) + 20 - (i % 40));
      c.stroke();
    }
    chalk(c, "Your stats", w / 2, 62, 62, "center", '"Covered By Your Grace", "Comic Sans MS", cursive');
    c.strokeStyle = "rgba(241,239,230,0.7)";
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(60, 104);
    c.lineTo(w - 60, 104);
    c.moveTo(w / 2, 130);
    c.lineTo(w / 2, h - 40);
    c.moveTo(60, h / 2 + 52);
    c.lineTo(w - 60, h / 2 + 52);
    c.stroke();

    const ratings = state.ratings;
    const left = 70;
    const right = w / 2 + 50;
    const column = w / 2 - 110; // the width of each column
    // 1. films rated: "10 films" and "average 4.5★" on two lines
    fitChalk(c, "FILMS RATED", left, 150, column, 30);
    const [count, average] = S.filmsSummary(ratings).split(" · ");
    fitChalk(c, count, left, 205, column, 44);
    if (average) fitChalk(c, average, left, 252, column, 36);
    // 2. the spread, as bars
    fitChalk(c, "RATING SPREAD", right, 150, column, 30);
    const bars = S.spread(ratings);
    const max = Math.max(1, ...bars.map((b) => b.count));
    const bx = right;
    const by = h / 2 + 12;
    const bh = 130;
    const pitch = column / bars.length;
    bars.forEach((bar, i) => {
      const height = (bar.count / max) * bh;
      c.fillStyle = "#f1efe6";
      c.fillRect(bx + i * pitch, by - height, pitch * 0.68, Math.max(height, bar.count ? 4 : 1));
    });
    chalk(c, "0.5★", bx, by + 30, 22);
    chalk(c, "5★", bx + column, by + 30, 22, "right");
    // 3. kinder or tougher than the shop
    fitChalk(c, "TOUGHER OR KINDER", left, h / 2 + 88, column, 28);
    fitChalk(c, "THAN THE SHOP", left, h / 2 + 118, column, 28);
    const kind = state.detailsReady ? S.kindness(ratings, state.details).text : "Rewinding…";
    wrapChalk(c, kind, left, h / 2 + 175, column, 32, 40);
    // 4. hours of cinema
    fitChalk(c, "HOURS OF CINEMA", right, h / 2 + 92, column, 28);
    fitChalk(c, state.detailsReady ? `${S.hoursOfCinema(ratings, state.details).toLocaleString("en-US")} h` : "Rewinding…", right, h / 2 + 175, column, 76, "left", '"Covered By Your Grace", "Comic Sans MS", cursive');
    boardTexture.needsUpdate = true;
    needsFrame();
  }

  function wrapChalk(c, text, x, y, width, size, lineHeight) {
    c.font = `${size}px "Special Elite", "Courier New", monospace`;
    let line = "";
    let row = 0;
    String(text)
      .split(" ")
      .forEach((word) => {
        const test = `${line} ${word}`.trim();
        if (c.measureText(test).width > width && line) {
          chalk(c, line, x, y + row * lineHeight, size);
          row += 1;
          line = word;
        } else line = test;
      });
    chalk(c, line, x, y + row * lineHeight, size);
  }

  // ---------- your card, framed (the real markup of js/card.js, laid over the scene) ----------

  const cardBox = el("div", "corner-card");
  cardBox.hidden = true;
  cardBox.setAttribute("role", "group");
  cardBox.setAttribute("aria-label", "Your member card");
  document.body.appendChild(cardBox);
  const CARD_PX = 432; // the big card at 18 px
  const frame = { x: 2.85, y: 1.55, z: L.CORNER.backZ + 0.07, width: 0.98 };
  const pa = new THREE.Vector3();
  const pb = new THREE.Vector3();

  function renderCard() {
    const member = getMember();
    cardBox.textContent = "";
    if (!member) return;
    cardBox.appendChild(Card.render(Object.assign({}, member, { taste: Member.tasteOf(state.ratings, state.details) }), { size: "big" }));
  }

  /** Lays the card over its frame: the camera faces the back wall, so a move and a scale are enough. */
  function placeCard(visible) {
    if (!visible) {
      cardBox.style.opacity = "0";
      cardBox.style.pointerEvents = "none";
      return;
    }
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    pa.set(frame.x - frame.width / 2, frame.y, frame.z).project(camera);
    pb.set(frame.x + frame.width / 2, frame.y, frame.z).project(camera);
    const width = ((pb.x - pa.x) / 2) * window.innerWidth;
    const cx = (((pa.x + pb.x) / 2 + 1) / 2) * window.innerWidth;
    const cy = ((1 - pa.y) / 2) * window.innerHeight;
    const k = width / CARD_PX;
    // transform-origin is the top left corner: the card is scaled first, then moved so that its middle is on the frame
    cardBox.style.transform = `translate(${cx - (CARD_PX * k) / 2}px, ${cy - ((CARD_PX / 1.586) * k) / 2}px) scale(${k})`;
    cardBox.style.opacity = "1";
    cardBox.style.pointerEvents = "auto";
  }

  // ---------- data ----------

  async function loadDetails(id) {
    const missing = state.ratings.filter((r) => !state.details.has(r.movie_id));
    await S.mapLimit(missing, 6, async (r) => {
      state.details.set(r.movie_id, await Store.movieDetails(r.movie_id, { title: r.title }));
    });
    if (id !== loadId) return;
    state.detailsReady = true;
  }

  function stickerOf(movie) {
    return L.stickersFor(movie, { logic, mine: true });
  }

  /** Puts the films of the page on the wall and brings the bar, the chalkboard and the card up to date. */
  function render(options) {
    const all = S.toFilms(state.ratings, state.details);
    if (state.filter === "genre") {
      const genres = S.genresOf(all);
      if (!genres.includes(state.genre)) state.genre = genres[0] || "";
    }
    films = S.sortFilms(S.filterFilms(all, { filter: state.filter, genre: state.genre }), state.sort);
    const page = L.pageSlice(films, state.page, L.CORNER.pageSize);
    state.page = page.page;
    shown = page.items;
    shop.setStock(L.cornerRows(shown), { stickerOf });
    drawBoard();
    renderCard();
    syncBar(page, all);
    buildKeyboardList();
    if (!(options && options.keepStatus)) setStatus(films.length ? "" : state.ratings.length ? "No films on this shelf with this filter." : "");
    needsFrame();
  }

  async function load() {
    const id = ++loadId;
    state.detailsReady = false;
    setStatus("Rewinding…");
    try {
      state.ratings = await Store.ratings();
    } catch (e) {
      if (id !== loadId) return;
      console.warn("street3d: your films could not be loaded", e);
      state.ratings = [];
      setStatus("Be kind, rewind. The shop is closed for a moment.");
      render({ keepStatus: true });
      return;
    }
    if (id !== loadId) return;
    render();
    try {
      await loadDetails(id);
    } catch (e) {
      console.warn("street3d: the details of your films could not be loaded", e);
      if (id === loadId) state.detailsReady = false;
    }
    if (id !== loadId) return;
    render({ keepStatus: true }); // the stats and the genres need the details
    setStatus(films.length ? "" : state.ratings.length ? "No films on this shelf with this filter." : "");
  }

  // ---------- the bar ----------

  function setStatus(text) {
    if (bar) bar.status.textContent = text;
  }

  /** A label with a long and a short form (the short one on narrower windows, css); the full name is the accessible name. */
  function setLabel(node, long, short, full) {
    let a = node.querySelector(":scope > .bar-long");
    let b = node.querySelector(":scope > .bar-short");
    if (!a) {
      node.textContent = "";
      a = el("span", "bar-long");
      b = el("span", "bar-short");
      node.append(a, b);
    }
    a.textContent = long;
    b.textContent = short;
    if (full) node.setAttribute("aria-label", full);
    else node.removeAttribute("aria-label");
  }

  // The bar is ONE row like the catalogue bar: Your films · All / Favourites / Genre · (genre) · Recent · ← Shelf 1 of 2 → ·
  // Card and stats · Edit ▾. On narrower windows the labels get short (the full name stays the aria-label).
  function buildBar() {
    const root = el("div", "shop-bar corner3d");
    root.hidden = true;
    const row = el("div", "shop-bar__row");
    const title = el("h1", "shop-bar__title", "Your films");
    const filterGroup = el("div", "corner3d__group");
    filterGroup.setAttribute("role", "group");
    filterGroup.setAttribute("aria-label", "Filter");
    const chips = {};
    [
      ["all", "All", "All", "All your films"],
      ["favourites", "Favourites (4★+)", "4★+", "Favourites, 4 stars and more"],
      ["genre", "Genre", "Genre", "A genre"],
    ].forEach(([id, long, short, full]) => {
      const chip = el("button", "genre-chip");
      chip.type = "button";
      setLabel(chip, long, short, full);
      chip.setAttribute("aria-pressed", id === "all" ? "true" : "false");
      chip.addEventListener("click", () => {
        state.filter = id;
        state.page = 1;
        render();
      });
      chips[id] = chip;
      filterGroup.appendChild(chip);
    });
    const genre = el("select");
    genre.id = "corner3d-genre";
    genre.setAttribute("aria-label", "Genre");
    genre.hidden = true;
    genre.addEventListener("change", () => {
      state.genre = genre.value;
      state.page = 1;
      render();
    });
    const sort = el("select");
    sort.id = "corner3d-sort";
    sort.setAttribute("aria-label", "Sort");
    [
      ["recent", "Recent"],
      ["rating", "Your rating"],
      ["title", "Title"],
    ].forEach(([value, text]) => {
      const option = el("option", "", text);
      option.value = value;
      sort.appendChild(option);
    });
    sort.addEventListener("change", () => {
      state.sort = sort.value;
      state.page = 1;
      render();
    });
    const pager = el("span", "aisle3d__pager");
    const previous = el("button", "button button--secondary button--sm", "←");
    previous.type = "button";
    previous.setAttribute("aria-label", "Previous shelf");
    const pageText = el("span", "pager__text");
    pageText.setAttribute("role", "status");
    const next = el("button", "button button--secondary button--sm", "→");
    next.type = "button";
    next.setAttribute("aria-label", "Next shelf");
    pager.append(previous, pageText, next);
    previous.addEventListener("click", () => {
      state.page -= 1;
      render();
    });
    next.addEventListener("click", () => {
      state.page += 1;
      render();
    });
    const turn = el("button", "button button--secondary button--sm");
    turn.type = "button";
    turn.addEventListener("click", () => api.turn());

    // Edit your card and Edit favourite genres: a small menu at the end of the row
    const edit = el("div", "corner3d__edit");
    const editButton = el("button", "button button--secondary button--sm");
    editButton.type = "button";
    setLabel(editButton, "Edit ▾", "Edit ▾", "Edit your card or your favourite genres");
    editButton.setAttribute("aria-haspopup", "menu");
    editButton.setAttribute("aria-expanded", "false");
    const menu = el("div", "corner3d__menu");
    menu.setAttribute("role", "menu");
    menu.hidden = true;
    const closeMenu = (focusButton) => {
      menu.hidden = true;
      editButton.setAttribute("aria-expanded", "false");
      document.removeEventListener("click", onOutside, true);
      if (focusButton) editButton.focus();
    };
    const onOutside = (event) => {
      if (!edit.contains(event.target)) closeMenu(false);
    };
    [
      ["Edit your card", () => ctx.editCard()],
      ["Edit favourite genres", () => ctx.editCard({ genres: true })],
    ].forEach(([text, run]) => {
      const item = el("button", "corner3d__item", text);
      item.type = "button";
      item.setAttribute("role", "menuitem");
      item.addEventListener("click", () => {
        closeMenu(false);
        run();
      });
      menu.appendChild(item);
    });
    editButton.addEventListener("click", () => {
      if (!menu.hidden) return closeMenu(true);
      menu.hidden = false;
      editButton.setAttribute("aria-expanded", "true");
      document.addEventListener("click", onOutside, true);
      menu.querySelector("button").focus();
    });
    edit.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !menu.hidden) {
        event.stopPropagation();
        closeMenu(true);
      }
    });
    edit.append(editButton, menu);

    row.append(title, filterGroup, genre, sort, pager, turn, edit);
    const status = el("p", "shop-bar__note"); // messages go under the row, so that the row never grows
    status.setAttribute("role", "status");

    const empty = el("div", "panel corner3d__empty");
    empty.hidden = true;
    empty.append(el("p", "", "Your shelf at home is empty. Rate a few films to fill it."));
    const browse = el("button", "button button--primary", "Browse the catalogue");
    browse.type = "button";
    browse.addEventListener("click", () => ctx.goTo("aisle"));
    empty.appendChild(browse);

    root.append(row, status, empty);
    document.body.appendChild(root);
    return { root, chips, genre, sort, pager, previous, next, pageText, turn, status, empty, closeMenu };
  }

  function syncTurn() {
    if (!bar) return;
    if (turnTarget < 0.5) setLabel(bar.turn, "⟲ Your films", "⟲ Films", "Turn to your films");
    else setLabel(bar.turn, "⟲ Card and stats", "⟲ Card", "Turn to your card and stats");
  }

  function syncBar(page, all) {
    if (!bar) return;
    Object.keys(bar.chips).forEach((id) => {
      const on = id === state.filter;
      bar.chips[id].setAttribute("aria-pressed", String(on));
      bar.chips[id].classList.toggle("genre-chip--on", on);
    });
    bar.genre.hidden = state.filter !== "genre";
    if (!bar.genre.hidden) {
      bar.genre.textContent = "";
      S.genresOf(all).forEach((g) => {
        const option = el("option", "", g);
        option.value = g;
        bar.genre.appendChild(option);
      });
      bar.genre.value = state.genre;
    }
    bar.sort.value = state.sort;
    bar.pager.hidden = !page || page.pages === 1;
    if (page) {
      setLabel(bar.pageText, `Shelf ${page.page} of ${page.pages}`, `${page.page}/${page.pages}`, `Shelf ${page.page} of ${page.pages}`);
      bar.previous.disabled = page.page <= 1;
      bar.next.disabled = page.page >= page.pages;
    }
    const none = state.ratings.length === 0;
    bar.empty.hidden = !none || !active;
    [bar.pager, bar.sort].forEach((node) => node && (node.hidden = node.hidden || none));
    syncTurn();
  }

  function buildKeyboardList() {
    if (!keyList) {
      keyList = el("ul", "visually-hidden");
      keyList.setAttribute("aria-label", "Your rated films");
      document.body.appendChild(keyList);
    }
    keyList.hidden = !active;
    keyList.textContent = "";
    shown.forEach((movie, i) => {
      const item = el("li");
      const button = el("button", "", `${movie.title}${Number.isInteger(movie.year) ? ` (${movie.year})` : ""}, your rating ${movie.my_rating} ${movie.my_rating === 1 ? "star" : "stars"}`);
      button.type = "button";
      button.addEventListener("focus", () => {
        turnTarget = 1;
        shop.setHover({ type: "box", index: i, movie });
        needsFrame();
      });
      button.addEventListener("blur", () => shop.setHover(null));
      button.addEventListener("click", () => api.open(i));
      item.appendChild(button);
      keyList.appendChild(item);
    });
  }

  // ---------- the camera: it turns between the card and the films ----------

  let turnNow = 1;
  let turnTarget = 1;

  const api = {
    shop,
    prepare() {
      if (prepared) return prepared;
      prepared = (async () => {
        if (!bar) bar = buildBar();
        await load();
      })();
      prepared.catch(() => {
        prepared = null;
      });
      return prepared;
    },
    show() {
      active = true;
      if (bar) {
        bar.root.hidden = false;
        syncBar(L.pageSlice(films, state.page, L.CORNER.pageSize), S.toFilms(state.ratings, state.details));
      }
      if (keyList) keyList.hidden = false;
      needsFrame();
    },
    hide() {
      active = false;
      if (bar) {
        bar.root.hidden = true;
        bar.closeMenu(false);
      }
      if (keyList) keyList.hidden = true;
      placeCard(false);
      cardBox.hidden = true;
    },
    setCamera(turn) {
      turnNow = turnTarget = turn == null ? 1 : turn;
    },
    pose() {
      return L.cornerPose(turnNow);
    },
    update(dt) {
      shop.update(dt);
      turnNow += (turnTarget - turnNow) * Math.min(1, dt * (reduced ? 6.5 : 5));
      if (Math.abs(turnTarget - turnNow) < 0.0005) turnNow = turnTarget;
    },
    /** Called by js/street3d.js after the camera moved: the card is only laid over its frame while you look at the back wall. */
    layoutCard() {
      cardBox.hidden = !active;
      if (active) placeCard(turnNow < 0.03 && !api.covered);
    },
    covered: false, // the DVD case or a dialog is open over the scene
    /** Nothing to walk along: the wall is in view; a nudge turns the camera a little instead (kept simple). */
    moveRight() {},
    turn() {
      turnTarget = turnTarget < 0.5 ? 1 : 0;
      syncTurn();
      needsFrame();
    },
    get turned() {
      return turnTarget;
    },
    open(index) {
      if (!shown[index]) return;
      openCase({
        shop,
        list: shown,
        index,
        canRate: true,
        onRated: async () => {
          if (ctx.refreshMember) await ctx.refreshMember();
          await load();
        },
      });
    },
    /** The card, the room or the genres changed: draw the card again. */
    memberChanged() {
      renderCard();
      needsFrame();
    },
    dispose() {
      loadId += 1;
      shop.dispose();
      scene.remove(board);
      board.geometry.dispose();
      board.material.dispose();
      boardTexture.dispose();
      [bar && bar.root, keyList, cardBox].forEach((node) => node && node.remove());
    },
  };
  return api;
}
