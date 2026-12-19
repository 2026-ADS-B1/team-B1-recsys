/*
 * The DVD case of Videoclub Disco Loco, the movie page (01_DESIGN.md §9, US6.15 #199).
 *
 *   DiscoDVD.open(list, index, options)  opens list[index]
 *     list     the films of the current view, in order (shelf movies, GET /movies
 *              rows…): { movie_id, title, year, genres, poster_url, because?, … }
 *     options  onClose({ ratedSomething })  called once when the case closes
 *              canRate      true for a member (the stars are theirs)
 *              boxFor(i)    the box element of list[i]: the case comes out of it
 *                           and goes back into it; the focus goes back to it on close
 *              renderStars(slot, movie, { markRated })  draws the stars instead of
 *                           DiscoStars (js/stars.js), the single place that draws them
 *   DiscoDVD.close()   DiscoDVD.isOpen()
 *
 * Desktop: ONE 3D object from start to end (CSS 3D, real DOM text). It uses the
 * screen: the open case fills the window, with only a small × (top right) and a
 * Turn over pill (bottom) floating over the dim.
 *   Click 1  the same box flies from its shelf slot to the centre (FLIP), closed: front
 *            poster, back cover, spine, plastic edges. The page dims a little.
 *            Drag turns it in place (Y free, X ±25°); on release it keeps turning
 *            with friction, then settles on its front or its back, whichever is
 *            nearer. Keys: ← → turn 30°, ↑ ↓ tilt, Enter opens, T turns over.
 *   Click 2  the cover swings open on its spine hinge while the case slides to keep
 *            the open spread centred (one motion). The inside of the cover (left)
 *            has the film printed on it, rendered from the start, scrolling inside
 *            itself: title, facts, rating stats + histogram, your rating, genres,
 *            synopsis, post-it, similar films (a click shows that film in the same
 *            case). The right half is the tray: the disc rises a little and spins
 *            slowly (poster label, or the printed label); drag spins it in place, a
 *            click opens the trailer search. Drag the tray to turn the open case.
 *            Keys: T or Enter turns over, Space stops / starts the disc.
 *   Close    (a click outside the case, the ×, or Esc) is the exact reverse: the
 *            cover swings closed on the same path, the spread slides back, the case
 *            flies back into its shelf slot and the box is there again.
 *            Close also reverses an opening that is still playing, from where it is.
 * The open / close and the flight are Web Animations (element.animate): the
 * Animation objects are kept and reversed to close (js/case-logic.js gives the
 * keyframes). Nothing moves away from its centre when dragged: js/physics.js only
 * gives rotations.
 * Reduced motion (Rebeca's decision): the same object, the same flight, swing and
 * reverse, about 70 % of the time. Only these change: no idle spin of the disc, a
 * softer disc rise, and inertia that stops sooner.
 * Below 640 px: a bottom sheet (js/sheet.js) in the order of §9, with a small disc
 * (poster label) that spins in place, and a "Watch the trailer" button.
 *
 * Data: what the list has first, then DiscoStore.movieDetails(id) and
 * DiscoStore.similar(id, 3) in parallel. Each part that waits says "Rewinding…";
 * if a request fails the case keeps the known data and shows a small note only
 * where something is missing.
 *
 * Browser only: window.DiscoDVD (needs js/logic.js, js/poster.js, js/box.js,
 * js/store.js, js/sheet.js, js/physics.js, js/case-logic.js and js/stars.js).
 */
