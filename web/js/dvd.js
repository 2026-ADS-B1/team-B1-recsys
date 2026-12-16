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
 * Desktop, two steps:
 *   1. Grab: the page dims and the box flies to the centre (FLIP with transforms)
 *      but stays closed, a CSS 3D case (front poster, back cover, spine, edges).
 *      Drag turns it (Y free, X ±25°) and moves it a little; on release it keeps
 *      turning with friction and springs back to the centre (js/physics.js, one
 *      requestAnimationFrame loop that stops when nothing moves or the tab is
 *      hidden). Keys: ← → turn 30°, ↑ ↓ tilt, Enter opens, Esc closes.
 *   2. Open: a click without drag (or Enter, or Open) turns the box to its front,
 *      the case takes its place and the cover swings to the left: film details
 *      on the left, the disc on the right. The disc spins slowly like a playing
 *      DVD (printed label, still sheen); drag flicks it, it slows back to the idle
 *      speed and springs back to its place; a click without drag opens the
 *      trailer search on YouTube in a new tab. Space stops / starts the spin.
 *      Bar: Previous · Next · Turn over · Close; keys ← → previous / next, Enter
 *      turns the case over (when the focus is not on a button or link), Esc closes.
 * Focus stays in the overlay and goes back to the box on close.
 * Reduced motion: no grab step, no flight, no swing, no spin, no inertia: the box
 * opens at once (one click).
 * Below 640 px: a bottom sheet (js/sheet.js) in the order of §9, with a
 * "Watch the trailer" button; the small disc spins and can be flicked.
 *
 * Data: what the list has first, then DiscoStore.movieDetails(id) and
 * DiscoStore.similar(id, 3) in parallel. Each panel that waits says "Rewinding…";
 * if a request fails the overlay keeps the known data and shows a small note only
 * where something is missing.
 *
 * Browser only: window.DiscoDVD (needs js/logic.js, js/poster.js, js/box.js,
 * js/store.js, js/sheet.js and js/physics.js). The pure helpers are in js/logic.js
 * and js/physics.js (without physics.js everything works, with no motion).
 */
