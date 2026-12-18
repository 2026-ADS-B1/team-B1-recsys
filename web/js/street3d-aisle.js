/*
 * The catalogue as an aisle of the 3D shop (js/street3d.js, 01_DESIGN.md §10).
 *
 * Two facing shelf units (built with the rest of the shop, see L.AISLE in js/street-logic.js) and the camera in
 * the middle, looking at one unit at a time: "Turn around" (or the up and down keys) looks at the other one.
 * The 20 films of a page of GET /movies stand on them as DVD boxes with their posters (the atlas of
 * js/street3d-shop.js), with the TOP and Seen stickers of the 2D catalogue. A hanging sign says where
 * you are, like the 2D heading: "The whole shop", "Aisle · Sci-Fi", "Aisle · Sci-Fi +2".
 *
 * What is asked and what comes back is js/catalogue-query.js, the same as catalogue.js uses: search, Director,
 * Decade, Genre (checkboxes), Sort, and "Shelf N of M" with the arrows. A change of filter restocks the shelves
 * (the old boxes drop out, the new ones grow in); the next page is another stretch of the aisle, so the
 * camera walks further down (and back again with the page after).
 *
 *   const aisle = createAisle(ctx)       ctx: { THREE, scene, camera, L, Store, logic, makeShop, getJson, getMember,
 *                                              openCase, needsFrame, grayable, reduced, el }
 *   aisle.prepare()   builds the bar, asks for the genres, the ratings and the first page
 *   aisle.show() / aisle.hide()          the bar, the keyboard list
 *   aisle.pose()      { pos, look } of the camera now       aisle.update(dt)   the walk along the aisle
 *   aisle.moveRight(m) / aisle.turn()    stroll and turn around
 *   aisle.shop        the boxes (pick, hover, screenRect)   aisle.open(index)   the DVD case
 *   aisle.dispose()
 */
