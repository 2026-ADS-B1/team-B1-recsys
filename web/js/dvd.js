/*
 * The DVD overlay of Videoclub Disco Loco, the movie page (01_DESIGN.md §9, US6.15 #199).
 *
 *   DiscoDVD.open(list, index, options)  opens list[index]
 *     list     the films of the current view, in order (shelf movies, GET /movies
 *              rows…): { movie_id, title, year, genres, poster_url, because?, … }
 *     options  onClose({ ratedSomething })  called once when the overlay closes
 *              canRate      true for a member (the stars slot is theirs)
 *              boxFor(i)    the box element of list[i]: the flight starts there
 *                           and the focus goes back to it on close
 *              renderStars(slot, movie, { markRated })  fills the stars slot
 *                           (PR08); without it a guest sees "Members only"
 *   DiscoDVD.close()   DiscoDVD.isOpen()
 *
 * Desktop: the page dims, the box flies to the centre (FLIP with transforms) and
 * the case opens: the cover swings to the left, the film details are inside on
 * the left and the disc (poster as the label) on the right. Click the disc: the
 * trailer search on YouTube in a new tab. Bar: Previous · Next · Turn over · Close.
 * Keys: ← → previous / next, Enter turns the case over (when the focus is not on
 * a button or link), Esc closes. Focus stays in the overlay and goes back to the
 * box on close. Reduced motion: no flight, no swing, no spin.
 * Below 640 px: a bottom sheet (js/sheet.js) in the order of §9, with a
 * "Watch the trailer" button.
 *
 * Data: what the list has first, then DiscoStore.movieDetails(id) and
 * DiscoStore.similar(id, 3) in parallel. Each panel that waits says "Rewinding…";
 * if a request fails the overlay keeps the known data and shows a small note only
 * where something is missing.
 *
 * Browser only: window.DiscoDVD (needs js/logic.js, js/poster.js, js/box.js,
 * js/store.js and js/sheet.js). The pure helpers are in js/logic.js.
 */