(function (root) {
  "use strict";

  const L = root.RecsysLogic;
  const P = root.DiscoPhysics;
  const MOBILE = "(max-width: 639.98px)";
  const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const FLY_MS = 420;
  const OPEN_MS = 650;
  const QUICK_MS = 320;
  const CLOSE_MS = 180;
  const SIMILAR_N = 3;
  const WAITING = "Rewinding…";

  // Motion (deg, px, seconds). See js/physics.js.
  const HOLD_POSE = { rotY: -14, rotX: 3 }; // like the box on the shelf
  const BOX_FRICTION = 2.4;
  const BOX_MAX_SPIN = 1080;
  const TURN_K = 120; // keys and Turn over
  const FRONT_K = 260; // the quick turn to the front before opening
  const HOME_K = 90; // the spring back to the centre (a soft bounce)
  const HOME_C = 2 * Math.sqrt(HOME_K) * 0.75;
  const SETTLE_MAX_MS = 700;
  const DISC_IDLE = 45; // a playing DVD, slowly
  const DISC_BACK_TO_IDLE = 1.1;
  const DISC_MAX_SPIN = 1440;
  const DISC_FOLLOW = 0.35;
  const DISC_REACH = 28;
  const DISC_REACH_SMALL = 10;
  const SAMPLE_MS = 100;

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

  function clamp(value, max) {
    return Math.max(-max, Math.min(max, value));
  }

  function canMove() {
    return Boolean(P) && !reducedMotion() && typeof root.requestAnimationFrame === "function";
  }

  // ---------- motion: one requestAnimationFrame loop per moving thing ----------

  const loops = new Set();

  /**
   * step(dt) moves things and returns true while something still moves. The loop
   * stops by itself when nothing moves and when the tab is hidden; start() wakes it.
   */
  function createLoop(step) {
    let raf = 0;
    let last = 0;
    function frame(now) {
      raf = 0;
      if (document.hidden) {
        last = 0;
        return;
      }
      const dt = P.frameDt(now, last);
      last = now;
      if (step(dt)) raf = root.requestAnimationFrame(frame);
      else last = 0;
    }
    const loop = {
      start() {
        if (!raf && !document.hidden) raf = root.requestAnimationFrame(frame);
      },
      stop() {
        if (raf) root.cancelAnimationFrame(raf);
        raf = 0;
        last = 0;
      },
      destroy() {
        loop.stop();
        loops.delete(loop);
      },
    };
    loops.add(loop);
    return loop;
  }

  document.addEventListener("visibilitychange", () => {
    loops.forEach((loop) => (document.hidden ? loop.stop() : loop.start()));
  });

  // After a drag, the browser may still send a click (on the box, the disc link, or
  // whatever is under the pointer): it is not a click, so it is dropped.
  function swallowNextClick() {
    const stop = (event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("click", stop, true);
    setTimeout(() => document.removeEventListener("click", stop, true), 0);
  }

  /**
   * The held box: drag to turn and move it, inertia, spring back to the centre.
   * grab is the <button>, shape the 3D case inside it.
   */
  function holdBox(grab, shape) {
    const k = { rotY: HOLD_POSE.rotY, rotX: HOLD_POSE.rotX, vY: 0, vX: 0, x: 0, y: 0, vx: 0, vy: 0 };
    let targetY = null; // a spring target for the turn (keys, Turn over, front)
    let targetX = null;
    let turnK = TURN_K;
    let drag = null;
    let waiters = [];

    function render() {
      shape.style.transform = `translate3d(${k.x.toFixed(2)}px, ${k.y.toFixed(2)}px, 0) rotateX(${k.rotX.toFixed(2)}deg) rotateY(${k.rotY.toFixed(2)}deg)`;
    }

    function springTo(axis, speed, target, dt) {
      const s = P.springStep(k[axis], k[speed], target, dt, turnK, 2 * Math.sqrt(turnK));
      k[axis] = s.position;
      k[speed] = s.velocity;
    }

    function step(dt) {
      if (!drag) {
        if (targetY !== null) springTo("rotY", "vY", targetY, dt);
        else {
          k.rotY += k.vY * dt;
          k.vY = P.applyFriction(k.vY, dt, BOX_FRICTION);
        }
        if (targetX !== null) springTo("rotX", "vX", targetX, dt);
        else {
          k.rotX += k.vX * dt;
          k.vX = P.applyFriction(k.vX, dt, BOX_FRICTION);
          const tilt = P.clampTilt(k.rotX, P.BOX.maxTilt);
          if (tilt !== k.rotX) {
            k.rotX = tilt;
            k.vX = 0;
          }
        }
        const sx = P.springStep(k.x, k.vx, 0, dt, HOME_K, HOME_C);
        const sy = P.springStep(k.y, k.vy, 0, dt, HOME_K, HOME_C);
        k.x = sx.position;
        k.vx = sx.velocity;
        k.y = sy.position;
        k.vy = sy.velocity;
      }
      const still =
        !drag &&
        P.settled(k.x, k.vx, 0.05) &&
        P.settled(k.y, k.vy, 0.05) &&
        (targetY === null ? Math.abs(k.vY) < 1 : P.settled(k.rotY - targetY, k.vY, 0.05)) &&
        (targetX === null ? Math.abs(k.vX) < 1 : P.settled(k.rotX - targetX, k.vX, 0.05));
      if (still) {
        k.x = k.y = k.vx = k.vy = k.vY = k.vX = 0;
        if (targetY !== null) k.rotY = targetY;
        if (targetX !== null) k.rotX = targetX;
        render();
        const done = waiters;
        waiters = [];
        done.forEach((resolve) => resolve());
        return false;
      }
      render();
      return true;
    }

    const loop = createLoop(step);

    function onDown(event) {
      if (event.button !== 0 || drag) return;
      try {
        grab.setPointerCapture(event.pointerId);
      } catch (e) {
        /* the pointer is gone already */
      }
      drag = {
        id: event.pointerId,
        gesture: P.startGesture(event.clientX, event.clientY, event.timeStamp),
        base: { rotY: k.rotY, rotX: k.rotX, x: k.x, y: k.y },
      };
      // Catch it: whatever was moving stops under the hand.
      k.vY = k.vX = k.vx = k.vy = 0;
      targetY = targetX = null;
      turnK = TURN_K;
      loop.start();
    }

    function onMove(event) {
      if (!drag || event.pointerId !== drag.id) return;
      P.moveGesture(drag.gesture, event.clientX, event.clientY, event.timeStamp);
      const pose = P.dragPose(drag.base, event.clientX - drag.gesture.startX, event.clientY - drag.gesture.startY);
      k.rotY = pose.rotY;
      k.rotX = pose.rotX;
      k.x = pose.x;
      k.y = pose.y;
    }

    function onUp(event) {
      if (!drag || event.pointerId !== drag.id) return;
      const end = P.endGesture(drag.gesture, event.timeStamp, SAMPLE_MS);
      drag = null;
      if (event.type === "pointerup" && !end.click) {
        const spin = P.releaseSpin(end.velocity);
        k.vY = clamp(spin.rotY, BOX_MAX_SPIN);
        k.vX = clamp(spin.rotX, BOX_MAX_SPIN / 4);
        swallowNextClick(); // a drag never opens the case
      }
      loop.start();
    }

    grab.addEventListener("pointerdown", onDown);
    grab.addEventListener("pointermove", onMove);
    grab.addEventListener("pointerup", onUp);
    grab.addEventListener("pointercancel", onUp);
    grab.addEventListener("dragstart", (event) => event.preventDefault());
    render();

    return {
      /** Arrow keys: {rotY, rotX} degrees more, with a spring. */
      nudge(by) {
        if (drag) return;
        turnK = TURN_K;
        if (by.rotY) targetY = (targetY === null ? k.rotY : targetY) + by.rotY;
        if (by.rotX) targetX = P.clampTilt((targetX === null ? k.rotX : targetX) + by.rotX, P.BOX.maxTilt);
        loop.start();
      },
      turnOver() {
        if (drag) return;
        turnK = TURN_K;
        targetY = P.nearestMultiple(targetY === null ? k.rotY : targetY, 180) + 180;
        loop.start();
      },
      /** Turns quickly to the nearest front, at the centre; resolves when it is there. */
      settleFront() {
        drag = null;
        turnK = FRONT_K;
        targetY = P.nearestMultiple(k.rotY, 360);
        targetX = 0;
        return new Promise((resolve) => {
          const timer = setTimeout(resolve, SETTLE_MAX_MS); // hidden tab: no frames
          waiters.push(() => {
            clearTimeout(timer);
            resolve();
          });
          loop.start();
        });
      },
      destroy() {
        loop.destroy();
        waiters.forEach((resolve) => resolve());
        waiters = [];
      },
    };
  }

  /**
   * The disc: spins slowly on its own while ctx.discSpin is on, drag spins it
   * (angle around its centre) and moves it a little, release keeps the speed and
   * slows back to the idle speed, and it springs back to its place.
   */
  function spinDisc(disc, ctx, small) {
    const spin = disc.querySelector(".dvd-disc__spin");
    const reach = small ? DISC_REACH_SMALL : DISC_REACH;
    const s = { angle: 0, speed: 0, x: 0, y: 0, vx: 0, vy: 0 };
    let drag = null;

    const idle = () => (ctx.discSpin ? DISC_IDLE : 0);

    function render() {
      disc.style.transform = s.x || s.y ? `translate(${s.x.toFixed(2)}px, ${s.y.toFixed(2)}px)` : "";
      spin.style.transform = `rotate(${s.angle.toFixed(2)}deg)`;
    }

    function step(dt) {
      if (ctx.discHidden) return false; // behind the held box: wait (wake() starts it again)
      if (!drag) {
        s.speed = P.approach(s.speed, idle(), dt, DISC_BACK_TO_IDLE);
        s.angle = (s.angle + s.speed * dt) % 360;
        const sx = P.springStep(s.x, s.vx, 0, dt, HOME_K, HOME_C);
        const sy = P.springStep(s.y, s.vy, 0, dt, HOME_K, HOME_C);
        s.x = sx.position;
        s.vx = sx.velocity;
        s.y = sy.position;
        s.vy = sy.velocity;
      }
      const home = !drag && P.settled(s.x, s.vx, 0.05) && P.settled(s.y, s.vy, 0.05);
      if (home) s.x = s.y = s.vx = s.vy = 0; // back in its place: no transform left
      const still = home && !idle() && Math.abs(s.speed) < 0.5;
      if (still) s.speed = 0;
      render();
      return !still;
    }

    const loop = createLoop(step);

    disc.draggable = false;
    disc.addEventListener("dragstart", (event) => event.preventDefault());

    disc.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || drag) return;
      try {
        disc.setPointerCapture(event.pointerId);
      } catch (e) {
        /* the pointer is gone already */
      }
      const rect = disc.getBoundingClientRect();
      const point = { x: event.clientX, y: event.clientY };
      drag = {
        id: event.pointerId,
        gesture: P.startGesture(point.x, point.y, event.timeStamp),
        // The centre of the disc in its place (without the current small move).
        centre: { x: rect.left + rect.width / 2 - s.x, y: rect.top + rect.height / 2 - s.y },
        last: point,
        turned: 0,
        turns: [{ t: event.timeStamp, x: 0, y: 0 }],
        base: { x: s.x, y: s.y },
      };
      s.speed = 0;
      s.vx = s.vy = 0;
      loop.start();
    });

    disc.addEventListener("pointermove", (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const point = { x: event.clientX, y: event.clientY };
      P.moveGesture(drag.gesture, point.x, point.y, event.timeStamp);
      const delta = P.angleBetween(drag.centre, drag.last, point);
      drag.last = point;
      drag.turned += delta;
      s.angle = (s.angle + delta) % 360;
      drag.turns.push({ t: event.timeStamp, x: drag.turned, y: 0 });
      if (drag.turns.length > 12) drag.turns.shift();
      s.x = P.softLimit(drag.base.x + (point.x - drag.gesture.startX) * DISC_FOLLOW, reach);
      s.y = P.softLimit(drag.base.y + (point.y - drag.gesture.startY) * DISC_FOLLOW, reach);
    });

    function onUp(event) {
      if (!drag || event.pointerId !== drag.id) return;
      const end = P.endGesture(drag.gesture, event.timeStamp, SAMPLE_MS);
      const turns = drag.turns;
      drag = null;
      if (event.type === "pointerup" && !end.click) {
        s.speed = clamp(P.velocityFromSamples(turns, event.timeStamp, SAMPLE_MS).x, DISC_MAX_SPIN);
        swallowNextClick(); // a flick never opens the trailer
      }
      loop.start();
    }
    disc.addEventListener("pointerup", onUp);
    disc.addEventListener("pointercancel", onUp);

    s.speed = idle();
    loop.start();
    return {
      wake: () => loop.start(),
      destroy: () => loop.destroy(),
    };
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

  /** The printed label of the disc: title, year and the colours of its genres. */
  function printLabel(label, movie) {
    const genres = Array.isArray(movie.genres) ? movie.genres : [];
    label.style.setProperty("--label-a", L.coverFor(movie).colour);
    label.style.setProperty("--label-b", L.coverFor({ genres: genres.slice(1) }).colour);
    label.textContent = "";
    label.append(
      el("span", "dvd-disc__print-title", movie.title || "Unknown title"),
      el("span", "dvd-disc__print-year", Number.isInteger(movie.year) ? String(movie.year) : ""),
      el("span", "dvd-disc__print-shop", "Disco Loco")
    );
  }

  /**
   * The disc: a link to the trailer search. Inside, the part that spins (printed
   * label, hole) and a sheen that stays still, so the disc reads as shiny.
   */
  function buildDisc(movie, small) {
    const disc = el("a", `dvd-disc${small ? " dvd-disc--small" : ""}`);
    disc.href = L.trailerUrl(movie.title, movie.year);
    disc.target = "_blank";
    disc.rel = "noopener";
    disc.setAttribute("aria-label", `Watch the trailer of ${fullTitle(movie)} on YouTube (opens a new tab)`);
    const spin = el("span", "dvd-disc__spin");
    spin.setAttribute("aria-hidden", "true");
    const label = el("span", "dvd-disc__label");
    printLabel(label, movie);
    spin.append(label, el("span", "dvd-disc__hole"));
    const sheen = el("span", "dvd-disc__sheen");
    sheen.setAttribute("aria-hidden", "true");
    disc.append(spin, sheen);
    return disc;
  }

  /** Puts a new disc in `slot` and starts its motion (when motion is allowed). */
  function mountDisc(slot, movie, ctx, small, previous) {
    if (previous) previous.destroy();
    const disc = buildDisc(movie, small);
    slot.textContent = "";
    slot.appendChild(disc);
    const motion = canMove() ? spinDisc(disc, ctx, small) : null;
    return {
      disc,
      relabel(next) {
        printLabel(disc.querySelector(".dvd-disc__label"), next);
      },
      wake() {
        if (motion) motion.wake();
      },
      destroy() {
        if (motion) motion.destroy();
      },
    };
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
      discSpin: true, // Space stops / starts the disc
      discHidden: false, // true while the box is held (the disc is not on screen)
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

  // ---------- desktop: the held box, then the case ----------

  /** The closed 3D case (front, back cover, spine, edges) inside a <button>. */
  function buildHold() {
    const hold = el("div", "dvd-hold");
    const grab = el("button", "dvd-hold__grab");
    grab.type = "button";
    grab.setAttribute("aria-describedby", "dvd-hold-line dvd-hold-hint dvd-hold-keys");

    const shape = el("span", "dvd-box3d");
    shape.setAttribute("aria-hidden", "true");
    const face = (name) => el("span", `dvd-box3d__face dvd-box3d__${name}`);

    const front = face("front");
    const frontPoster = el("span", "dvd-box3d__poster");
    front.append(frontPoster, el("span", "dvd-box3d__sheen"));

    const back = face("back");
    const backTitle = el("span", "dvd-box3d__title");
    const backFacts = el("span", "dvd-box3d__facts");
    const backLine = el("span", "dvd-box3d__line");
    backLine.id = "dvd-hold-line";
    const backGenres = el("span", "dvd-box3d__genres");
    const strip = el("span", "dvd-box3d__strip");
    strip.append(el("span", "dvd-box3d__shop", "Disco Loco"), el("span", "dvd-box3d__barcode"));
    back.append(backTitle, backFacts, backLine, backGenres, strip);

    const spine = face("spine");
    const spineTitle = el("span", "dvd-box3d__spine-title");
    const spineYear = el("span", "dvd-box3d__spine-year");
    spine.append(spineTitle, spineYear);

    shape.append(front, back, spine, face("edge dvd-box3d__edge--right"), face("edge dvd-box3d__edge--top"), face("edge dvd-box3d__edge--bottom"));
    grab.appendChild(shape);

    const hint = el("p", "dvd-hold__hint", "Drag to turn · click to open");
    hint.id = "dvd-hold-hint";
    const keys = el("span", "dvd-hold__keys", "Arrow keys turn the box. Enter opens it.");
    keys.id = "dvd-hold-keys";
    keys.hidden = true; // read as the description of the box, not shown
    hold.append(grab, hint, keys);

    return {
      hold,
      grab,
      shape,
      front,
      fill(movie, detailsState) {
        grab.setAttribute("aria-label", `${fullTitle(movie)}, closed case. Open it`);
        frontPoster.textContent = "";
        frontPoster.appendChild(posterOf(movie));
        shape.style.setProperty("--cover-colour", L.coverFor(movie).colour);
        spineTitle.textContent = movie.title;
        spineYear.textContent = Number.isInteger(movie.year) ? String(movie.year) : "";
        backTitle.textContent = movie.title;
        const facts = L.factsOf(movie);
        backFacts.textContent = facts.join(" · ");
        backFacts.hidden = !facts.length;
        const line = L.firstSentence(movie.overview);
        backLine.textContent = line || (detailsState === "loading" ? WAITING : "");
        backLine.hidden = !backLine.textContent;
        const genres = (movie.genres || []).join(" · ");
        backGenres.textContent = genres;
        backGenres.hidden = !genres;
      },
    };
  }

  function buildCase(ctx) {
    const overlay = el("div", "dvd-overlay");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "dvd-title");
    overlay.tabIndex = -1;

    // The scrim closes only when the click also started on it (never at the end of a drag).
    const scrim = el("div", "dvd-overlay__scrim");
    let scrimArmed = false;
    scrim.addEventListener("pointerdown", () => (scrimArmed = true));
    scrim.addEventListener("click", () => {
      if (scrimArmed) close();
      scrimArmed = false;
    });

    const stage = el("div", "dvd-overlay__stage");

    // Step 1: the held box.
    const held = buildHold();
    held.grab.addEventListener("click", () => openFromHold());

    // Step 2: the open case.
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
    const trayHint = el("p", "dvd-tray__hint");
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
    const openButton = button("Open", () => openFromHold());
    const turn = button("Turn over", () => (phase === "held" ? motion && motion.turnOver() : toggleTurn()));
    const closeButton = button("Close", () => close(), "dvd-bar__close");
    bar.append(prev, next, openButton, turn, closeButton);

    stage.append(held.hold, box, bar);
    overlay.append(scrim, stage);

    let phase = "open"; // "held" (step 1) or "open" (step 2)
    let motion = null; // the held box physics
    let disc = null; // the mounted disc

    function setPhase(to) {
      phase = to;
      const isHeld = to === "held";
      overlay.classList.toggle("dvd-overlay--held", isHeld);
      held.hold.hidden = !isHeld;
      box.hidden = isHeld;
      prev.hidden = single || isHeld;
      next.hidden = single || isHeld;
      openButton.hidden = !isHeld;
      ctx.discHidden = isHeld;
      if (!isHeld && disc) disc.wake();
    }

    function setTrayHint() {
      const base = "Click the disc for the trailer";
      trayHint.textContent = canMove() ? `${base} · Space ${ctx.discSpin ? "stops" : "spins"} it` : base;
    }

    function setCover(movie) {
      coverFront.textContent = "";
      coverFront.appendChild(posterOf(movie));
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

    /**
     * FLIP: `mover` is animated from a place where its part `target` covers the
     * rectangle `from` to where it is now.
     */
    async function flyFrom(from, mover, target) {
      if (!from || !from.width || reducedMotion() || document.hidden || typeof mover.animate !== "function") return;
      const b = target.getBoundingClientRect();
      const c = mover.getBoundingClientRect();
      if (!b.width || !b.height) return;
      const sx = from.width / b.width;
      const sy = from.height / b.height;
      const tx = from.left - c.left - sx * (b.left - c.left);
      const ty = from.top - c.top - sy * (b.top - c.top);
      try {
        await mover.animate(
          [
            { transformOrigin: "0 0", transform: `translate(${tx}px, ${ty}px) scale(${sx}, ${sy})` },
            { transformOrigin: "0 0", transform: "none" },
          ],
          { duration: FLY_MS, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" }
        ).finished;
      } catch (e) {
        /* cancelled: it is already in its place */
      }
    }

    // Only a real element on the page can be where the box comes from (never body).
    function isSource(from) {
      return Boolean(from && from.nodeType === 1 && from !== document.body && from !== document.documentElement);
    }

    function rectOfBox(from) {
      if (!isSource(from)) return null;
      return (from.querySelector(".dvd__front") || from).getBoundingClientRect();
    }

    // The shelf box stays empty while its film is in the hand.
    let emptied = null;
    function emptyShelfBox(from) {
      if (!isSource(from)) return;
      emptied = from;
      from.style.visibility = "hidden";
    }
    function refillShelfBox() {
      if (emptied) emptied.style.visibility = "";
      emptied = null;
    }

    /** Step 2: from the held box to the open case (click, Enter or Open). */
    async function openFromHold() {
      if (phase !== "held" || ctx.busy || ctx.closed) return;
      ctx.busy = true;
      try {
        if (motion) await motion.settleFront();
        if (ctx.closed) return;
        const from = held.front.getBoundingClientRect();
        if (motion) motion.destroy();
        motion = null;
        refillShelfBox();
        setPhase("open");
        info.title.focus({ preventScroll: true }); // the box button is gone
        await flyFrom(from, box, cover);
        await openCase(false);
      } finally {
        ctx.busy = false;
      }
    }

    function show(movie, status, similar) {
      info.update(movie, status);
      info.updateSimilar(status.similar === "ready" ? "ready" : "loading", similar);
      held.fill(movie, status.details);
      setCover(movie);
      disc = mountDisc(tray, movie, ctx, false, disc);
      setTrayHint();
      setBack(movie);
      fillStars(info.stars, movie, ctx);
    }

    return {
      root: overlay,
      show,
      details(movie, status) {
        info.update(movie, status);
        held.fill(movie, status.details);
        setBack(movie);
        if (disc) disc.relabel(movie);
        // A better poster may have come with the details.
        if (movie.poster_url) setCover(movie);
      },
      similar(state, movies) {
        info.updateSimilar(state, movies);
      },
      /** Step 1 (or straight to the open case with reduced motion). Returns the element to focus. */
      async enter(from) {
        if (!canMove()) {
          setPhase("open");
          emptyShelfBox(from);
          await flyFrom(rectOfBox(from), box, cover);
          refillShelfBox();
          await openCase(false);
          return info.title;
        }
        setPhase("held");
        motion = holdBox(held.grab, held.shape);
        const rect = rectOfBox(from);
        emptyShelfBox(from);
        await flyFrom(rect, held.grab, held.front);
        return phase === "held" ? held.grab : info.title;
      },
      phase: () => phase,
      nudge(by) {
        if (phase === "held" && motion) motion.nudge(by);
      },
      openFromHold,
      toggleSpin() {
        ctx.discSpin = !ctx.discSpin;
        setTrayHint();
        if (disc) disc.wake();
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
      destroy() {
        if (motion) motion.destroy();
        motion = null;
        if (disc) disc.destroy();
        refillShelfBox();
      },
      async leave() {
        if (motion) motion.destroy();
        motion = null;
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
    let disc = null;

    function setPoster(movie) {
      poster.textContent = "";
      poster.appendChild(posterOf(movie));
    }

    function setMedia(movie) {
      setPoster(movie);
      disc = mountDisc(discBox, movie, ctx, true, disc);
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
        if (disc) disc.relabel(movie);
        if (movie.poster_url) setPoster(movie);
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
      phase: () => "open",
      destroy() {
        if (disc) disc.destroy();
      },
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
    const onControl = Boolean(event.target.closest("a, button"));

    // Step 1, the held box: arrows turn and tilt it, Enter opens it.
    if (ctx.view.phase() === "held") {
      const nudge = P ? P.keyNudge(event.key) : null;
      if (nudge) {
        event.preventDefault();
        ctx.view.nudge(nudge);
      } else if (event.key === "Enter" && !onControl) {
        // (On the box itself Enter is its own click.)
        event.preventDefault();
        ctx.view.openFromHold();
      }
      return;
    }

    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      go(ctx, event.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    if (event.key === "Enter" && !onControl) {
      event.preventDefault();
      ctx.view.toggleTurn();
      return;
    }
    // Space stops / starts the disc (a focused button still uses Space for itself).
    if (event.key === " " && (!onControl || event.target.closest(".dvd-disc"))) {
      event.preventDefault();
      ctx.view.toggleSpin();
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
    if (ctx.view && typeof ctx.view.destroy === "function") ctx.view.destroy();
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
    let start = null;
    ctx.busy = true;
    try {
      start = await ctx.view.enter(from);
    } finally {
      ctx.busy = false;
    }
    // Focus the held box (step 1) or the title (open case), unless the user moved it.
    if (!ctx.closed && start && document.activeElement === ctx.view.root) {
      start.focus({ preventScroll: true });
    }
  }

  function isOpen() {
    return active !== null;
  }

  root.DiscoDVD = { open, close, isOpen };
})(window);