export function createAisle(ctx) {
  const { THREE, scene, L, Store, logic, getMember, openCase, needsFrame, grayable, reduced, el } = ctx;

  let stretch = 0;
  const shop = ctx.makeShop({
    slot: (row, i) => L.aisleSlot(row, i, stretch),
    plaque: () => null, // the sign over the units says what is on them
  });

  // ---------- signs ----------

  function signTexture(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return { canvas, texture };
  }

  function drawPlaque(canvas, texture, title, sub) {
    const c = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    c.fillStyle = "#1c1612";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#c8a76e";
    c.lineWidth = Math.max(3, h * 0.04);
    c.strokeRect(c.lineWidth, c.lineWidth, w - c.lineWidth * 2, h - c.lineWidth * 2);
    c.fillStyle = "#e8d3a2";
    c.textAlign = "center";
    c.textBaseline = "middle";
    let size = Math.round(h * (sub ? 0.5 : 0.62));
    c.font = `${size}px "DM Serif Display", Georgia, serif`;
    while (c.measureText(title).width > w * 0.9 && size > 12) {
      size -= 2;
      c.font = `${size}px "DM Serif Display", Georgia, serif`;
    }
    c.fillText(title, w / 2, sub ? h * 0.42 : h / 2 + 2);
    if (sub) {
      c.font = `${Math.round(h * 0.17)}px "Special Elite", "Courier New", monospace`;
      c.fillStyle = "#b99d6a";
      c.fillText(sub, w / 2, h * 0.82);
    }
    texture.needsUpdate = true;
  }

  function plaque(width, height, px, rotationY) {
    const { canvas, texture } = signTexture(px, Math.round(px * (height / width)));
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshStandardMaterial({ map: texture, roughness: 0.6, emissive: new THREE.Color(0xffffff), emissiveMap: texture, emissiveIntensity: 0.3 })
    );
    mesh.rotation.y = rotationY;
    scene.add(mesh);
    return { mesh, canvas, texture };
  }

  // On the headers of the two units (they follow the stretch you are in) and over the entrance.
  const headers = [
    plaque(2.4, 0.26, 1536, Math.PI / 2), // west unit, faces +x
    plaque(2.4, 0.26, 1536, -Math.PI / 2), // east unit, faces -x
  ];
  // the front of the header beam of each unit (see the static shop in js/street3d.js), a hair in front of it
  headers[0].mesh.position.set(L.AISLE.westFront - 0.21 + 0.26 + 0.005, 2.36, L.AISLE.stretchZ[0]);
  headers[1].mesh.position.set(L.AISLE.eastFront + 0.21 - 0.26 - 0.005, 2.36, L.AISLE.stretchZ[0]);
  const entrance = plaque(1.7, 0.5, 768, 0);
  entrance.mesh.position.set(L.AISLE.x, 2.95, L.AISLE.zNear + 0.05);
  drawPlaque(entrance.canvas, entrance.texture, "Catalogue", "every film in the shop");
  const wires = [-0.7, 0.7].map((dx) => {
    const wire = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.6, 0.012), new THREE.MeshStandardMaterial({ color: 0xcfa968, metalness: 0.8, roughness: 0.3 }));
    wire.position.set(L.AISLE.x + dx, 3.25, L.AISLE.zNear + 0.05);
    scene.add(wire);
    return wire;
  });
  if (grayable) [headers[0].mesh, headers[1].mesh, entrance.mesh, ...wires].forEach((m) => grayable(m));

  function setSigns(title) {
    headers.forEach((h) => drawPlaque(h.canvas, h.texture, title, ""));
    needsFrame();
  }
  setSigns("The whole shop");

  // ---------- the questions and the answers (js/catalogue-query.js, the same as the 2D catalogue) ----------

  let movies = []; // the films of the page on screen, in order (the DVD case goes through them)
  let seen = new Map(); // movie_id -> the member's rating
  let status = null;
  let bar = null;
  let pageInfo = null;
  let active = false;
  let prepared = null;
  let genresLoaded = false;

  const query = window.DiscoCatalogueQuery.create({
    logic,
    fetchJson: (path) => ctx.getJson(path),
    onChange: () => syncBar(),
    onLoading: (on) => {
      if (!bar) return;
      bar.root.classList.toggle("is-busy", on);
      if (on) bar.status.textContent = "Rewinding…";
    },
    onResult: (result) => stock(result),
    onEmpty: ({ hint }) => stockEmpty(hint),
    onError: (error) => {
      console.warn("street3d: the aisle could not be stocked", error);
      if (!bar) return;
      bar.status.textContent = "Be kind, rewind. The shop is closed for a moment.";
      const retry = el("button", "button--link", " Try again");
      retry.type = "button";
      retry.addEventListener("click", () => query.load());
      bar.status.appendChild(retry);
    },
  });

  function stickerOf(movie) {
    return L.stickersFor(movie, { logic, ratings: seen });
  }

  function withMyRatings(list) {
    list.forEach((film) => {
      film.my_rating = seen.has(film.movie_id) ? seen.get(film.movie_id) : null;
    });
    return list;
  }

  function stock(result) {
    movies = withMyRatings(result.movies);
    pageInfo = result.info;
    const next = L.aisleStretch(result.info.page);
    const moved = next !== stretch;
    stretch = next;
    zRange = L.aisleStrollRange(stretch);
    if (moved) zTarget = L.AISLE.stretchZ[stretch]; // the camera walks further down the aisle (or back)
    else zTarget = Math.max(zRange.min, Math.min(zRange.max, zTarget));
    headers.forEach((h) => (h.mesh.position.z = L.AISLE.stretchZ[stretch]));
    shop.setStock(L.aisleRows(movies), { stickerOf });
    setSigns(query.title());
    if (bar) {
      bar.status.textContent = "";
      bar.summary.textContent = result.summary;
    }
    syncBar();
    buildKeyboardList();
    needsFrame();
  }

  function stockEmpty(hint) {
    movies = [];
    pageInfo = null;
    shop.setStock(L.aisleRows([]), {});
    setSigns(query.title());
    if (bar) {
      bar.status.textContent = "This aisle is empty. " + hint;
      bar.summary.textContent = "";
    }
    syncBar();
    buildKeyboardList();
    needsFrame();
  }

  async function loadSeen() {
    const member = getMember();
    if (!member) {
      seen = new Map();
      return;
    }
    try {
      seen = logic.ratingsById(await Store.ratings());
    } catch (e) {
      if (!e || e.status !== 401) console.warn("street3d: your ratings could not be loaded for the stickers", e);
      seen = new Map();
    }
  }

  // ---------- the bar over the scene ----------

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

  function field(labelText, control, className) {
    const box = el("div", `field ${className || ""}`.trim());
    const label = el("label", "", labelText);
    control.id = control.id || `aisle3d-${labelText.toLowerCase().replace(/[^a-z]+/g, "-")}`;
    label.htmlFor = control.id;
    box.append(label, control);
    return box;
  }

  function buildBar() {
    const root = el("div", "shop-bar aisle3d");
    root.hidden = true;
    const row = el("div", "shop-bar__row");
    const title = el("h1", "shop-bar__title", "The whole shop");
    // the sign that walks you back to your shelf wall
    const back = el("button", "button button--secondary button--sm");
    back.type = "button";
    back.addEventListener("click", () => ctx.goTo("shelf"));
    const filters = el("button", "button button--secondary button--sm", "Filters");
    filters.type = "button";
    filters.setAttribute("aria-expanded", "false");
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
    const turn = el("button", "button button--secondary button--sm");
    turn.type = "button";
    setLabel(turn, "⟲ Turn around", "⟲", "Turn around to the shelves on the other side of the aisle");
    const summary = el("span", "shop-bar__status aisle3d__summary");
    const status = el("p", "shop-bar__note"); // messages go under the row, so that the row never grows
    status.setAttribute("role", "status");
    row.append(title, back, filters, pager, turn, summary);

    const panel = el("div", "panel aisle3d__filters");
    panel.hidden = true;
    const search = el("input");
    search.type = "search";
    search.placeholder = "e.g. toy story";
    search.autocomplete = "off";
    search.id = "aisle3d-search";
    const director = el("input");
    director.type = "search";
    director.placeholder = "e.g. nolan";
    director.autocomplete = "off";
    director.id = "aisle3d-director";
    const decade = el("select");
    decade.id = "aisle3d-decade";
    const any = el("option", "", "All decades");
    any.value = "";
    decade.appendChild(any);
    for (let d = 1900; d <= 2020; d += 10) {
      const option = el("option", "", `${d}s`);
      option.value = String(d);
      decade.appendChild(option);
    }
    const order = el("select");
    order.id = "aisle3d-order";
    [
      ["most_rated", "Most rated"],
      ["best_rated", "Best rated"],
      ["newest", "Newest"],
      ["oldest", "Oldest"],
    ].forEach(([value, text]) => {
      const option = el("option", "", text);
      option.value = value;
      order.appendChild(option);
    });

    const drop = el("div", "genre-drop");
    const genreButton = el("button", "genre-drop__button", "All genres");
    genreButton.type = "button";
    genreButton.setAttribute("aria-expanded", "false");
    const genrePanel = el("div", "genre-drop__panel");
    genrePanel.hidden = true;
    const options = el("div", "genre-drop__options");
    options.setAttribute("role", "group");
    options.setAttribute("aria-label", "Genres");
    const clear = el("button", "button button--link", "Clear genres");
    clear.type = "button";
    clear.hidden = true;
    genrePanel.append(el("p", "hint", "Choose one or more genres: we show the movies that have at least one of them."), options, clear);
    drop.append(genreButton, genrePanel);

    // the same order as the 2D catalogue bar: Search · Director · Genre · Decade · Sort (Genre has its label above, like the others)
    const genreField = el("div", "field aisle3d__genre");
    genreButton.id = "aisle3d-genre";
    const genreLabel = el("label", "", "Genre");
    genreLabel.htmlFor = genreButton.id;
    genreField.append(genreLabel, drop);
    panel.append(field("Search by title", search, "aisle3d__search"), field("Director", director, "aisle3d__search"), genreField, field("Decade", decade), field("Sort", order));
    root.append(row, status, panel);
    document.body.appendChild(root);

    function openGenres(open) {
      genrePanel.hidden = !open;
      genreButton.setAttribute("aria-expanded", String(open));
      if (!open) return;
      // keep the list inside the window: it scrolls inside when it is taller than what is left
      genrePanel.style.maxHeight = "";
      const rect = genrePanel.getBoundingClientRect();
      genrePanel.style.maxHeight = `${Math.max(160, Math.min(rect.height, window.innerHeight - rect.top - 16))}px`;
    }
    filters.addEventListener("click", () => {
      const open = panel.hidden;
      panel.hidden = !open;
      filters.setAttribute("aria-expanded", String(open));
      if (open) search.focus({ preventScroll: true });
    });
    search.addEventListener("input", () => query.setSearch(search.value));
    director.addEventListener("input", () => query.setDirector(director.value));
    decade.addEventListener("change", () => query.setDecade(decade.value));
    order.addEventListener("change", () => query.setOrder(order.value));
    previous.addEventListener("click", () => query.goToPage(query.state.page - 1));
    next.addEventListener("click", () => query.goToPage(query.state.page + 1));
    turn.addEventListener("click", () => api.turn());
    genreButton.addEventListener("click", () => openGenres(genrePanel.hidden));
    clear.addEventListener("click", () => {
      query.clearGenres();
      genreButton.focus();
    });
    drop.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || genrePanel.hidden) return;
      event.stopPropagation();
      openGenres(false);
      genreButton.focus();
    });
    drop.addEventListener("focusout", (event) => {
      if (event.relatedTarget && !drop.contains(event.relatedTarget)) openGenres(false);
    });

    return { root, title, back, filters, panel, previous, next, pageText, pager, turn, summary, status, genreButton, options, clear, search };
  }

  function syncBar() {
    if (!bar) return;
    const text = logic.genreButtonText(query.state.genres);
    bar.title.textContent = query.title();
    const shelf = getMember() ? "Your shelf" : "Popular shelf";
    setLabel(bar.back, `← ${shelf}`, "← Shelf", `Back to ${shelf.toLowerCase()}`);
    bar.genreButton.textContent = text;
    if (query.state.genres.length) bar.genreButton.setAttribute("aria-label", `Genre: ${query.state.genres.join(", ")}`);
    else bar.genreButton.removeAttribute("aria-label"); // the label "Genre" above names it; its text says All genres
    bar.clear.hidden = query.state.genres.length === 0;
    bar.options.querySelectorAll("input").forEach((box) => {
      box.checked = query.state.genres.includes(box.value);
    });
    const info = pageInfo;
    bar.pager.hidden = !info || info.totalPages === 1;
    if (info) {
      setLabel(bar.pageText, logic.shelfText(info.page, info.total, info.pageSize), `${info.page}/${info.totalPages}`, `Shelf ${info.page} of ${info.totalPages}`);
      bar.previous.disabled = !info.hasPrevious;
      bar.next.disabled = !info.hasNext;
    }
  }

  async function loadGenres() {
    if (genresLoaded) return;
    genresLoaded = true;
    try {
      const data = await ctx.getJson("/genres");
      logic.filterableGenres(data && data.genres).forEach((genre) => {
        const label = el("label", "genre-drop__option");
        const box = el("input");
        box.type = "checkbox";
        box.value = genre;
        box.addEventListener("change", () => query.toggleGenre(genre));
        label.append(box, el("span", "", genre));
        bar.options.appendChild(label);
      });
      syncBar();
    } catch (e) {
      genresLoaded = false;
      console.warn("street3d: the genres of the aisle could not be loaded", e);
    }
  }

  // The boxes for the keyboard and screen readers: one button per film (focus shows it in colour, Enter opens it).
  let keyList = null;
  function buildKeyboardList() {
    if (!keyList) {
      keyList = el("ul", "visually-hidden");
      keyList.setAttribute("aria-label", "Films in the aisle");
      document.body.appendChild(keyList);
    }
    keyList.hidden = !active;
    keyList.textContent = "";
    movies.forEach((movie, i) => {
      const item = el("li");
      const tag = stickerOf(movie).tag;
      const button = el("button", "", `${movie.title}${movie.year ? ` (${movie.year})` : ""}${tag ? `, ${tag}` : ""}`);
      button.type = "button";
      button.addEventListener("focus", () => {
        turnTarget = i < L.AISLE.cols * 2 ? 0 : 1; // the unit the film is on
        shop.setHover({ type: "box", index: i, movie });
        needsFrame();
      });
      button.addEventListener("blur", () => shop.setHover(null));
      button.addEventListener("click", () => api.open(i));
      item.appendChild(button);
      keyList.appendChild(item);
    });
  }

  // ---------- the camera in the aisle ----------

  let z = L.AISLE.stretchZ[0];
  let zTarget = z;
  let zRange = L.aisleStrollRange(0);
  let turnNow = 0;
  let turnTarget = 0;

  const api = {
    shop,
    /** Where the camera arrives: the stretch of the page on screen. */
    arrivalZ: () => L.AISLE.stretchZ[stretch],
    prepare() {
      if (prepared) return prepared;
      prepared = (async () => {
        if (!bar) bar = buildBar();
        await Promise.all([loadSeen(), loadGenres()]);
        syncBar();
        await query.load();
      })();
      prepared.catch(() => {
        prepared = null;
      });
      return prepared;
    },
    show() {
      active = true;
      if (bar) bar.root.hidden = false;
      if (keyList) keyList.hidden = false;
      z = zTarget = L.AISLE.stretchZ[stretch];
      zRange = L.aisleStrollRange(stretch);
      needsFrame();
    },
    hide() {
      active = false;
      if (bar) {
        bar.root.hidden = true;
        bar.panel.hidden = true;
        bar.filters.setAttribute("aria-expanded", "false");
      }
      if (keyList) keyList.hidden = true;
    },
    /** Puts the camera at the stretch (before a walk in, so that the walk ends there). */
    setCamera(zValue, turn) {
      z = zTarget = zValue;
      turnNow = turnTarget = turn || 0;
    },
    pose() {
      return L.aislePose(z, turnNow);
    },
    update(dt) {
      shop.update(dt);
      const k = reduced ? 3.5 : 2.6; // the walk further down the aisle is about 25% shorter with reduced motion
      z += (zTarget - z) * Math.min(1, dt * k);
      turnNow += (turnTarget - turnNow) * Math.min(1, dt * (reduced ? 6.5 : 5));
      if (Math.abs(zTarget - z) < 0.0005) z = zTarget;
      if (Math.abs(turnTarget - turnNow) < 0.0005) turnNow = turnTarget;
    },
    /** Walks the camera along the aisle: m metres to the right of the picture. */
    moveRight(m) {
      zTarget = Math.max(zRange.min, Math.min(zRange.max, zTarget + (turnTarget < 0.5 ? -m : m)));
      needsFrame();
    },
    turn() {
      turnTarget = turnTarget < 0.5 ? 1 : 0;
      needsFrame();
    },
    get turned() {
      return turnTarget;
    },
    movies: () => movies,
    open(index) {
      if (!movies[index]) return;
      openCase({
        shop,
        list: withMyRatings(movies),
        index,
        canRate: Boolean(getMember()),
        onRated: async () => {
          await loadSeen();
          query.load();
        },
      });
    },
    /** The member changed (sign in, sign out, switch): the Seen stickers are those of whoever is here now. */
    async memberChanged() {
      if (!prepared) return;
      await loadSeen();
      if (active) query.load();
    },
    dispose() {
      query.dispose();
      shop.dispose();
      [bar && bar.root, keyList].forEach((node) => node && node.remove());
      [...headers, entrance].forEach(({ mesh, texture }) => {
        scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
        texture.dispose();
      });
      wires.forEach((wire) => {
        scene.remove(wire);
        wire.geometry.dispose();
        wire.material.dispose();
      });
    },
  };
  return api;
}