(function (root) {
  "use strict";

  const L = root.RecsysLogic;
  const MOBILE = "(max-width: 639.98px)";
  const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const FLY_MS = 420;
  const OPEN_MS = 650;
  const QUICK_MS = 320;
  const CLOSE_MS = 180;
  const SIMILAR_N = 3;
  const WAITING = "Rewinding…";

  let active = null;

  // ---------- small helpers ----------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null && text !== "") node.textContent = text;
    return node;
  }

  function reducedMotion() {
    return Boolean(root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function isMobile() {
    return Boolean(root.matchMedia && root.matchMedia(MOBILE).matches);
  }

  // No waiting when nothing moves (reduced motion, hidden tab).
  function wait(ms) {
    if (!ms || reducedMotion() || document.hidden) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function posterOf(movie) {
    return root.RecsysPoster.render(
      { title: movie.title, year: movie.year, genres: movie.genres, posterUrl: L.posterUrlOf(movie.poster_url) },
      "card"
    );
  }

  function fullTitle(movie) {
    return Number.isInteger(movie.year) ? `${movie.title} (${movie.year})` : movie.title;
  }

  function waiting() {
    return el("p", "dvd-wait", WAITING);
  }

  function note(text) {
    return el("p", "dvd-note", text);
  }

  // ---------- data (kept for the open page: Previous / Next do not ask twice) ----------

  const detailsCache = new Map();
  const similarCache = new Map();

  function store() {
    return root.DiscoStore;
  }

  function loadDetails(movie) {
    const id = movie.movie_id;
    if (detailsCache.has(id)) return Promise.resolve(detailsCache.get(id));
    if (!store() || id == null) return Promise.reject(new Error("no store"));
    return store()
      .movieDetails(id, { title: movie.title })
      .then((details) => {
        detailsCache.set(id, details);
        return details;
      });
  }

  function loadSimilar(movie) {
    const id = movie.movie_id;
    if (similarCache.has(id)) return Promise.resolve(similarCache.get(id));
    if (!store() || id == null) return Promise.reject(new Error("no store"));
    return store()
      .similar(id, SIMILAR_N)
      .then((list) => {
        const movies = (list || []).slice(0, SIMILAR_N).map(L.toBoxMovie);
        similarCache.set(id, movies);
        return movies;
      });
  }

  // ---------- parts shared by the case and the sheet ----------

  /** The disc: a link to the trailer search, the poster as a round label with a hole. */
  function buildDisc(movie, small) {
    const disc = el("a", `dvd-disc${small ? " dvd-disc--small" : ""}`);
    disc.href = L.trailerUrl(movie.title, movie.year);
    disc.target = "_blank";
    disc.rel = "noopener";
    disc.setAttribute("aria-label", `Watch the trailer of ${fullTitle(movie)} on YouTube (opens a new tab)`);
    const spin = el("span", "dvd-disc__spin");
    spin.setAttribute("aria-hidden", "true");
    const label = el("span", "dvd-disc__label");
    label.appendChild(posterOf(movie));
    spin.append(label, el("span", "dvd-disc__hole"));
    disc.appendChild(spin);
    return disc;
  }

  /** The stars slot: PR08 fills it; until then a guest sees the dimmed "Members only". */
  function fillStars(slot, movie, ctx) {
    slot.textContent = "";
    slot.hidden = false;
    if (typeof ctx.options.renderStars === "function") {
      ctx.options.renderStars(slot, movie, { markRated: () => (ctx.ratedSomething = true) });
      return;
    }
    if (ctx.options.canRate) {
      slot.hidden = true; // a member's stars come with PR08
      return;
    }
    const box = el("div", "dvd-stars dvd-stars--guest");
    const icons = el("span", "dvd-stars__icons", "★★★★★");
    icons.setAttribute("aria-hidden", "true");
    const text = el("p", "dvd-stars__text", "Members only");
    const join = el("a", "dvd-stars__join", "Become a member");
    join.href = "members.html#join";
    box.append(icons, text, join);
    slot.appendChild(box);
  }

  /**
   * The parts that show the film's data. Returned as an object so the case and
   * the sheet can put them in their own order. update(movie, status) fills them.
   */
  function buildInfo(ctx) {
    const parts = {
      title: el("h2", "dvd-info__title"),
      facts: el("p", "dvd-info__facts"),
      sticker: el("span", "sticker dvd-info__sticker"),
      genres: el("ul", "dvd-info__genres"),
      synopsis: el("div", "dvd-info__synopsis"),
      postit: el("p", "postit dvd-info__postit"),
      stars: el("div", "dvd-info__stars"),
      similar: el("section", "dvd-similar"),
    };
    parts.title.id = "dvd-title";
    parts.title.tabIndex = -1;
    parts.genres.setAttribute("aria-label", "Genres");
    parts.stars.dataset.slot = "stars";

    const similarTitle = el("h3", "dvd-similar__title", "If you like this");
    similarTitle.id = "dvd-similar-title";
    parts.similar.setAttribute("aria-labelledby", similarTitle.id);
    parts.similarBody = el("div", "dvd-similar__body");
    parts.similar.append(similarTitle, parts.similarBody);

    parts.update = (movie, status) => {
      parts.title.textContent = movie.title;

      const facts = L.factsOf(movie);
      parts.facts.textContent = facts.join(" · ");
      parts.facts.hidden = !facts.length;

      parts.sticker.textContent = "";
      parts.sticker.hidden = !L.hasTopSticker(movie);
      if (!parts.sticker.hidden) {
        parts.sticker.append(el("span", "sticker__mean", L.stickerText(movie)), el("span", "sticker__top", "TOP"));
        parts.sticker.setAttribute("aria-label", `TOP ${L.stickerText(movie)}`);
      }

      parts.genres.textContent = "";
      (movie.genres || []).forEach((genre) => parts.genres.appendChild(el("li", "chip", genre)));
      parts.genres.hidden = !parts.genres.children.length;

      fillSynopsis(parts.synopsis, movie, status.details);

      const because = movie.because && movie.because.title;
      parts.postit.textContent = because ? `Staff pick · because you liked ${L.cleanTitle(because)}` : "";
      parts.postit.hidden = !because;
    };

    parts.updateSimilar = (state, movies) => {
      const body = parts.similarBody;
      body.textContent = "";
      parts.similar.hidden = false;
      if (state === "loading") {
        body.appendChild(waiting());
        return;
      }
      if (state === "error") {
        body.appendChild(note("Similar films are not available right now."));
        return;
      }
      if (!movies || !movies.length) {
        parts.similar.hidden = true;
        return;
      }
      const row = el("ul", "dvd-similar__row");
      movies.forEach((movie) => {
        const box = root.DiscoBox.render(movie);
        box.addEventListener("click", () => ctx.showSimilar(movie));
        const item = el("li", "dvd-similar__item");
        item.appendChild(box);
        row.appendChild(item);
      });
      body.appendChild(row);
    };

    return parts;
  }

  function fillSynopsis(box, movie, detailsState) {
    box.textContent = "";
    box.hidden = false;
    const text = typeof movie.overview === "string" ? movie.overview.trim() : "";
    if (!text) {
      if (detailsState === "loading") box.appendChild(waiting());
      else if (detailsState === "error") box.appendChild(note("Some details are not available right now."));
      else box.hidden = true;
      return;
    }
    const p = el("p", "dvd-info__text dvd-info__text--clamped", text);
    p.id = "dvd-synopsis";
    const more = el("button", "button--link dvd-info__more", "More");
    more.type = "button";
    more.hidden = true;
    more.setAttribute("aria-expanded", "false");
    more.setAttribute("aria-controls", p.id);
    more.addEventListener("click", () => {
      const open = p.classList.toggle("dvd-info__text--clamped") === false;
      more.textContent = open ? "Less" : "More";
      more.setAttribute("aria-expanded", String(open));
    });
    box.append(p, more);
    // More only when the 4 lines cut the text (measured once it is on screen).
    requestAnimationFrame(() => {
      more.hidden = !(p.scrollHeight > p.clientHeight + 1);
    });
  }

  // ---------- one overlay ----------

  function focusables(container) {
    return Array.from(container.querySelectorAll(FOCUSABLE)).filter(
      (node) => !node.hidden && !node.closest("[inert]") && node.offsetParent !== null
    );
  }

  function trapTab(event, container) {
    const items = focusables(container);
    event.preventDefault();
    if (!items.length) {
      container.focus();
      return;
    }
    const index = items.indexOf(document.activeElement);
    const next = root.DiscoSheet ? root.DiscoSheet.nextFocusIndex(index, items.length, event.shiftKey) : 0;
    items[next].focus();
  }

  function isTyping(target) {
    return Boolean(
      target &&
        (target.closest("input, textarea, select, [contenteditable='true'], [data-slot='stars']") ||
          target.isContentEditable)
    );
  }

  /** The context of the open overlay: what it shows and where it came from. */
  function createContext(list, index, options) {
    const ctx = {
      list: Array.isArray(list) ? list : [],
      index,
      movie: null, // what is shown (list[index] or a similar film)
      options: options || {},
      ratedSomething: false,
      loadId: 0,
      status: { details: "loading", similar: "loading" },
      view: null, // desktop case or mobile sheet
      busy: false,
      closed: false,
    };
    return ctx;
  }

  /** Shows a film: known data at once, then details and similar films when they arrive. */
  function present(ctx, movie) {
    const id = ++ctx.loadId;
    ctx.movie = L.mergeDetails(movie, detailsCache.get(movie.movie_id));
    ctx.status = {
      details: detailsCache.has(movie.movie_id) ? "ready" : "loading",
      similar: similarCache.has(movie.movie_id) ? "ready" : "loading",
    };
    ctx.view.show(ctx.movie, ctx.status, similarCache.get(movie.movie_id));

    if (ctx.status.details === "loading") {
      loadDetails(movie).then(
        (details) => {
          if (id !== ctx.loadId || ctx.closed) return;
          ctx.status.details = "ready";
          ctx.movie = L.mergeDetails(movie, details);
          ctx.view.details(ctx.movie, ctx.status);
        },
        () => {
          if (id !== ctx.loadId || ctx.closed) return;
          ctx.status.details = "error";
          ctx.view.details(ctx.movie, ctx.status);
        }
      );
    }
    if (ctx.status.similar === "loading") {
      loadSimilar(movie).then(
        (movies) => {
          if (id !== ctx.loadId || ctx.closed) return;
          ctx.status.similar = "ready";
          ctx.view.similar("ready", movies);
        },
        () => {
          if (id !== ctx.loadId || ctx.closed) return;
          ctx.status.similar = "error";
          ctx.view.similar("error", null);
        }
      );
    }
  }

  async function go(ctx, step) {
    if (ctx.busy || !ctx.list.length) return;
    const next = L.neighbourIndex(ctx.list, ctx.index, step);
    if (next < 0) return;
    ctx.index = next;
    await ctx.view.swap(ctx.list[next]);
  }

  // ---------- desktop: the case ----------

  function buildCase(ctx) {
    const overlay = el("div", "dvd-overlay");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "dvd-title");
    overlay.tabIndex = -1;

    const scrim = el("div", "dvd-overlay__scrim");
    scrim.addEventListener("click", () => close());

    const stage = el("div", "dvd-overlay__stage");
    const box = el("div", "dvd-case");
    const flip = el("div", "dvd-case__flip");

    // Inside: details on the left, the disc on the right.
    const inside = el("div", "dvd-case__inside");
    const left = el("section", "dvd-panel dvd-panel--info");
    left.setAttribute("aria-label", "About the film");
    const info = buildInfo(ctx);
    const head = el("div", "dvd-info__head");
    head.append(info.title, info.sticker);
    left.append(head, info.facts, info.genres, info.synopsis, info.postit, info.stars, info.similar);

    const right = el("div", "dvd-panel dvd-panel--disc");
    const tray = el("div", "dvd-tray");
    const trayHint = el("p", "dvd-tray__hint", "Click the disc for the trailer");
    trayHint.setAttribute("aria-hidden", "true");
    right.append(tray, trayHint);

    // The front cover: on top of the disc while closed, it swings open to the left.
    const cover = el("div", "dvd-case__cover");
    cover.setAttribute("aria-hidden", "true");
    const coverFront = el("div", "dvd-case__cover-front");
    const coverBack = el("div", "dvd-case__cover-back");
    cover.append(coverFront, coverBack);
    inside.append(left, right, cover);

    // Back cover (Turn over).
    const back = el("div", "dvd-case__back");
    back.setAttribute("aria-label", "Back cover");
    back.setAttribute("role", "group");
    const backTitle = el("p", "dvd-back__title");
    const backYear = el("p", "dvd-back__year");
    const backLine = el("p", "dvd-back__line");
    const strip = el("div", "dvd-back__strip");
    const shop = el("span", "dvd-back__shop", "Disco Loco");
    const barcode = el("span", "dvd-back__barcode");
    barcode.setAttribute("aria-hidden", "true");
    strip.append(shop, barcode);
    back.append(backTitle, backYear, backLine, strip);
    back.inert = true;

    flip.append(inside, back);
    box.appendChild(flip);

    // The bar.
    const bar = el("div", "dvd-bar");
    const button = (text, onClick, extra) => {
      const b = el("button", `button button--secondary dvd-bar__button${extra ? ` ${extra}` : ""}`, text);
      b.type = "button";
      b.addEventListener("click", onClick);
      return b;
    };
    const single = ctx.list.length < 2;
    const prev = button("Previous", () => go(ctx, -1));
    const next = button("Next", () => go(ctx, 1));
    prev.hidden = single;
    next.hidden = single;
    const turn = button("Turn over", () => toggleTurn());
    const closeButton = button("Close", () => close(), "dvd-bar__close");
    bar.append(prev, next, turn, closeButton);

    stage.append(box, bar);
    overlay.append(scrim, stage);

    function setCover(movie) {
      coverFront.textContent = "";
      coverFront.appendChild(posterOf(movie));
      tray.textContent = "";
      tray.appendChild(buildDisc(movie, false));
    }

    function setBack(movie) {
      backTitle.textContent = movie.title;
      backYear.textContent = Number.isInteger(movie.year) ? String(movie.year) : "";
      backYear.hidden = !backYear.textContent;
      const line = L.firstSentence(movie.overview);
      backLine.textContent = line;
      backLine.hidden = !line;
    }

    function turned() {
      return box.classList.contains("dvd-case--turned");
    }

    function toggleTurn(force) {
      const on = typeof force === "boolean" ? force : !turned();
      box.classList.toggle("dvd-case--turned", on);
      inside.inert = on;
      back.inert = !on;
      turn.textContent = on ? "Turn back" : "Turn over";
    }

    async function openCase(quick) {
      box.classList.toggle("dvd-case--quick", Boolean(quick));
      cover.hidden = false;
      void box.offsetWidth; // start the swing from the closed cover
      box.classList.add("dvd-case--open");
      await wait(quick ? QUICK_MS : OPEN_MS);
      if (box.classList.contains("dvd-case--open")) cover.hidden = true;
    }

    async function closeCase(quick) {
      box.classList.toggle("dvd-case--quick", Boolean(quick));
      cover.hidden = false;
      void box.offsetWidth;
      box.classList.remove("dvd-case--open");
      await wait(quick ? QUICK_MS : OPEN_MS);
    }

    /** The flight: the case starts where the box is (cover over the box) and moves to the centre. */
    async function fly(from) {
      if (!from || reducedMotion() || document.hidden || typeof box.animate !== "function") return;
      const front = from.querySelector(".dvd__front") || from;
      const a = front.getBoundingClientRect();
      const b = cover.getBoundingClientRect();
      const c = box.getBoundingClientRect();
      if (!a.width || !b.width) return;
      const sx = a.width / b.width;
      const sy = a.height / b.height;
      const tx = a.left - c.left - sx * (b.left - c.left);
      const ty = a.top - c.top - sy * (b.top - c.top);
      from.style.visibility = "hidden";
      try {
        await box.animate(
          [
            { transformOrigin: "0 0", transform: `translate(${tx}px, ${ty}px) scale(${sx}, ${sy})` },
            { transformOrigin: "0 0", transform: "none" },
          ],
          { duration: FLY_MS, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" }
        ).finished;
      } catch (e) {
        /* cancelled: the case is already in its place */
      } finally {
        from.style.visibility = "";
      }
    }

    return {
      root: overlay,
      show(movie, status, similar) {
        info.update(movie, status);
        info.updateSimilar(status.similar === "ready" ? "ready" : "loading", similar);
        setCover(movie);
        setBack(movie);
        fillStars(info.stars, movie, ctx);
      },
      details(movie, status) {
        info.update(movie, status);
        setBack(movie);
        // A better poster may have come with the details.
        if (movie.poster_url) setCover(movie);
      },
      similar(state, movies) {
        info.updateSimilar(state, movies);
      },
      async enter(from) {
        await fly(from);
        await openCase(false);
      },
      async swap(movie) {
        ctx.busy = true;
        try {
          if (turned()) toggleTurn(false);
          await closeCase(true);
          left.scrollTop = 0;
          present(ctx, movie);
          await openCase(true);
          info.title.focus({ preventScroll: true });
        } finally {
          ctx.busy = false;
        }
      },
      toggleTurn,
      async leave() {
        if (typeof overlay.animate === "function" && !reducedMotion() && !document.hidden) {
          try {
            await overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CLOSE_MS }).finished;
          } catch (e) {
            /* gone already */
          }
        }
        overlay.remove();
      },
    };
  }

  // ---------- mobile: the bottom sheet ----------

  function buildSheet(ctx) {
    const content = el("div", "dvd-sheet");
    const info = buildInfo(ctx);
    info.title.className = "dvd-info__title dvd-sheet__title";

    const top = el("div", "dvd-sheet__top");
    const poster = el("div", "dvd-sheet__poster");
    const heading = el("div", "dvd-sheet__heading");
    const discBox = el("div", "dvd-sheet__disc");
    heading.append(info.title, info.sticker, discBox);
    top.append(poster, heading);

    const trailer = el("a", "button button--primary dvd-sheet__trailer", "Watch the trailer");
    trailer.target = "_blank";
    trailer.rel = "noopener";

    content.append(top, info.facts, info.genres, info.synopsis, info.postit, info.stars, trailer, info.similar);

    let sheet = null;

    function setMedia(movie) {
      poster.textContent = "";
      poster.appendChild(posterOf(movie));
      discBox.textContent = "";
      discBox.appendChild(buildDisc(movie, true));
      trailer.href = L.trailerUrl(movie.title, movie.year);
      trailer.setAttribute("aria-label", `Watch the trailer of ${fullTitle(movie)} on YouTube (opens a new tab)`);
      if (sheet) {
        const title = sheet.element.querySelector(".sheet__title");
        if (title) title.textContent = fullTitle(movie);
      }
    }

    return {
      root: content,
      show(movie, status, similar) {
        info.update(movie, status);
        info.updateSimilar(status.similar === "ready" ? "ready" : "loading", similar);
        setMedia(movie);
        fillStars(info.stars, movie, ctx);
      },
      details(movie, status) {
        info.update(movie, status);
        if (movie.poster_url) setMedia(movie);
      },
      similar(state, movies) {
        info.updateSimilar(state, movies);
      },
      enter() {
        sheet = root.DiscoSheet.open(content, {
          label: fullTitle(ctx.movie),
          onClose: () => finish(ctx),
        });
        // The sheet names itself after its title; the film title inside is enough.
        info.title.hidden = true;
      },
      async swap(movie) {
        present(ctx, movie);
        if (sheet && sheet.element) {
          sheet.element.scrollTop = 0;
          sheet.element.focus();
        }
      },
      toggleTurn() {},
      async leave() {
        if (root.DiscoSheet.isOpen()) root.DiscoSheet.close();
      },
    };
  }

  // ---------- open / close ----------

  function onKey(event) {
    const ctx = active;
    if (!ctx || ctx.mobile) return;
    const overlay = ctx.view.root;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "Tab") {
      trapTab(event, overlay);
      return;
    }
    if (isTyping(event.target)) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      go(ctx, event.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    if (event.key === "Enter" && !event.target.closest("a, button")) {
      event.preventDefault();
      ctx.view.toggleTurn();
    }
  }

  function returnTarget(ctx) {
    const boxFor = ctx.options.boxFor;
    const box = typeof boxFor === "function" ? boxFor(ctx.index) : null;
    if (box && document.contains(box)) return box;
    return ctx.opener && document.contains(ctx.opener) ? ctx.opener : null;
  }

  // Called once, by close() or by the sheet when it closes itself.
  function finish(ctx) {
    if (ctx.closed) return;
    ctx.closed = true;
    if (active === ctx) active = null;
    document.removeEventListener("keydown", onKey, true);
    document.documentElement.classList.remove("dvd-open");
    if (!ctx.mobile) {
      const target = returnTarget(ctx);
      if (target) target.focus();
    }
    if (typeof ctx.options.onClose === "function") {
      try {
        ctx.options.onClose({ ratedSomething: ctx.ratedSomething });
      } catch (e) {
        /* the page's problem, not the overlay's */
      }
    }
  }

  /** Closes the overlay (no-op when none is open). */
  async function close() {
    const ctx = active;
    if (!ctx || ctx.closing) return;
    ctx.closing = true;
    // (On mobile the sheet also calls finish through its onClose; finish runs once.)
    await ctx.view.leave();
    finish(ctx);
  }

  /** Opens list[index] in the overlay. Returns a promise that resolves when it is open. */
  async function open(list, index, options) {
    if (active) {
      const old = active;
      old.closing = true;
      if (old.mobile) {
        if (root.DiscoSheet.isOpen()) root.DiscoSheet.close();
      } else {
        old.view.root.remove();
      }
      finish(old);
    }
    const items = Array.isArray(list) ? list : [];
    const at = Number.isInteger(index) && index >= 0 && index < items.length ? index : 0;
    const movie = items[at];
    if (!movie) return;

    const ctx = createContext(items, at, options);
    ctx.opener = document.activeElement;
    ctx.mobile = isMobile() && Boolean(root.DiscoSheet);
    // A similar film becomes the film shown; Previous / Next stay on the list.
    ctx.showSimilar = (similar) => {
      if (ctx.busy || ctx.closed) return;
      ctx.view.swap(similar);
    };
    active = ctx;

    if (ctx.mobile) {
      ctx.view = buildSheet(ctx);
      present(ctx, movie);
      ctx.view.enter();
      return;
    }

    ctx.view = buildCase(ctx);
    present(ctx, movie);
    document.body.appendChild(ctx.view.root);
    document.documentElement.classList.add("dvd-open");
    document.addEventListener("keydown", onKey, true);
    ctx.view.root.focus({ preventScroll: true });

    const from = returnTarget(ctx);
    ctx.busy = true;
    try {
      await ctx.view.enter(from);
    } finally {
      ctx.busy = false;
    }
    if (!ctx.closed && document.activeElement === ctx.view.root) {
      ctx.view.root.querySelector("#dvd-title").focus({ preventScroll: true });
    }
  }

  function isOpen() {
    return active !== null;
  }

  root.DiscoDVD = { open, close, isOpen };
})(window);