(function (root) {
  "use strict";

  const L = root.RecsysLogic;
  const P = root.DiscoPhysics;
  const CL = root.DiscoCaseLogic;
  const MOBILE = "(max-width: 639.98px)";
  const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const SIMILAR_N = 3;
  const WAITING = "Rewinding…";

  // Timing (ms): the flight, the swing and the disc rise come from DiscoCaseLogic.caseTiming.
  const SETTLE_MAX_MS = 600;

  // Motion (deg, seconds). See js/physics.js: rotations only.
  const TURN = { friction: 2.4, coastMin: 40, stiffness: 110, damping: 2 * Math.sqrt(110) };
  const TURN_CALM = { friction: 14, coastMin: 60, stiffness: 260, damping: 2 * Math.sqrt(260) };
  const TURN_FRONT = { friction: 6, coastMin: 1e9, stiffness: 320, damping: 2 * Math.sqrt(320) }; // quick, before opening / closing
  const BOX_MAX_SPIN = 1080;
  const DISC_IDLE = 45; // a playing DVD, slowly
  const DISC_BACK_TO_IDLE = 1.1;
  const DISC_BACK_CALM = 7;
  const DISC_MAX_SPIN = 1440;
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

  // No waiting when nothing moves (hidden tab).
  function wait(ms) {
    if (!ms || document.hidden) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function clamp(value, max) {
    return Math.max(-max, Math.min(max, value));
  }

  function canAnimateFrames() {
    return Boolean(P) && typeof root.requestAnimationFrame === "function";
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

  // After a drag, the browser may still send a click (on the case, the disc link, or
  // whatever is under the pointer): it is not a click, so it is dropped.
  function swallowNextClick() {
    const stop = (event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("click", stop, true);
    setTimeout(() => document.removeEventListener("click", stop, true), 0);
  }

  function capture(node, event) {
    try {
      node.setPointerCapture(event.pointerId);
    } catch (e) {
      /* the pointer is gone already */
    }
  }

  /**
   * The case turning in place: drag (on the handles given to attach), inertia, then a
   * spring to its rest angle. `tilt` is the wrapper that turns (its origin is the
   * centre of the case, set once in the CSS). After a drag the case settles on its front
   * (0°) or its back (180°), whichever is nearer once it has slowed down; Turn over and
   * the keys choose the rest angle themselves. X always rests at 0° after a drag.
   * onRest(restY) is called when the rest angle changes.
   */
  function caseMotion(tilt, ctx, onRest) {
    const opts = ctx.calm ? TURN_CALM : TURN;
    let y = { angle: 0, velocity: 0, springing: true };
    let x = { angle: 0, velocity: 0, springing: true };
    let restY = 0;
    let restX = 0;
    let drag = null;
    let coasting = false; // released after a drag, the rest angle is not chosen yet
    let waiters = [];
    let fast = false; // reset(): a quick spring straight to the front

    function render() {
      tilt.style.transform = P.boxTransform({ rotX: x.angle, rotY: y.angle });
    }

    function snap() {
      fast = false;
      coasting = false;
      y = { angle: restY, velocity: 0, springing: true };
      x = { angle: restX, velocity: 0, springing: true };
      render();
      const done = waiters;
      waiters = [];
      done.forEach((resolve) => resolve());
    }

    function setRest(nextY, nextX) {
      const normal = ((nextY % 360) + 360) % 360;
      const changed = normal !== restY;
      restY = normal;
      restX = P.clampTilt(nextX, P.BOX.maxTilt);
      if (changed && typeof onRest === "function") onRest(restY);
    }

    function step(dt) {
      if (drag) {
        render();
        return true;
      }
      const o = fast ? TURN_FRONT : opts;
      // The coast is over: settle on the nearer face, front or back.
      if (coasting && Math.abs(y.velocity) <= o.coastMin) {
        coasting = false;
        setRest(P.restAfterCoast(y.angle), 0);
        y.springing = true;
        x.springing = true;
      }
      const eps = fast ? 0.4 : 0.05; // the quick spring hands over a bit earlier (then snaps)
      y = P.angleStep(y, restY, dt, o);
      x = P.angleStep(x, restX, dt, { ...o, max: P.BOX.maxTilt });
      const still =
        !coasting &&
        y.springing &&
        x.springing &&
        P.settled(P.shortestTurn(restY, y.angle), y.velocity, eps) &&
        P.settled(x.angle - restX, x.velocity, eps);
      if (still) {
        snap();
        return false;
      }
      render();
      return true;
    }

    const loop = canAnimateFrames() ? createLoop(step) : null;
    const go = () => (loop ? loop.start() : snap());

    /** Lets `handle` turn the case; `ignore` (a selector) keeps some targets out. */
    function attach(handle, ignore, onGrab) {
      handle.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 || drag || ctx.busy || ctx.closing || !loop) return;
        if (ignore && event.target.closest(ignore)) return;
        capture(handle, event);
        if (typeof onGrab === "function") onGrab();
        drag = {
          id: event.pointerId,
          gesture: P.startGesture(event.clientX, event.clientY, event.timeStamp),
          base: { rotY: y.angle, rotX: x.angle },
        };
        // Catch it: whatever was turning stops under the hand. The rest angle is chosen
        // only when it has slowed down after the release.
        fast = false;
        coasting = false;
        y = { angle: y.angle, velocity: 0, springing: false };
        x = { angle: x.angle, velocity: 0, springing: false };
        loop.start();
      });
      handle.addEventListener("pointermove", (event) => {
        if (!drag || event.pointerId !== drag.id) return;
        P.moveGesture(drag.gesture, event.clientX, event.clientY, event.timeStamp);
        const pose = P.dragPose(drag.base, event.clientX - drag.gesture.startX, event.clientY - drag.gesture.startY);
        y.angle = pose.rotY;
        x.angle = pose.rotX;
      });
      const up = (event) => {
        if (!drag || event.pointerId !== drag.id) return;
        const end = P.endGesture(drag.gesture, event.timeStamp, SAMPLE_MS);
        drag = null;
        const flick = !end.click && event.type === "pointerup";
        const spin = flick ? P.releaseSpin(end.velocity) : { rotY: 0, rotX: 0 };
        y = { angle: y.angle, velocity: clamp(spin.rotY, BOX_MAX_SPIN), springing: false };
        x = { angle: x.angle, velocity: clamp(spin.rotX, BOX_MAX_SPIN / 4), springing: false };
        coasting = !end.click;
        if (end.click) {
          y.springing = true;
          x.springing = true;
        }
        if (flick) swallowNextClick(); // a drag never clicks
        loop.start();
      };
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
      handle.addEventListener("dragstart", (event) => event.preventDefault());
    }

    render();
    return {
      attach,
      isTurned: () => restY === 180,
      /** Arrow keys: {rotY, rotX} degrees more, with the spring. */
      nudge(by) {
        if (drag) return;
        fast = false;
        coasting = false;
        setRest(restY + by.rotY, restX + by.rotX);
        y.springing = true;
        x.springing = true;
        go();
      },
      turnOver() {
        if (drag) return;
        fast = false;
        coasting = false;
        setRest(P.nearestMultiple(restY, 180) + 180, 0);
        y.springing = true;
        x.springing = true;
        go();
      },
      /** Back to the front, flat; resolves when it is there (or after a short time). */
      reset() {
        drag = null;
        coasting = false;
        setRest(0, 0);
        if (!loop || (P.settled(P.shortestTurn(0, y.angle), y.velocity, 0.4) && P.settled(x.angle, x.velocity, 0.4))) {
          snap(); // already facing front: no wait
          return Promise.resolve();
        }
        fast = true;
        y.springing = true;
        x.springing = true;
        return new Promise((resolve) => {
          const timer = setTimeout(() => {
            snap(); // hidden tab: no frames, go straight there
            resolve();
          }, SETTLE_MAX_MS);
          waiters.push(() => {
            clearTimeout(timer);
            resolve();
          });
          loop.start();
        });
      },
      destroy() {
        if (loop) loop.destroy();
        const done = waiters;
        waiters = [];
        done.forEach((resolve) => resolve());
      },
    };
  }

  /**
   * The disc spinning in place: slowly on its own while ctx.discSpin is on and it is
   * out of the tray (never with reduced motion); drag spins it (the angle around its
   * centre); on release it keeps the speed and slows back to the idle speed.
   */
  function discMotion(disc, ctx) {
    const spin = disc.querySelector(".dvd-disc__spin");
    const s = { angle: 0, speed: 0 };
    let drag = null;

    const idle = () => (ctx.discSpin && ctx.discOut && !ctx.calm ? DISC_IDLE : 0);

    function render() {
      spin.style.transform = P.discTransform(s.angle);
    }

    function step(dt) {
      if (!drag) {
        s.speed = P.approach(s.speed, idle(), dt, ctx.calm ? DISC_BACK_CALM : DISC_BACK_TO_IDLE);
        s.angle = (s.angle + s.speed * dt) % 360;
      }
      const still = !drag && !idle() && Math.abs(s.speed) < 0.5;
      if (still) s.speed = 0;
      render();
      return !still;
    }

    const loop = createLoop(step);

    disc.draggable = false;
    disc.addEventListener("dragstart", (event) => event.preventDefault());

    disc.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || drag) return;
      capture(disc, event);
      const rect = disc.getBoundingClientRect();
      const point = { x: event.clientX, y: event.clientY };
      drag = {
        id: event.pointerId,
        gesture: P.startGesture(point.x, point.y, event.timeStamp),
        centre: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
        last: point,
        turned: 0,
        turns: [{ t: event.timeStamp, x: 0, y: 0 }],
      };
      s.speed = 0;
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
    });

    function up(event) {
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
    disc.addEventListener("pointerup", up);
    disc.addEventListener("pointercancel", up);

    render();
    loop.start();
    return { wake: () => loop.start(), destroy: () => loop.destroy() };
  }

  // ---------- data (kept while the page is open: a film is not asked twice) ----------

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

  // ---------- the disc (shared by the case and the sheet) ----------

  /** The label: the poster cropped in a circle, or the printed label when there is none. */
  function fillLabel(label, movie) {
    const choice = CL.discLabelFor(movie);
    label.textContent = "";
    label.classList.toggle("dvd-disc__label--printed", choice.kind === "printed");
    if (choice.kind === "poster") {
      const img = el("img", "dvd-disc__poster");
      img.src = choice.url;
      img.alt = "";
      img.decoding = "async";
      img.draggable = false;
      img.addEventListener("error", () => fillLabel(label, { ...movie, poster_url: null }), { once: true });
      label.appendChild(img);
      return;
    }
    label.style.setProperty("--label-a", choice.colours[0]);
    label.style.setProperty("--label-b", choice.colours[1]);
    label.append(
      el("span", "dvd-disc__print-title", choice.title),
      el("span", "dvd-disc__print-year", choice.year),
      el("span", "dvd-disc__print-shop", "Disco Loco")
    );
  }

  /**
   * The disc: a link to the trailer search. Inside, the body (rises out of the tray),
   * the part that spins (label, clear ring, hole) and a sheen that stays still.
   */
  function buildDisc(movie, small) {
    const disc = el("a", `dvd-disc${small ? " dvd-disc--small" : ""}`);
    disc.href = L.trailerUrl(movie.title, movie.year);
    disc.target = "_blank";
    disc.rel = "noopener";
    disc.setAttribute("aria-label", `Watch the trailer of ${fullTitle(movie)} on YouTube (opens a new tab)`);
    const body = el("span", "dvd-disc__body");
    body.setAttribute("aria-hidden", "true");
    const spin = el("span", "dvd-disc__spin");
    const label = el("span", "dvd-disc__label");
    fillLabel(label, movie);
    spin.append(label, el("span", "dvd-disc__ring"), el("span", "dvd-disc__hole"));
    body.append(spin, el("span", "dvd-disc__sheen"));
    disc.appendChild(body);
    return disc;
  }

  /** Puts a new disc in `slot` and starts its motion. */
  function mountDisc(slot, movie, ctx, small, previous) {
    if (previous) previous.destroy();
    const disc = buildDisc(movie, small);
    slot.textContent = "";
    slot.appendChild(disc);
    const motion = canAnimateFrames() ? discMotion(disc, ctx) : null;
    let labelled = CL.discLabelFor(movie);
    return {
      disc,
      relabel(next) {
        const choice = CL.discLabelFor(next);
        if (choice.kind === labelled.kind && choice.url === labelled.url && choice.title === labelled.title) return;
        labelled = choice;
        fillLabel(disc.querySelector(".dvd-disc__label"), next);
      },
      wake() {
        if (motion) motion.wake();
      },
      destroy() {
        if (motion) motion.destroy();
      },
    };
  }

  // ---------- the film's data, printed inside (shared by the case and the sheet) ----------

  /** The stars: the page's renderStars if it gives one, else DiscoStars (js/stars.js). */
  function fillStars(slot, movie, ctx) {
    const hadFocus = slot.contains(document.activeElement);
    const markRated = () => (ctx.ratedSomething = true);
    slot.textContent = "";
    slot.hidden = false;
    if (typeof ctx.options.renderStars === "function") {
      ctx.options.renderStars(slot, movie, { markRated });
    } else if (root.DiscoStars) {
      root.DiscoStars.render(slot, movie, {
        canRate: Boolean(ctx.options.canRate),
        seenButton: true,
        markRated,
        onChange: (value) => {
          const cached = detailsCache.get(movie.movie_id);
          if (cached) cached.my_rating = value;
          if (ctx.movie && ctx.movie.movie_id === movie.movie_id) ctx.movie.my_rating = value;
          ctx.starsFor = { id: movie.movie_id, rating: value };
        },
      });
    }
    if (hadFocus) {
      const control = slot.querySelector('[role="slider"], button, a');
      if (control) control.focus({ preventScroll: true });
    }
    ctx.starsFor = { id: movie.movie_id, rating: movie.my_rating };
  }

  /** Average, count in words and the histogram (only when the API gives one). */
  function fillStats(box, movie, detailsState) {
    const stats = CL.ratingStats(movie);
    box.textContent = "";
    if (!stats.mean && !stats.count && detailsState !== "loading") {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const head = el("p", "dvd-stats__head");
    if (stats.mean) {
      const mean = el("span", "dvd-stats__mean", `★ ${stats.mean}`);
      mean.setAttribute("aria-label", `Average ${stats.mean} out of 5`);
      head.appendChild(mean);
    }
    head.appendChild(el("span", "dvd-stats__count", stats.countText));
    box.appendChild(head);

    if (stats.bars) {
      const chart = el("div", "dvd-stats__chart");
      chart.setAttribute("role", "img");
      chart.setAttribute("aria-label", `How the ratings are spread. ${stats.summary}`);
      const bars = el("div", "dvd-stats__bars");
      stats.bars.forEach((bar) => {
        const b = el("span", "dvd-stats__bar");
        b.style.setProperty("--bar", String(Math.max(bar.height, bar.count ? 0.04 : 0)));
        b.title = `${CL.starText(bar.value)}: ${bar.count.toLocaleString("en-US")} (${bar.share}%)`;
        bars.appendChild(b);
      });
      const axis = el("div", "dvd-stats__axis");
      axis.setAttribute("aria-hidden", "true");
      axis.append(el("span", "", "½★"), el("span", "", "5★"));
      chart.append(bars, axis);
      box.appendChild(chart);
    } else if (detailsState === "loading" && movie.rating_histogram === undefined) {
      // The chart keeps its place while the details come.
      const wait = el("div", "dvd-stats__chart dvd-stats__chart--waiting");
      wait.appendChild(waiting());
      box.appendChild(wait);
    }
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
      stats: el("section", "dvd-stats"),
      genres: el("ul", "dvd-info__genres"),
      synopsis: el("div", "dvd-info__synopsis"),
      postit: el("p", "postit dvd-info__postit"),
      stars: el("div", "dvd-info__stars"),
      similar: el("section", "dvd-similar"),
    };
    parts.title.id = "dvd-title";
    parts.title.tabIndex = -1;
    parts.genres.setAttribute("aria-label", "Genres");
    parts.stats.setAttribute("aria-label", "Ratings");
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

      fillStats(parts.stats, movie, status.details);

      parts.genres.textContent = "";
      (movie.genres || []).forEach((genre) => parts.genres.appendChild(el("li", "chip", genre)));
      parts.genres.hidden = !parts.genres.children.length;

      fillSynopsis(parts.synopsis, movie, status.details);

      const because = movie.because && movie.because.title;
      parts.postit.textContent = because ? `Staff pick · because you liked ${L.cleanTitle(because)}` : "";
      parts.postit.hidden = !because;

      // The stars again only when the member's rating arrived or changed.
      const drawn = ctx.starsFor;
      if (!drawn || drawn.id !== movie.movie_id || drawn.rating !== movie.my_rating) fillStars(parts.stars, movie, ctx);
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
    // More only when the 4 lines cut the text (measured once it is laid out).
    requestAnimationFrame(() => {
      more.hidden = !(p.scrollHeight > p.clientHeight + 1);
    });
  }

  // ---------- focus ----------

  function focusables(container) {
    return Array.from(container.querySelectorAll(FOCUSABLE)).filter(
      (node) => !node.hidden && !node.closest("[inert]") && !node.closest("[hidden]") && node.getClientRects().length > 0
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

  // ---------- one open case ----------

  function createContext(list, index, options) {
    return {
      list: Array.isArray(list) ? list : [],
      index,
      movie: null, // what is shown (list[index] or a similar film)
      options: options || {},
      ratedSomething: false,
      discSpin: true, // Space stops / starts the disc
      discOut: false, // the disc is out of the tray (the case is open)
      calm: reducedMotion(),
      starsFor: null,
      slot: null, // the shelf box that is empty while its film is in the hand
      loadId: 0,
      status: { details: "loading", similar: "loading" },
      view: null, // desktop case or mobile sheet
      busy: false,
      closed: false,
    };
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

  // ---------- desktop: the case, one 3D object ----------

  function buildCase(ctx) {
    const timing = CL.caseTiming(ctx.calm);
    let depth = 0; // the thickness, from the size (10 % of the width, like the shelf box)
    const overlay = el("div", "dvd-overlay");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "dvd-title");
    overlay.tabIndex = -1;

    let size = CL.caseSize(root.innerWidth, root.innerHeight);
    let frontLabel = null; // the title label of the shelf box, while the case flies
    let frontSticker = null; // the TOP sticker of the front, if the film has one
    const anims = { fly: null, turn: null, label: null, sticker: null, dim: null, swing: null, spread: null, rise: null };

    function setSize() {
      size = CL.caseSize(root.innerWidth, root.innerHeight);
      depth = size.depth;
      overlay.style.setProperty("--u", String(size.width / (ctx.from ? ctx.from.width : size.width / 3)));
      overlay.style.setProperty("--case-w", `${size.width}px`);
      overlay.style.setProperty("--case-h", `${size.height}px`);
      overlay.style.setProperty("--case-d", `${depth}px`);
      // The open spread slides half a case: keep it centred at the new size.
      if (anims.spread && anims.spread.effect) anims.spread.effect.setKeyframes(CL.spreadFrames(size.width, depth));
    }
    setSize();
    root.addEventListener("resize", setSize);

    // A click outside the case closes it (only when it also started there: never the end of a drag).
    const scrim = el("div", "dvd-overlay__scrim");
    let scrimArmed = false;
    scrim.addEventListener("pointerdown", () => (scrimArmed = true));
    scrim.addEventListener("click", () => {
      if (scrimArmed) close();
      scrimArmed = false;
    });

    const area = el("div", "dvd-area");
    const scene = el("div", "dvd-scene"); // the perspective
    const fly = el("div", "dvd-fly"); // the flight from / back to the shelf slot (FLIP)
    const tilt = el("div", "dvd-tilt"); // the drag turns this, around the centre of the case
    const spread = el("div", "dvd-spread"); // slides half a case while the cover opens
    const obj = el("div", "dvd-obj"); // the case and its faces

    const face = (name) => el("div", `dvd-obj__face dvd-obj__${name}`);

    // Back cover.
    const back = face("back");
    back.setAttribute("aria-hidden", "true");
    const backTitle = el("p", "dvd-obj__back-title");
    const backFacts = el("p", "dvd-obj__back-facts");
    const backLine = el("p", "dvd-obj__back-line");
    const backGenres = el("p", "dvd-obj__back-genres");
    const strip = el("div", "dvd-obj__strip");
    strip.append(el("span", "dvd-obj__shop", "Disco Loco"), el("span", "dvd-obj__barcode"));
    back.append(backTitle, backFacts, backLine, backGenres, strip);

    // Spine and edges.
    const spine = face("spine");
    spine.setAttribute("aria-hidden", "true");
    const spineTitle = el("span", "dvd-obj__spine-title");
    const spineYear = el("span", "dvd-obj__spine-year");
    spine.append(spineTitle, spineYear);
    const edges = ["right", "top", "bottom"].map((side) => {
      const edge = face(`edge dvd-obj__edge--${side}`);
      edge.setAttribute("aria-hidden", "true");
      return edge;
    });

    // The tray (right half when open): the disc.
    const tray = face("tray");
    tray.setAttribute("role", "group");
    tray.setAttribute("aria-label", "The disc");
    const traySlot = el("div", "dvd-obj__disc");
    const trayHint = el("p", "dvd-obj__tray-hint");
    trayHint.setAttribute("aria-hidden", "true");
    tray.append(traySlot, trayHint);

    // The cover: poster outside, the film printed inside; it swings on the spine.
    const cover = el("div", "dvd-obj__cover");
    const front = face("front");
    front.setAttribute("aria-hidden", "true");
    const frontPoster = el("div", "dvd-obj__poster");
    front.appendChild(frontPoster);
    const inner = face("inner");
    inner.setAttribute("aria-label", "About the film");
    inner.setAttribute("role", "group");
    const info = buildInfo(ctx);
    const head = el("div", "dvd-info__head");
    head.append(info.title, info.sticker);
    inner.append(head, info.facts, info.stats, info.stars, info.genres, info.synopsis, info.postit, info.similar);
    cover.append(front, inner);

    obj.append(back, spine, ...edges, tray, cover);
    spread.appendChild(obj);
    tilt.appendChild(spread);
    fly.appendChild(tilt);
    scene.appendChild(fly);

    // Closed, the whole case is one button: drag to turn, click to open.
    const grab = el("button", "dvd-grab");
    grab.type = "button";
    grab.setAttribute("aria-describedby", "dvd-hint dvd-keys");
    const keys = el("span", "", "Arrow keys turn the case, T turns it over, Enter opens it.");
    keys.id = "dvd-keys";
    keys.hidden = true;
    area.append(scene, grab, keys);

    // Floating, over the dim: they take no room from the case.
    const hint = el("p", "dvd-hint", "Drag to turn · click to open");
    hint.id = "dvd-hint";
    const turn = el("button", "dvd-turn");
    turn.type = "button";
    turn.title = "Turn over (T)";
    const turnIcon = el("span", "dvd-turn__icon", "↻");
    turnIcon.setAttribute("aria-hidden", "true");
    const turnText = el("span", "dvd-turn__text", "Turn over");
    turn.append(turnIcon, turnText);
    const closeButton = el("button", "dvd-x");
    closeButton.type = "button";
    closeButton.title = "Close (Esc)";
    closeButton.setAttribute("aria-label", "Close");
    const closeIcon = el("span", "", "×");
    closeIcon.setAttribute("aria-hidden", "true");
    closeButton.appendChild(closeIcon);

    overlay.append(scrim, area, hint, turn, closeButton);

    let phase = "closed"; // "closed" or "open"
    let disc = null;

    const hideHint = () => hint.classList.add("dvd-hint--gone");
    const motion = caseMotion(tilt, ctx, () => setInert());
    motion.attach(grab, null, hideHint);
    motion.attach(tray, ".dvd-disc", hideHint); // open: drag the tray (not the disc) to turn the case
    grab.addEventListener("click", () => openCase());
    turn.addEventListener("click", () => turnOver());
    closeButton.addEventListener("click", () => close());

    function turnOver() {
      if (ctx.busy || ctx.closing) return;
      hideHint();
      motion.turnOver();
    }

    function setInert() {
      const turned = motion.isTurned();
      inner.inert = phase !== "open" || turned;
      tray.inert = phase !== "open" || turned;
      turnText.textContent = turned ? "Turn back" : "Turn over";
    }

    function setPhase(to) {
      phase = to;
      grab.hidden = to === "open";
      setInert();
    }

    function setTrayHint() {
      const base = "Click the disc for the trailer";
      trayHint.textContent = ctx.calm ? base : `${base} · Space ${ctx.discSpin ? "stops" : "spins"} it`;
    }

    function fillOutside(movie, detailsState) {
      grab.setAttribute("aria-label", `${fullTitle(movie)}, closed case. Open it`);
      obj.style.setProperty("--cover-colour", L.coverFor(movie).colour);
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
    }

    /** The front of the case: the same parts as the shelf box (js/box.js). */
    function setPoster(movie) {
      frontPoster.textContent = "";
      frontPoster.append(...root.DiscoBox.frontParts(movie));
      frontLabel = frontPoster.querySelector(".dvd__label");
      frontSticker = frontPoster.querySelector(".dvd__sticker");
    }

    // ----- Web Animations: kept, and reversed to go back -----

    function play(node, frames, duration, easing, fill) {
      if (typeof node.animate !== "function") {
        // No Web Animations: jump to the end (the case still works).
        Object.assign(node.style, { transform: frames[frames.length - 1].transform || "" });
        return null;
      }
      return node.animate(frames, { duration, easing, fill: fill || "both" });
    }

    function done(anim) {
      return anim ? anim.finished.then(() => undefined, () => undefined) : Promise.resolve();
    }

    /** Plays `anim` towards its end (forward) or its start (backward), from where it is. */
    function steer(anim, forward) {
      if (!anim) return Promise.resolve();
      if (anim.playbackRate > 0 !== forward) anim.reverse();
      else if (anim.playState === "paused") anim.play();
      return done(anim);
    }

    /** The cover on its hinge (and the spread with it, unless coverOnly). */
    function swingTo(open, coverOnly) {
      if (!anims.swing) {
        if (!open) return Promise.resolve();
        anims.swing = play(cover, CL.swingFrames(depth), timing.swing, timing.swingEasing);
        anims.spread = play(spread, CL.spreadFrames(size.width, depth), timing.swing, timing.swingEasing);
        return Promise.all([done(anims.swing), done(anims.spread)]);
      }
      const runs = [steer(anims.swing, open)];
      if (!coverOnly) runs.push(steer(anims.spread, open));
      return Promise.all(runs);
    }

    /** The disc rises a little out of the tray (and goes back in). */
    function riseTo(out) {
      ctx.discOut = out;
      if (disc) disc.wake();
      const body = traySlot.querySelector(".dvd-disc__body");
      if (!body) return Promise.resolve();
      if (!anims.rise || !anims.rise.effect || anims.rise.effect.target !== body) {
        if (!out) return Promise.resolve();
        anims.rise = play(
          body,
          [
            { transform: "scale(1)", boxShadow: "0 3px 8px rgba(0, 0, 0, 0.4)" },
            { transform: `scale(${timing.riseScale})`, boxShadow: "0 22px 40px rgba(0, 0, 0, 0.55), 0 6px 14px rgba(0, 0, 0, 0.35)" },
          ],
          timing.rise,
          "cubic-bezier(0.2, 0.7, 0.3, 1)"
        );
        return done(anims.rise);
      }
      return steer(anims.rise, out);
    }

    // ----- the flight: FLIP between the shelf slot and the centre -----

    /**
     * The sticker has its own fixed size on the case, not a zoom of the box one. During
     * the flight it goes from the look of the box sticker to its own (scale 1).
     */
    function stickerFrames(slotWidth) {
      const small = ctx.from && ctx.from.sticker;
      if (!small || !frontSticker || !frontSticker.offsetWidth) return null;
      const zoom = size.width / slotWidth;
      const shift = small.inset * zoom - frontSticker.offsetTop;
      return [
        { scale: String((small.size * zoom) / frontSticker.offsetWidth), translate: `${-shift}px ${shift}px` },
        { scale: "1", translate: "0px 0px" },
      ];
    }

    function slotRect() {
      const slot = ctx.slot;
      if (!slot || !document.contains(slot)) return null;
      const rect = boxRect(slot);
      const inView = rect.width > 0 && rect.bottom > 0 && rect.top < root.innerHeight && rect.right > 0 && rect.left < root.innerWidth;
      return inView ? rect : null;
    }

    function homeRect() {
      return fly.getBoundingClientRect();
    }

    async function zoomIn() {
      const from = slotRect();
      // The case takes off as the box stood (hovered or not), and turns to the front.
      const scale = from ? size.width / from.width : 1;
      if (from) anims.turn = play(tilt, CL.poseFrames(ctx.from && ctx.from.pose, scale), timing.flight, timing.flightEasing, "backwards");
      if (from && frontLabel && ctx.from && ctx.from.label > 0) {
        anims.label = play(frontLabel, [{ opacity: ctx.from.label }, { opacity: 0 }], timing.flight, "ease", "backwards");
      }
      anims.dim = play(scrim, [{ opacity: 0 }, { opacity: 1 }], timing.flight, "ease");
      const sticker = from && stickerFrames(from.width);
      if (sticker) anims.sticker = play(frontSticker, sticker, timing.flight, timing.flightEasing, "backwards");
      if (from) anims.fly = play(fly, CL.flightFrames(from, homeRect()), timing.flight, timing.flightEasing);
      await Promise.all([done(anims.fly), done(anims.turn), done(anims.dim)]);
    }

    /** The exact reverse of zoomIn: the same frames backwards, the easing mirrored. */
    async function zoomOut() {
      if (anims.fly && anims.fly.playState === "running") {
        // Still flying in: turn round from where it is.
        const running = [anims.fly, anims.turn, anims.label, anims.sticker, anims.dim];
        await Promise.all(running.map((anim) => steer(anim, false)));
        return;
      }
      if (anims.fly) anims.fly.cancel(); // its end is the case's own place
      const to = slotRect();
      if (to) {
        anims.fly = play(fly, CL.reversed(CL.flightFrames(to, homeRect())), timing.flight, CL.mirrorEasing(timing.flightEasing), "forwards");
        // It lands as the box stands at rest; the hover / focus lifts it afterwards.
        const landing = CL.reversed(CL.poseFrames(CL.SHELF_REST, 1));
        anims.turn = play(tilt, landing, timing.flight, CL.mirrorEasing(timing.flightEasing), "forwards");
        const sticker = stickerFrames(to.width);
        if (sticker) {
          anims.sticker = play(frontSticker, CL.reversed(sticker), timing.flight, CL.mirrorEasing(timing.flightEasing), "forwards");
        }
      }
      if (anims.dim) anims.dim.cancel();
      anims.dim = play(scrim, [{ opacity: 1 }, { opacity: 0 }], timing.flight, CL.mirrorEasing("ease"), "forwards");
      await Promise.all([done(anims.fly), done(anims.turn), done(anims.dim)]);
    }

    // ----- the two clicks -----

    async function openCase() {
      if (phase !== "closed" || ctx.busy || ctx.closing || ctx.closed) return;
      hideHint();
      ctx.busy = true;
      try {
        await motion.reset(); // face front, flat
        if (ctx.closing) return;
        setPhase("open");
        info.title.focus({ preventScroll: true }); // the case button is gone
        await swingTo(true);
        if (ctx.closing) return;
        riseTo(true);
      } finally {
        if (!ctx.closing) ctx.busy = false;
      }
    }

    function show(movie, status, similar) {
      info.update(movie, status);
      info.updateSimilar(status.similar === "ready" ? "ready" : "loading", similar);
      fillOutside(movie, status.details);
      setPoster(movie);
      disc = mountDisc(traySlot, movie, ctx, false, disc);
      setTrayHint();
      inner.scrollTop = 0;
    }

    return {
      root: overlay,
      show,
      details(movie, status) {
        info.update(movie, status);
        fillOutside(movie, status.details);
        if (disc) disc.relabel(movie);
        // A better poster may have come with the details.
        if (movie.poster_url) setPoster(movie);
      },
      similar(state, movies) {
        info.updateSimilar(state, movies);
      },
      /** Click 1: the box flies to the centre, closed. Returns the element to focus. */
      async enter() {
        setPhase("closed");
        await zoomIn();
        return grab;
      },
      phase: () => phase,
      nudge(by) {
        if (phase === "closed" && !ctx.busy) {
          hideHint();
          motion.nudge(by);
        }
      },
      openCase,
      turnOver,
      toggleSpin() {
        ctx.discSpin = !ctx.discSpin;
        setTrayHint();
        if (disc) disc.wake();
      },
      /** A similar film: the cover closes, the film changes, the cover opens again. */
      async swap(movie) {
        if (ctx.busy || ctx.closing) return;
        ctx.busy = true;
        try {
          await motion.reset();
          riseTo(false);
          await swingTo(false, true);
          if (ctx.closing) return;
          present(ctx, movie);
          await swingTo(true, true);
          if (ctx.closing) return;
          riseTo(true);
          info.title.focus({ preventScroll: true });
        } finally {
          if (!ctx.closing) ctx.busy = false;
        }
      },
      destroy() {
        root.removeEventListener("resize", setSize);
        motion.destroy();
        if (disc) disc.destroy();
      },
      /**
       * Close, the exact reverse of the opening: the case faces front, the disc goes
       * down, the cover swings closed and the spread slides back, then the case flies
       * back into its slot. An opening still playing turns round from where it is.
       */
      async leave() {
        ctx.busy = true;
        hideHint();
        try {
          await motion.reset();
          await Promise.all([riseTo(false), swingTo(false)]);
          await zoomOut();
        } finally {
          ctx.restoreSlot(); // in the same frame as the case goes: no flicker
          overlay.remove();
        }
      },
    };
  }

  // ---------- mobile: the bottom sheet ----------

  function buildSheet(ctx) {
    const content = el("div", "dvd-sheet");
    const info = buildInfo(ctx);
    info.title.className = "dvd-info__title dvd-sheet__title";
    ctx.discOut = true; // the small disc is always out

    const top = el("div", "dvd-sheet__top");
    const poster = el("div", "dvd-sheet__poster");
    const heading = el("div", "dvd-sheet__heading");
    const discBox = el("div", "dvd-sheet__disc");
    heading.append(info.title, info.sticker, discBox);
    top.append(poster, heading);

    const trailer = el("a", "button button--primary dvd-sheet__trailer", "Watch the trailer");
    trailer.target = "_blank";
    trailer.rel = "noopener";

    content.append(top, info.facts, info.stats, info.genres, info.synopsis, info.postit, info.stars, trailer, info.similar);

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
        return null;
      },
      phase: () => "open",
      async swap(movie) {
        present(ctx, movie);
        if (sheet && sheet.element) {
          sheet.element.scrollTop = 0;
          sheet.element.focus();
        }
      },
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

    if (ctx.busy) return; // a click or a key during an animation waits (Esc still closes)

    // T turns the case over, open or closed.
    if ((event.key === "t" || event.key === "T") && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      ctx.view.turnOver();
      return;
    }

    // Closed case: arrows turn and tilt it, Enter opens it.
    if (ctx.view.phase() === "closed") {
      const nudge = P ? P.keyNudge(event.key) : null;
      if (nudge) {
        event.preventDefault();
        ctx.view.nudge(nudge);
      } else if (event.key === "Enter" && !onControl) {
        // (On the case button Enter is its own click.)
        event.preventDefault();
        ctx.view.openCase();
      }
      return;
    }

    // Open case: Enter turns it over, Space stops / starts the disc
    // (a focused button still uses Enter and Space for itself).
    if (event.key === "Enter" && !onControl) {
      event.preventDefault();
      ctx.view.turnOver();
      return;
    }
    if (event.key === " " && (!onControl || event.target.closest(".dvd-disc"))) {
      event.preventDefault();
      ctx.view.toggleSpin();
    }
  }

  function returnTarget(ctx) {
    const boxFor = ctx.options.boxFor;
    const box = typeof boxFor === "function" ? boxFor(ctx.index) : null;
    if (box && document.contains(box)) return box;
    return ctx.opener && document.contains(ctx.opener) && ctx.opener !== document.body ? ctx.opener : null;
  }

  /**
   * Shows a shelf box again at once. (With reduced motion base.css gives every
   * property a tiny transition, visibility too: the box would stay hidden, and not
   * focusable, for a frame.)
   */
  function showSlot(box) {
    box.style.transition = "none";
    box.style.visibility = "";
    void box.offsetWidth;
    box.style.transition = "";
  }

  /**
   * The shelf slot the case came out of stays empty while the case is out (also when
   * it shows a similar film): the case flies back into it.
   */
  function emptySlot(ctx) {
    const boxFor = ctx.options.boxFor;
    const box = typeof boxFor === "function" ? boxFor(ctx.index) : null;
    if (!box || !document.contains(box)) return;
    ctx.slot = box;
    box.style.visibility = "hidden";
  }

  /** The place of a shelf box as laid out (without its turn): the flight starts and ends there. */
  function boxRect(box) {
    const inner = box.querySelector(".dvd__case") || box;
    const rect = box.getBoundingClientRect();
    const width = inner.offsetWidth;
    const height = inner.offsetHeight;
    return { left: rect.left, top: rect.top + (rect.height - height) / 2, width, height, right: rect.left + width, bottom: rect.top + height };
  }

  /** How the box of list[index] stands before it leaves the shelf (size, hover, title). */
  function shelfState(ctx) {
    const boxFor = ctx.options.boxFor;
    const box = typeof boxFor === "function" ? boxFor(ctx.index) : null;
    const inner = box && document.contains(box) ? box.querySelector(".dvd__case") : null;
    if (!inner || !inner.offsetWidth) return null;
    const label = box.querySelector(".dvd__label");
    const sticker = box.querySelector(".dvd__sticker");
    return {
      sticker: sticker ? { size: sticker.offsetWidth, inset: sticker.offsetTop } : null,
      width: inner.offsetWidth,
      pose: CL.poseFromMatrix(root.getComputedStyle(inner).transform),
      label: label ? Number(root.getComputedStyle(label).opacity) : 0,
    };
  }

  function restoreSlot(ctx) {
    if (ctx.slot) showSlot(ctx.slot);
    ctx.slot = null;
  }

  // Called once, by close() or by the sheet when it closes itself.
  function finish(ctx) {
    if (ctx.closed) return;
    ctx.closed = true;
    if (active === ctx) active = null;
    if (ctx.view && typeof ctx.view.destroy === "function") ctx.view.destroy();
    restoreSlot(ctx);
    document.removeEventListener("keydown", onKey, true);
    document.documentElement.classList.remove("dvd-open");
    if (root.DiscoMusic && active === null) root.DiscoMusic.duck(false);
    if (!ctx.mobile) {
      const target = returnTarget(ctx);
      if (target) target.focus({ preventScroll: true });
    }
    if (typeof ctx.options.onClose === "function") {
      try {
        ctx.options.onClose({ ratedSomething: ctx.ratedSomething });
      } catch (e) {
        /* the page's problem, not the case's */
      }
    }
  }

  /** Closes the case (no-op when none is open). It may come during an animation: it reverses it. */
  async function close() {
    const ctx = active;
    if (!ctx || ctx.closing) return;
    ctx.closing = true;
    // (On mobile the sheet also calls finish through its onClose; finish runs once.)
    await ctx.view.leave();
    finish(ctx);
  }

  /** Opens list[index]. Returns a promise that resolves when the case is in the hand. */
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
    ctx.restoreSlot = () => restoreSlot(ctx);
    // A similar film becomes the film shown, in the same case.
    ctx.showSimilar = (similar) => {
      if (ctx.busy || ctx.closed) return;
      ctx.view.swap(similar);
    };
    active = ctx;
    if (root.DiscoMusic) root.DiscoMusic.duck(true); // the music steps back while a case is open

    if (ctx.mobile) {
      ctx.view = buildSheet(ctx);
      present(ctx, movie);
      ctx.view.enter();
      return;
    }

    ctx.from = shelfState(ctx); // read before the case covers the shelf
    ctx.view = buildCase(ctx);
    present(ctx, movie);
    document.body.appendChild(ctx.view.root);
    document.documentElement.classList.add("dvd-open");
    document.addEventListener("keydown", onKey, true);
    ctx.view.root.focus({ preventScroll: true });
    emptySlot(ctx); // the box leaves its slot: the case IS that box now

    let start = null;
    ctx.busy = true;
    try {
      start = await ctx.view.enter();
    } finally {
      if (!ctx.closing) ctx.busy = false;
    }
    if (!ctx.closed && !ctx.closing && start && document.activeElement === ctx.view.root) {
      start.focus({ preventScroll: true });
    }
  }

  function isOpen() {
    return active !== null;
  }

  root.DiscoDVD = { open, close, isOpen };
})(window);
