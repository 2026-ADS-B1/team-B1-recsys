/*
 * Pure helpers of the 3D street (js/street3d.js, 01_DESIGN.md §7). No DOM, no WebGL,
 * no fetch, so Node can test them.
 *
 *   canUse3D({ width, reducedMotion, webgl, flag })
 *                         true when the browser can do 3D (the 2D / 3D switch is offered)
 *   shouldStart3D({ width, webgl, flag, view })
 *                         true when a page should open in 3D now (can do 3D and the view is "3d")
 *   entryPlan({ member, action })
 *                         what a button of the entry does: which flight, where it ends
 *   afterCounter({ isNew })
 *                         where a member goes from the counter: onboarding or the shelf
 *   windowChoices()       the two buttons at the shop window (Step inside, Back to the street)
 *   counterChoices(member) what the desk offers (guests also get "Just browsing")
 *   deskScale(w, h)       scale of the desk layout (designed for 1280 x 800)
 *   placeIn3D(page)       the 3D place that stands for a 2D page (street, counter or shelf for now)
 *   pageOfPlace(place)    the 2D page that stands for a 3D place
 *   threeDHref(page, search)  where the header switch goes from a 2D page
 *   twoDHref(place, search)   where the header switch goes from a 3D place
 *   neonLevel(seconds, reducedMotion)
 *                         brightness (0..1) of the neon sign; never more than 3 flashes a second
 *   rainSettings(reducedMotion)
 *                         how many drops, how fast, how long
 *   catIdle(seconds)      the cat's small life: { blink: 0..1, twitch: radians }
 *   windowPosterSlots(n)  where the posters stand in the left shop window
 *   windowPicks(cards, max)  the films for the window: the ones with a poster first, then the others
 *   pixelRatioFor(dpr)    the pixel ratio the renderer uses (capped at 1.5)
 *
 * Walking through the shop (Phase 2):
 *   flightSeconds(s, reduced)     length of a camera walk (reduced motion: 25% shorter, never cut)
 *   afterSignIn({ isNew })        "welcome" (new members: the New members corner, onboarding in 3D) or "shelf"
 *   roomLook(tokens, mode)        colours of the shop inside from the tokens of a room (tokens.css)
 *   mixHex, shade                 colour helpers
 * Free movement and the two new places (aisle = the catalogue, corner = your films):
 *   navItems(member, place)       the 3D navigation, shown IN the header while the 3D shop is on (place: the one marked active)
 *   placeOfState(state)           the place a scene state stands for (the window is part of the street)
 *   routeSteps(from, to)          the stops of a walk between two places ({ steps, doors })
 *   aisleStretch(page, n)         which stretch of the aisle a page of the catalogue stands in
 *   aisleRows(movies)             a catalogue page split over the 4 shelf rows of the two units
 *   aisleSlot(row, i, stretch)    where a box of the aisle stands { x, y, z, ry }
 *   cornerSlot(row, i)            where a box of the corner stands
 *   pageSlice(list, page, size)   one page of a list: { items, page, pages }
 *   yawLook(pos, yaw, dist)       the point the camera looks at when it turns by yaw
 *   stickersFor(movie, options)   the TOP and tag stickers drawn on a box
 *   roomProps(roomId)             the signature 3D details of a themed room (Phase 2b): { props, grayscale }
 *   propColors(tokens, mode)      the colours those details use, from the tokens of the room
 *   shelfRows(shelves)            the shelves of js/shelf-logic.js as the (at most 2) rows of the wall
 *   flattenRows(rows)             every film of the rows in reading order (the list the DVD case gets)
 *   slotZ(i)                      where box i of a row stands along the wall
 *   strollRange(maxCount)         how far the camera can walk along the wall { min, max }
 *   clampStroll(z, range)         keeps the walk inside the range
 *   atlasCell(i, generation)      where the poster of box i is in the texture atlas
 *   encodeSpot / decodeSpot       where you stood on the shelf, saved while you visit a 2D page
 *   shopRedirectHref(search)      address of the 3D shelf for shelf.html to send you to
 *
 * Reduced motion does NOT turn the 3D street off (decision of 17 Dec, 01_DESIGN.md §17
 * is replaced): the street, rain, lamps and neon stay, the camera cuts instead of
 * flying, the rain is slower and sparser and the flicker is only a gentle glow.
 *
 * Works in the browser as window.DiscoStreetLogic and in Node with require() for the tests.
 */
(function (root) {
  "use strict";

  /** Below this width (px) the 2D sign is used. */
  const MIN_WIDTH = 900;
  /** The renderer never draws more than this many pixels per CSS pixel. */
  const MAX_PIXEL_RATIO = 1.5;

  /**
   * True when the browser can do 3D: the flag (street3d) is on, the window is wide enough
   * and WebGL works. The header switch is offered when this is true. reducedMotion is accepted but does not matter here (see above).
   */
  function canUse3D(input) {
    const data = input || {};
    return data.flag === true && data.webgl === true && Number(data.width) >= MIN_WIDTH;
  }

  /** True when a page should open in 3D: the browser can do it and the view (config.view) is "3d". */
  function shouldStart3D(input) {
    return canUse3D(input) && String((input && input.view) || "3d") !== "2d";
  }

  function pixelRatioFor(dpr) {
    const value = Number(dpr);
    return Math.min(Number.isFinite(value) && value > 0 ? value : 1, MAX_PIXEL_RATIO);
  }

  /**
   * What an entry button does.
   *   action: "come-in" | "sign-in" | "browse" | "guest" | "shelf" | "switch"
   *   member: the signed-in member or null
   * Returns { flight, end }:
   *   flight "short"   doors open, a short walk (about 1.5 s)
   *          "counter"  through the door to the desk
   *          "window"   along the pavement to the shop window
   *   end    "shelf" (go to the shelf), "counter" (stay in the shop at the desk) or
   *          "window" (stop at the window: Step inside or Back to the street)
   * A member who is already signed in goes straight to the shelf, unless they ask to
   * switch member (that goes to the counter). Nothing is automatic for a guest: Just
   * browsing stops at the window.
   */
  function entryPlan(input) {
    const data = input || {};
    const action = String(data.action || "");
    const member = Boolean(data.member);
    if (action === "switch" || action === "sign-in") return { flight: "counter", end: "counter" };
    if (member) return { flight: "short", end: "shelf" };
    if (action === "browse" || action === "guest") return { flight: "window", end: "window" };
    return { flight: "counter", end: "counter" };
  }

  /** The two buttons over the scene while the guest stands at the shop window. Nothing happens by itself. */
  function windowChoices() {
    return [
      { id: "step-inside", label: "Step inside" },
      { id: "back", label: "← Back to the street" },
    ];
  }

  /**
   * What the desk offers: the team cards, Sign in, Become a member, and, for a guest only, the
   * sign "Just browsing" that walks to the shelf wall with tonight's popular films.
   */
  function counterChoices(member) {
    return member ? ["cards", "sign-in", "join"] : ["cards", "sign-in", "join", "browse"];
  }

  const BROWSE_SIGN = "Just browsing — show me tonight's popular films";

  /**
   * How much the desk layout (designed for a 1280 x 800 window: 744 px of height are free
   * under the header and above the footer) is scaled to fit a window; never cut.
   */
  function deskScale(width, height) {
    const k = Math.min(Number(width) / 1280, (Number(height) - 56) / 744);
    return Number.isFinite(k) ? Math.max(0.4, Math.min(1.3, k)) : 1;
  }

  /** From the counter: a new member goes to onboarding, everybody else to the shelf. */
  function afterCounter(input) {
    return { page: input && input.isNew ? "onboarding.html" : "shelf.html" };
  }

  // ---------- 2D pages <-> 3D places (the header switch, js/view.js) ----------

  const PLACE_OF_PAGE = {
    "index.html": "street",
    "members.html": "counter",
    "shelf.html": "shelf",
    "catalogue.html": "aisle",
    "films.html": "corner",
    "onboarding.html": "welcome",
  };
  /** The places that exist in 3D. */
  const READY_PLACES = ["street", "counter", "shelf", "aisle", "corner", "welcome"];
  /** A place that is not built: the nearest one that is (none today; kept for the next place). */
  const PLACE_FALLBACK = {};
  const PAGE_OF_PLACE = {
    street: "index.html",
    window: "index.html",
    counter: "members.html",
    shelf: "shelf.html",
    aisle: "catalogue.html",
    corner: "films.html",
    welcome: "onboarding.html",
  };

  /** "shelf.html" from "/web/shelf.html?x=1" or "shelf.html#a"; "" (the folder) is the entry. */
  function pageName(path) {
    const last = String(path || "").split(/[?#]/)[0].split("/").pop();
    return last || "index.html";
  }

  /** The 3D place of a 2D page (null for a page that has none, e.g. onboarding). */
  function placeOfPage(page) {
    return PLACE_OF_PAGE[pageName(page)] || null;
  }

  /** The place the switch walks you to from a 2D page: its own, or the nearest built one, or the street. */
  function placeIn3D(page) {
    const place = placeOfPage(page);
    if (place && READY_PLACES.includes(place)) return place;
    return (place && PLACE_FALLBACK[place]) || "street";
  }

  /** The 2D page of a 3D place (the window of the shop is part of the street). */
  function pageOfPlace(place) {
    return PAGE_OF_PLACE[place] || "index.html";
  }

  /** The address parts that go along: ?store= and ?api= (never ?street3d=, the saved choice decides). */
  function keptParams(search) {
    const params = new URLSearchParams(search || "");
    const keep = new URLSearchParams();
    ["store", "api"].forEach((key) => {
      if (params.has(key)) keep.set(key, params.get(key));
    });
    return keep;
  }

  /** Address of a 3D place: the entry page, with ?shop= for the places inside the shop. */
  function shopHref(place, search, extra) {
    const keep = new URLSearchParams();
    if (["shelf", "counter", "aisle", "corner", "welcome"].includes(place)) keep.set("shop", place);
    Object.keys(extra || {}).forEach((key) => keep.set(key, extra[key])); // e.g. { edit: "card" }
    keptParams(search).forEach((value, key) => keep.set(key, value));
    const text = keep.toString();
    return `index.html${text ? `?${text}` : ""}`;
  }

  /** From a 2D page to its 3D place (the header switch "3D"). */
  function threeDHref(page, search) {
    return shopHref(placeIn3D(page), search);
  }

  /** From a 3D place to its 2D page (the header switch "2D"). */
  function twoDHref(place, search) {
    const text = keptParams(search).toString();
    return `${pageOfPlace(place)}${text ? `?${text}` : ""}`;
  }

  // The neon sign breathes a little. Once in a while it blinks twice, quickly and
  // not deeply. At most 2 blinks in any second, so far below the limit of 3 flashes
  // a second (WCAG 2.3.1). With reduced motion there is no blink at all.
  const BLINK_EVERY = 11; // seconds
  const BLINKS = [
    [9.0, 9.12],
    [9.3, 9.42],
  ];
  const BLINK_DEPTH = 0.22;

  function neonLevel(seconds, reducedMotion) {
    const t = Number(seconds) || 0;
    const wave = 0.5 + 0.5 * Math.sin(t * 1.3);
    const level = 1 - (reducedMotion ? 0.03 : 0.06) * wave;
    if (reducedMotion) return level;
    const phase = ((t % BLINK_EVERY) + BLINK_EVERY) % BLINK_EVERY;
    const blinking = BLINKS.some(([from, to]) => phase >= from && phase < to);
    return level - (blinking ? BLINK_DEPTH : 0);
  }

  /** Rain: reduced motion gives fewer, slower, shorter drops (but still some rain). */
  function rainSettings(reducedMotion) {
    return reducedMotion
      ? { count: 160, speed: 4.5, length: 0.18, opacity: 0.4 }
      : { count: 520, speed: 11, length: 0.36, opacity: 0.5 };
  }

  // The cat blinks slowly every 4.3 s (0.16 s) and twitches the tip of its tail every 3.7 s (0.6 s).
  function catIdle(seconds) {
    const t = Number(seconds) || 0;
    const inBlink = t % 4.3;
    const blink = inBlink < 0.16 ? Math.sin((inBlink / 0.16) * Math.PI) : 0;
    const inTwitch = t % 3.7;
    const twitch = inTwitch < 0.6 ? Math.sin((inTwitch / 0.6) * Math.PI * 3) * 0.5 * (1 - inTwitch / 0.6) : 0;
    return { blink, twitch };
  }

  /** A camera walk takes 25% less time with reduced motion (the path is the same). */
  function flightSeconds(seconds, reducedMotion) {
    return reducedMotion ? seconds * 0.75 : seconds;
  }

  /** After the counter: a new member goes to the "new members" corner (then onboarding), the others to the shelf. */
  function afterSignIn(input) {
    return input && input.isNew ? "welcome" : "shelf";
  }

  // ---------- colours ----------

  function hexToRgb(hex) {
    let h = String(hex || "").trim().replace(/^#/, "");
    if (h.length === 3) h = h.replace(/(.)/g, "$1$1");
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return [128, 128, 128];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  function rgbToHex(rgb) {
    return `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
  }

  /** a mixed with b: t = 0 is a, t = 1 is b. */
  function mixHex(a, b, t) {
    const x = hexToRgb(a);
    const y = hexToRgb(b);
    return rgbToHex(x.map((v, i) => v + (y[i] - v) * t));
  }

  /** Every channel times f (below 1 darker, above 1 lighter). */
  function shade(hex, f) {
    return rgbToHex(hexToRgb(hex).map((v) => v * f));
  }

  /**
   * The colours of the shop inside for a room: tokens = { bg, surface, header, border, accent }
   * (custom properties of styles/tokens.css, read by js/street3d.js, never copied here),
   * mode = "dark" | "light". Returns hex colours for the wall, ceiling, floor, counter top,
   * shelf boards, dark wood (carcasses, beams) and the warm light, plus lightScale.
   */
  function roomLook(tokens, mode) {
    const t = tokens || {};
    const dark = mode !== "light";
    const wall = mixHex(t.bg, t.surface, 0.5);
    return {
      wall,
      ceiling: shade(wall, dark ? 0.8 : 0.93),
      floor: shade(mixHex(t.header, t.border, 0.6), dark ? 0.95 : 0.82),
      counter: mixHex(t.surface, t.accent, 0.3),
      shelf: mixHex(t.surface, t.accent, 0.2),
      wood: mixHex(t.header, t.accent, 0.12),
      light: mixHex("#ffffff", t.accent, 0.3),
      lightScale: dark ? 1 : 0.7,
    };
  }

  // ---------- free movement: the navigation bar and the walks between places ----------

  /**
   * The 3D navigation (it takes the place of the links of the header while the 3D shop runs), in order. A member has a shelf of their own and
   * Your films; a guest has the popular shelf and no corner.
   */
  function navItems(member, activePlace) {
    const items = [
      { id: "street", label: "← Street", short: "← Street" },
      { id: "counter", label: "Counter", short: "Counter" },
      { id: "shelf", label: member ? "Your shelf" : "Popular shelf", short: "Shelf" },
      { id: "aisle", label: "Catalogue", short: "Catalogue" },
    ];
    if (member) items.push({ id: "corner", label: "Your films", short: "Films" });
    // short: the label between about 900 and 1200 px wide, so that the header stays in ONE row (the full label is the aria-label)
    // active: the place you are in (or walking to), marked in the header like the current page in 2D
    return items.map((item) => ({ ...item, active: item.id === activePlace }));
  }

  /** The place of a state of the scene: the shop window and the walks belong to the street. */
  function placeOfState(state) {
    return ["counter", "shelf", "aisle", "corner", "welcome"].includes(state) ? state : "street";
  }

  const INSIDE = ["counter", "shelf", "aisle", "corner", "welcome"];

  /**
   * The stops of a walk from one place to another, in order, as names the scene turns into points:
   *   "door-in"     through the door, from the street
   *   "door-out"    back through the door into the street
   *   "hall"        the middle of the shop, where every walk inside meets
   *   "out:<place>" the way the camera leaves a place (the way in, reversed)
   *   "in:<place>"  the way into a place from the hall
   *   "aisle-to-corner", "corner-to-aisle"   down the aisle and round its end (no need to go back to the hall)
   * doors: "open" when the walk starts in the street, "close" when it ends there, else null.
   * Nothing to walk when from and to are the same place.
   */
  function routeSteps(from, to) {
    if (from === to) return { steps: [], doors: null };
    // The corner is at the far end of the aisle: from one to the other you walk down (or up) the aisle.
    if (from === "aisle" && to === "corner") return { steps: ["aisle-to-corner"], doors: null };
    if (from === "corner" && to === "aisle") return { steps: ["corner-to-aisle"], doors: null };
    const here = INSIDE.includes(from);
    const there = INSIDE.includes(to);
    if (!here && there) return { steps: ["door-in", "hall", `in:${to}`], doors: "open" };
    if (here && !there) return { steps: [`out:${from}`, "hall", "door-out"], doors: "close" };
    if (here && there) return { steps: [`out:${from}`, "hall", `in:${to}`], doors: null };
    return { steps: [], doors: null };
  }


  // ---------- the New members corner (onboarding in 3D) ----------

  // Back-left of the shop, left of the desk: the stamp board hangs on the back wall, the tasting shelf (the films to
  // rate) stands under it, a small table at its side. The camera stands in the middle of the hall side, 3.8 m away.
  const WELCOME = {
    x: -3.05, // the middle of the unit; the camera stands at the same x
    y: 1.72,
    z: -4.5,
    wallZ: -8.53, // the face of the back wall
    lookY: 1.95,
    rowY: [1.5, 0.92], // the boards the boxes stand on (upper, lower)
    cols: 6,
    pitch: 0.3,
    boardY: 2.4, // the middle of the stamp board
    boardW: 1.65,
    boardH: 1.0,
  };

  // The room the camera must leave free on the screen (px): under the header and the bar with its note at the top,
  // above the slim footer at the bottom, and a margin at each side. The lens is the street lens (FOV.street in js/street3d.js).
  const WELCOME_VIEW = { fov: 46, top: 200, bottom: 60, side: 24, nearest: 2.6, farthest: 5.2 };

  /** Where a world point lands on the screen for a camera at pos looking at look (vertical field of view in degrees). */
  function projectPoint(pos, look, fov, width, height, point) {
    const f = [look[0] - pos[0], look[1] - pos[1], look[2] - pos[2]];
    const fl = Math.hypot(f[0], f[1], f[2]);
    f[0] /= fl; f[1] /= fl; f[2] /= fl;
    let r = [f[1] * 0 - f[2] * 1, f[2] * 0 - f[0] * 0, f[0] * 1 - f[1] * 0]; // f x up(0,1,0)
    const rl = Math.hypot(r[0], r[1], r[2]);
    r = [r[0] / rl, r[1] / rl, r[2] / rl];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const c = [point[0] - pos[0], point[1] - pos[1], point[2] - pos[2]];
    const depth = c[0] * f[0] + c[1] * f[1] + c[2] * f[2];
    const k = height / 2 / Math.tan((fov * Math.PI) / 360);
    return { x: width / 2 + ((c[0] * r[0] + c[1] * r[1] + c[2] * r[2]) / depth) * k, y: height / 2 - ((c[0] * u[0] + c[1] * u[1] + c[2] * u[2]) / depth) * k, depth };
  }

  // The parts of the corner that must be seen whole: the top of the stamp board (with its frame), the bottom of the
  // lowest boxes and the left and right edges of the unit.
  function welcomeKeyPoints() {
    const half = Math.max(WELCOME.boardW / 2 + 0.07, 1.05 + 0.05);
    const wallZ = WELCOME.wallZ;
    return {
      boardTop: [WELCOME.x, WELCOME.boardY + WELCOME.boardH / 2 + 0.07, wallZ + 0.07],
      boxBottom: [WELCOME.x, WELCOME.rowY[1], wallZ + 0.32],
      left: [WELCOME.x - half, WELCOME.rowY[0], wallZ + 0.2],
      right: [WELCOME.x + half, WELCOME.rowY[0], wallZ + 0.2],
    };
  }

  const welcomeCache = {};

  /**
   * The camera of the New members corner for a window of this size, measured with the real projection (not by eye):
   * the closest the camera can stand (the biggest boxes) so that the top of the board is below `top` px, the lowest boxes
   * above `bottom` px from the bottom and the unit `side` px from the sides; the content is centred between the bars and
   * the footer. A short window makes the camera stand further back. Returns { pos, look, distance, view: { boardTop,
   * boxBottom, left, right, boxHeight } } with the pixel positions of the key points.
   */
  function welcomeView(width, height) {
    const w = Math.max(320, Math.round(Number(width) || 1280));
    const h = Math.max(300, Math.round(Number(height) || 800));
    const key = `${w}x${h}`;
    if (welcomeCache[key]) return welcomeCache[key];
    const V = WELCOME_VIEW;
    const pts = welcomeKeyPoints();
    const at = (d, lookY, name) => projectPoint([WELCOME.x, WELCOME.y, WELCOME.wallZ + d], [WELCOME.x, lookY, WELCOME.wallZ], V.fov, w, h, pts[name]);
    const bandMiddle = (V.top + (h - V.bottom)) / 2;
    let best = null;
    for (let d = V.nearest; d <= V.farthest + 1e-9 && !best; d += 0.02) {
      // look up or down until the middle of the content is the middle of the free band
      let lo = 0.2;
      let hi = 3.6;
      for (let i = 0; i < 40; i += 1) {
        const mid = (lo + hi) / 2;
        const middle = (at(d, mid, "boardTop").y + at(d, mid, "boxBottom").y) / 2;
        if (middle < bandMiddle) lo = mid;
        else hi = mid;
      }
      const lookY = (lo + hi) / 2;
      const view = { boardTop: at(d, lookY, "boardTop"), boxBottom: at(d, lookY, "boxBottom"), left: at(d, lookY, "left"), right: at(d, lookY, "right") };
      if (view.boardTop.y >= V.top && view.boxBottom.y <= h - V.bottom && view.left.x >= V.side && view.right.x <= w - V.side) best = { d, lookY, view };
    }
    if (!best) {
      const d = V.farthest;
      best = { d, lookY: WELCOME.lookY, view: { boardTop: at(d, WELCOME.lookY, "boardTop"), boxBottom: at(d, WELCOME.lookY, "boxBottom"), left: at(d, WELCOME.lookY, "left"), right: at(d, WELCOME.lookY, "right") } };
    }
    const boxTop = projectPoint([WELCOME.x, WELCOME.y, WELCOME.wallZ + best.d], [WELCOME.x, best.lookY, WELCOME.wallZ], V.fov, w, h, [WELCOME.x, WELCOME.rowY[1] + 0.34, WELCOME.wallZ + 0.32]);
    const result = {
      pos: [WELCOME.x, WELCOME.y, WELCOME.wallZ + best.d],
      look: [WELCOME.x, best.lookY, WELCOME.wallZ],
      distance: best.d,
      view: {
        boardTop: best.view.boardTop.y,
        boxBottom: best.view.boxBottom.y,
        left: best.view.left.x,
        right: best.view.right.x,
        boxHeight: best.view.boxBottom.y - boxTop.y,
      },
    };
    welcomeCache[key] = result;
    return result;
  }

  /** The pose of the camera in the New members corner (for a window of this size; 1280 x 800 without one). */
  function welcomePose(width, height) {
    const view = welcomeView(width, height);
    return { pos: view.pos, look: view.look };
  }

  /** Where box i of row `row` (0 upper, 1 lower) of the tasting shelf stands. They face +z, the viewer's right is +x. */
  function welcomeSlot(row, i) {
    const half = ((WELCOME.cols - 1) * WELCOME.pitch) / 2;
    return { x: WELCOME.x - half + i * WELCOME.pitch, y: WELCOME.rowY[row === 0 ? 0 : 1], z: WELCOME.wallZ + 0.32, ry: -Math.PI / 2 };
  }

  /** The films of the tasting shelf in 2 rows of 6. */
  function welcomeRows(films) {
    const list = Array.isArray(films) ? films : [];
    return [0, 1].map((r) => ({ id: `welcome-${r}`, title: "", movies: list.slice(r * WELCOME.cols, (r + 1) * WELCOME.cols) }));
  }

  // ---------- walking without walls ----------
  // The floor plan seen from above, in metres (x to the right, z towards the back wall). Every box is something the
  // camera must not go through; h is how tall it is (the camera flies over the desk at 2.4 m and more).
  const CLEARANCE = 0.15; // the camera never comes closer than this to a wall
  const WALL_BOXES = [
    { id: "front-left", x0: -5.6, x1: -0.75, z0: -0.3, z1: 0.3, h: 4 }, // the front wall and the window; the door is the gap
    { id: "front-right", x0: 0.75, x1: 5.6, z0: -0.3, z1: 0.3, h: 4 },
    { id: "back-wall", x0: -5.6, x1: 5.6, z0: -8.9, z1: -8.53, h: 4 },
    { id: "left-wall", x0: -5.6, x1: -5.33, z0: -8.9, z1: 0.3, h: 4 },
    { id: "right-wall", x0: 5.33, x1: 5.6, z0: -8.9, z1: 0.3, h: 4 },
    { id: "library", x0: -5.5, x1: -4.8, z0: -7.2, z1: -1.9, h: 3 }, // your shelf wall
    { id: "desk", x0: -2.05, x1: 2.05, z0: -8.3, z1: -5.7, h: 1.5 },
    { id: "aisle-west", x0: 1.53, x1: 2.09, z0: -5.7, z1: -1.7, h: 2.6 },
    { id: "aisle-east", x0: 4.83, x1: 5.4, z0: -5.7, z1: -1.7, h: 2.6 },
    { id: "films-wall", x0: 4.83, x1: 5.4, z0: -8.5, z1: -5.95, h: 2.6 },
    { id: "welcome-unit", x0: -4.1, x1: -2.0, z0: -8.5, z1: -7.95, h: 2.6 },
    { id: "welcome-table", x0: -4.95, x1: -4.2, z0: -8.0, z1: -7.2, h: 0.8 },
  ];

  // The open floor the camera walks on: where it stands, as [x, eye height, z]. Places that move a little while you
  // are there (shelf, aisle) have their middle position here.
  const NAV_NODES = {
    street: [0, 1.74, 8.6],
    window1: [-1.7, 1.72, 3.8], // the way in from the shop window
    door1: [0, 1.72, 4.6],
    door2: [0, 1.68, 1.2],
    door3: [0, 1.68, -0.8], // just inside the door
    hall: [0.1, 1.68, -3.2],
    deskTop: [0, 2.4, -5.0],
    counter: [0, 3.35, -7.0], // over the desk, looking down
    shelfIn: [-1.5, 1.68, -4.0],
    shelf: [-2.35, 1.74, -4.65],
    welcome: welcomePose().pos, // where it stands in a 1280 x 800 window; the real distance follows the window (welcomeView)
    aisle1: [0.9, 1.68, -1.5],
    aisle2: [2.7, 1.66, -1.3],
    aisle3: [3.46, 1.64, -2.1],
    aisle: [3.46, 1.76, -2.75],
    tail1: [3.46, 1.64, -4.9],
    tail2: [3.65, 1.66, -6.2],
    corner: [3.46, 1.76, -7.2],
  };

  const NAV_EDGES = [
    ["street", "door1"],
    ["door1", "door2"],
    ["window1", "door2"],
    ["door2", "door3"],
    ["door3", "hall"],
    ["door3", "aisle1"],
    ["hall", "aisle1"],
    ["hall", "deskTop"],
    ["deskTop", "counter"],
    ["deskTop", "shelfIn"],
    ["hall", "shelfIn"],
    ["shelfIn", "shelf"],
    ["shelfIn", "welcome"],
    ["aisle1", "aisle2"],
    ["aisle2", "aisle3"],
    ["aisle3", "aisle"],
    ["aisle", "tail1"],
    ["tail1", "tail2"],
    ["tail2", "corner"],
  ];

  /** True when the straight walk a -> b ([x, y, z] points) goes through a wall box (with the clearance). */
  function navBlocked(a, b, boxes) {
    const low = Math.min(a[1], b[1]);
    return (boxes || WALL_BOXES).some((box) => {
      if (low >= box.h + 0.3) return false; // high over it (the desk)
      const x0 = box.x0 - CLEARANCE;
      const x1 = box.x1 + CLEARANCE;
      const z0 = box.z0 - CLEARANCE;
      const z1 = box.z1 + CLEARANCE;
      let t0 = 0;
      let t1 = 1;
      const d = [b[0] - a[0], b[2] - a[2]];
      const lo = [x0, z0];
      const hi = [x1, z1];
      const p = [a[0], a[2]];
      for (let k = 0; k < 2; k += 1) {
        if (Math.abs(d[k]) < 1e-9) {
          if (p[k] <= lo[k] + 1e-9 || p[k] >= hi[k] - 1e-9) return false;
        } else {
          let ta = (lo[k] - p[k]) / d[k];
          let tb = (hi[k] - p[k]) / d[k];
          if (ta > tb) [ta, tb] = [tb, ta];
          t0 = Math.max(t0, ta);
          t1 = Math.min(t1, tb);
          if (t0 >= t1 - 1e-9) return false;
        }
      }
      return t1 - t0 > 1e-6; // really inside, not just touching the edge
    });
  }

  /**
   * The waypoints of the shortest walk from one place to another (names of NAV_NODES, the first is where you are).
   * fromWindow: you stand at the shop window, so the walk starts on the pavement way in. [] when from and to are the same.
   */
  function navPath(from, to, options) {
    const start = from === "street" && options && options.fromWindow ? "window1" : from;
    if (!NAV_NODES[start] || !NAV_NODES[to] || from === to) return [];
    const dist = {};
    const before = {};
    const open = new Set(Object.keys(NAV_NODES));
    Object.keys(NAV_NODES).forEach((id) => (dist[id] = Infinity));
    dist[start] = 0;
    const length = (a, b) => Math.hypot(NAV_NODES[a][0] - NAV_NODES[b][0], NAV_NODES[a][2] - NAV_NODES[b][2]);
    while (open.size) {
      let here = null;
      open.forEach((id) => {
        if (here === null || dist[id] < dist[here]) here = id;
      });
      if (here === null || dist[here] === Infinity) break;
      open.delete(here);
      if (here === to) break;
      NAV_EDGES.forEach(([a, b]) => {
        const other = a === here ? b : b === here ? a : null;
        if (other && open.has(other) && dist[here] + length(here, other) < dist[other]) {
          dist[other] = dist[here] + length(here, other);
          before[other] = here;
        }
      });
    }
    if (dist[to] === Infinity) return [];
    const path = [to];
    while (path[0] !== start) path.unshift(before[path[0]]);
    return path;
  }

  /** True when an [x, y, z] point is on the open floor: in the street, in the doorway or inside the shop and in no wall. */
  function navStands(point) {
    return !WALL_BOXES.some(
      (box) => point[1] < box.h + 0.3 && point[0] > box.x0 - CLEARANCE && point[0] < box.x1 + CLEARANCE && point[2] > box.z0 - CLEARANCE && point[2] < box.z1 + CLEARANCE
    );
  }

  // ---------- the text on a plaque never overflows ----------

  /**
   * Fits one line of text into a plaque. measure(size, text) gives the width of the text at that font size (the scene
   * uses canvas measureText). The font shrinks down to minSize; if the text is still too wide it ends with "…".
   * Returns { text, size }.
   */
  function fitPlaqueText(text, measure, maxWidth, size, minSize) {
    const line = String(text == null ? "" : text);
    let px = size;
    while (px > minSize && measure(px, line) > maxWidth) px -= 1;
    if (measure(px, line) <= maxWidth) return { text: line, size: px };
    let cut = line;
    while (cut.length > 1 && measure(px, `${cut}…`) > maxWidth) cut = cut.slice(0, -1).trimEnd();
    return { text: `${cut}…`, size: px };
  }

  /** Splits a list in pages of `size`: the items of page `page` (1 based, kept inside the range) and the number of pages. */
  function pageSlice(list, page, size) {
    const all = Array.isArray(list) ? list : [];
    const per = Math.max(1, Math.floor(Number(size) || 1));
    const pages = Math.max(1, Math.ceil(all.length / per));
    const current = Math.min(pages, Math.max(1, Math.floor(Number(page) || 1)));
    return { items: all.slice((current - 1) * per, current * per), page: current, pages };
  }

  // The aisle: two facing units along z, in the right half of the shop (x 1.6 .. 5.3), between the
  // door and the desk. The camera walks in the middle (x = AISLE.x) and looks at one unit at a time.
  const AISLE = {
    x: 3.46, // where the camera stands
    y: 1.76, // a little high: the two rows sit in the free part of the screen, under the bars
    westFront: 2.02, // the front edge of the boards of the west unit (it faces +x)
    eastFront: 4.9, // ... of the east unit (it faces -x)
    rowY: [1.7, 1.12], // the bottom of the boxes of the upper and the lower row
    cols: 5, // boxes in a row
    pitch: 0.3,
    stretchZ: [-2.75, -4.65], // the middle of the two stretches of the units
    zNear: -1.75, // the units run from here ...
    zFar: -5.65, // ... to here
    strollSpan: 0.4, // the camera can walk this far to each side of a stretch
  };

  /** The stretch (0 or 1) a page of the catalogue stands in: the camera walks further down the aisle, then back. */
  function aisleStretch(page, stretches) {
    const n = Math.max(1, Math.floor(Number(stretches) || AISLE.stretchZ.length));
    const p = Math.max(1, Math.floor(Number(page) || 1));
    return (p - 1) % n;
  }

  /**
   * A page of the catalogue over the shelves: 4 rows of up to 5 films. Reading order: the upper row
   * of the west unit, its lower row, the upper row of the east unit, its lower row.
   */
  function aisleRows(movies) {
    const list = Array.isArray(movies) ? movies : [];
    return [0, 1, 2, 3].map((r) => ({ id: `aisle-${r}`, title: "", movies: list.slice(r * AISLE.cols, (r + 1) * AISLE.cols) }));
  }

  /** Where box i of row `row` (0-3, see aisleRows) stands in a stretch: { x, y, z, ry }. ry 0 faces +x, PI faces -x. */
  function aisleSlot(row, i, stretch) {
    const west = row < 2;
    const zc = AISLE.stretchZ[Math.max(0, Math.min(AISLE.stretchZ.length - 1, Math.floor(stretch) || 0))];
    const half = ((AISLE.cols - 1) * AISLE.pitch) / 2;
    return west
      ? { x: AISLE.westFront - 0.1, y: AISLE.rowY[row % 2], z: zc + half - i * AISLE.pitch, ry: 0 } // facing +x, the viewer's right is -z
      : { x: AISLE.eastFront + 0.1, y: AISLE.rowY[row % 2], z: zc - half + i * AISLE.pitch, ry: Math.PI }; // facing -x, the viewer's right is +z
  }

  /** The point the camera looks at when it stands at pos and has turned by yaw (0 faces -x, PI/2 faces -z, PI faces +x). */
  function yawLook(pos, yaw, dist) {
    const d = Number.isFinite(dist) ? dist : 3;
    return [pos[0] - Math.cos(yaw) * d, pos[1], pos[2] - Math.sin(yaw) * d];
  }

  /** Camera of the aisle at z, turned to the west unit (turn 0) or the east unit (turn 1). */
  function aislePose(z, turn) {
    const t = Math.max(0, Math.min(1, Number(turn) || 0));
    const pos = [AISLE.x, AISLE.y, z];
    return { pos, look: yawLook(pos, Math.PI * t, 3) };
  }

  /** The camera of the aisle can walk a little along the stretch: this is how far (z range). */
  function aisleStrollRange(stretch) {
    const zc = AISLE.stretchZ[Math.max(0, Math.min(AISLE.stretchZ.length - 1, Math.floor(stretch) || 0))];
    return { min: zc - AISLE.strollSpan, max: zc + AISLE.strollSpan };
  }

  // The member's corner: at the back of the right wall. The camera stands at CORNER.x, z and turns
  // between the back wall (the framed card and the chalkboard) and the right wall (your films).
  const CORNER = {
    x: 3.46, // between the card (x 2.85) and the chalkboard (x 4.2) on the back wall, the same x as in the aisle
    y: 1.76,
    z: -7.2, // the middle of the films wall
    zCard: -6.4, // further from the back wall, to see the card and the chalkboard whole (looking at them)
    filmsFront: 4.9, // the front of the boards on the right wall (they face -x)
    rowY: [1.7, 1.12],
    cols: 7,
    pitch: 0.3,
    zFirst: -8.1, // the first box (the back wall end)
    pageSize: 14, // 2 rows of 7
    backZ: -8.53, // the face of the back wall
  };

  /** Where box i of row `row` (0-1) of the films wall stands: { x, y, z, ry }. They face -x, the viewer's right is +z. */
  function cornerSlot(row, i) {
    return { x: CORNER.filmsFront + 0.1, y: CORNER.rowY[row === 0 ? 0 : 1], z: CORNER.zFirst + i * CORNER.pitch, ry: Math.PI };
  }

  /** A page of your films over the 2 rows of the wall. */
  function cornerRows(films) {
    const list = Array.isArray(films) ? films : [];
    return [0, 1].map((r) => ({ id: `corner-${r}`, title: "", movies: list.slice(r * CORNER.cols, (r + 1) * CORNER.cols) }));
  }

  /**
   * Camera of the corner: it stands where the aisle camera stands (same x, same height, same lens, so the boxes are as big
   * as in the aisle). Turn 0 looks at the back wall (card and chalkboard) from a little further away, turn 1 at the films
   * (right wall) from the middle of the wall; in between it walks and turns together.
   */
  function cornerPose(turn) {
    const t = Math.max(0, Math.min(1, Number(turn) || 0));
    const pos = [CORNER.x, CORNER.y, CORNER.zCard + (CORNER.z - CORNER.zCard) * t];
    return { pos, look: yawLook(pos, Math.PI / 2 + (Math.PI / 2) * t, 3) };
  }

  /**
   * The stickers drawn on a box. logic: js/logic.js (hasTopSticker, stickerText, seenSticker).
   *   options.ratings   Map movie_id -> rating (js/logic.js ratingsById): the catalogue shows "Seen ★4"
   *   options.mine      true: Your films shows the rating of the film itself ("4★")
   * Returns { top: "4.4" | "", tag: "Seen ★4" | "4★" | "" }.
   */
  function stickersFor(movie, options) {
    const o = options || {};
    const logic = o.logic;
    if (!movie || !logic) return { top: "", tag: "" };
    const top = logic.hasTopSticker(movie) ? logic.stickerText(movie) : "";
    let tag = "";
    if (o.mine && Number.isFinite(movie.my_rating)) tag = `${movie.my_rating}★`;
    else if (o.ratings) tag = logic.seenSticker(o.ratings, movie.movie_id);
    return { top, tag };
  }

  // ---------- one signature detail for each themed room (Phase 2b) ----------

  /**
   * What each themed room adds to the 3D shop (js/street3d-props.js builds it). Plain rooms (and
   * unknown ids) add nothing: they only change colours, as before. grayscale: the whole inside
   * is black and white (Noir), done with a CSS filter on the canvas.
   *   teddy, lace           Coquette: a small teddy bear on each shelf end, lace on the counter edge
   *   cobweb, spider        Haunted: cobwebs in the shelf corners, a spider hanging from one
   *   steel, screws         Punk: brushed-steel shelves with round slotted screws
   *   logs, wood-plaque     Cottage: log shelves, a wood plaque for the shelf titles
   *   bricks, pipe, mushroom, coin
   *                         Retro Platformer: brick shelf ends, a green warp pipe, a red mushroom, a floating coin
   *   pac, dots, pellet     Retro Maze: a yellow round character eating a row of blue dots, a power pellet at the end
   */
  const ROOM_PROPS = {
    noir: { props: [], grayscale: true },
    coquette: { props: ["teddy", "lace"], grayscale: false },
    haunted: { props: ["cobweb", "spider"], grayscale: false },
    punk: { props: ["steel", "screws"], grayscale: false },
    cottage: { props: ["logs", "wood-plaque"], grayscale: false },
    "retro-platformer": { props: ["bricks", "pipe", "mushroom", "coin"], grayscale: false },
    "retro-maze": { props: ["pac", "dots", "pellet"], grayscale: false },
  };

  function roomProps(roomId) {
    const found = ROOM_PROPS[String(roomId || "").trim().toLowerCase()];
    return found ? { props: found.props.slice(), grayscale: found.grayscale } : { props: [], grayscale: false };
  }

  /**
   * The colours of the details. tokens = { accent, ... } of the room (read from tokens.css by
   * js/street3d.js); mode "dark" | "light". Colours that belong to the thing itself (brick, bark,
   * gold, steel) are fixed; the ones that belong to the room (bow, lace, dots) follow its accent.
   */
  function propColors(tokens, mode) {
    const accent = (tokens && tokens.accent) || "#c8a76e";
    const dark = mode !== "light";
    return {
      bow: mixHex(accent, "#ffffff", 0.18),
      teddy: mixHex("#e4c9a4", accent, 0.06),
      teddyLight: "#f6e8d4",
      lace: mixHex("#ffffff", accent, 0.08),
      web: dark ? "#e8e2f4" : "#4a4458",
      spider: "#0b0b10",
      steel: dark ? "#a9b1ba" : "#cbd2d8",
      screw: "#5d646c",
      bark: "#6b4528",
      logEnd: "#c9a574",
      plaque: "#a0703f",
      plaqueInk: "#2b1608",
      brick: "#b5532d",
      mortar: "#e6c9a3",
      coin: "#ffcf3a",
      pipe: "#2fa84f",
      pipeDark: "#1d7a37",
      mushroomCap: "#d62b2b",
      mushroomSpot: "#ffffff",
      mushroomStem: "#f3e3c4",
      pac: "#ffd400",
      dot: "#4f86ff", // small blue dots
      pellet: "#fff1c9",
    };
  }

  // ---------- the shelf wall ----------

  const ROW_Y = [2.2725, 1.4525]; // top of the upper and the lower board (js/street3d.js)
  const SLOT_Z0 = -3.0; // first box (the door end of the wall)
  const SLOT_PITCH = 0.3;
  const HALF_VIEW = 1.7; // how much of the wall the camera sees to each side (10 boxes and the first prop fit in one view)
  const VIEW_MARGIN = 0.3;
  const ROW_MAX = 12;

  /**
   * The rows of the wall from the shelves of js/shelf-logic.js (shelvesFor): the upper row
   * first. One shelf (guests, members with a thin card) is split in two rows; two shelves
   * (Staff picks, Also worth a look) are one row each. Rows have at most 12 films.
   */
  function shelfRows(shelves) {
    const list = (Array.isArray(shelves) ? shelves : []).filter((s) => s && Array.isArray(s.movies) && s.movies.length);
    if (!list.length) return [];
    if (list.length === 1) {
      const { id, title, movies } = list[0];
      if (movies.length <= 10) return [{ id, title, movies: movies.slice() }];
      const half = Math.ceil(movies.length / 2);
      return [
        { id, title, movies: movies.slice(0, half) },
        { id: `${id}-more`, title: `More: ${title}`, movies: movies.slice(half, half + ROW_MAX) },
      ];
    }
    return list.slice(0, 2).map((s) => ({ id: s.id, title: s.title, movies: s.movies.slice(0, ROW_MAX) }));
  }

  function flattenRows(rows) {
    return (rows || []).reduce((all, row) => all.concat(row.movies), []);
  }

  function slotZ(i) {
    return SLOT_Z0 - i * SLOT_PITCH;
  }

  /** The camera's z along the wall: from the door end to the far end, none if everything fits. */
  function strollRange(maxCount) {
    const n = Math.max(1, Math.floor(Number(maxCount) || 1));
    const max = SLOT_Z0 + VIEW_MARGIN - HALF_VIEW;
    const min = slotZ(n - 1) - VIEW_MARGIN + HALF_VIEW;
    return { min: Math.min(min, max), max };
  }

  /**
   * Where the camera stands when the shelf is first stocked: in the middle of the first (up to) 10
   * boxes of the upper row, so that the 10 staff picks are all in view; kept inside the range.
   */
  function startStroll(maxCount, range) {
    const n = Math.max(1, Math.min(10, Math.floor(Number(maxCount) || 1)));
    const middle = (slotZ(0) + slotZ(n - 1)) / 2;
    return Math.max(range.min, Math.min(range.max, middle));
  }

  function clampStroll(z, range) {
    return Math.max(range.min, Math.min(range.max, Number.isFinite(z) ? z : range.max));
  }

  const ATLAS_SIZE = 2048;
  const CELL_W = 256;
  const CELL_H = 384;
  const CELL_COLS = 8;
  const CELLS_PER_GENERATION = 20;

  /**
   * Where the poster of box i (0-19) is in the atlas texture. The atlas holds two generations
   * of 20 posters, so a restock can draw the new shelf while the old one is still leaving.
   * Returns pixel rect { x, y, w, h } (top left origin) of the cell.
   */
  function atlasCell(i, generation) {
    const index = (generation % 2) * CELLS_PER_GENERATION + (i % CELLS_PER_GENERATION);
    return { x: (index % CELL_COLS) * CELL_W, y: Math.floor(index / CELL_COLS) * CELL_H, w: CELL_W, h: CELL_H };
  }

  /** The solid dark cell the sides of the boxes use (below the posters). */
  function solidCell() {
    return { x: 0, y: ATLAS_SIZE - 128, w: CELL_W, h: 128 };
  }

  // ---------- where you stood ----------

  function encodeSpot(spot) {
    const s = spot || {};
    return JSON.stringify({
      z: Number.isFinite(s.z) ? Math.round(s.z * 100) / 100 : null,
      mood: String(s.mood || ""),
      genre: String(s.genre || ""),
    });
  }

  /** The saved spot, or null for anything that is not one. */
  function decodeSpot(text) {
    try {
      const data = JSON.parse(text);
      if (!data || typeof data !== "object") return null;
      return {
        z: Number.isFinite(data.z) ? data.z : null,
        mood: typeof data.mood === "string" ? data.mood : "",
        genre: typeof data.genre === "string" ? data.genre : "",
      };
    } catch (e) {
      return null;
    }
  }

  /** Address of the 3D shelf: index.html with ?shop=shelf, keeping ?store= and ?api=. */
  function shopRedirectHref(search) {
    return shopHref("shelf", search);
  }

  const WINDOW_ROWS = [1.38, 2.08]; // heights of the two display shelves (the demo's)
  const WINDOW_COLUMNS = [-1.2, -0.4, 0.4, 1.2]; // x offsets from the middle of the window
  const MAX_WINDOW_POSTERS = WINDOW_ROWS.length * WINDOW_COLUMNS.length;

  /**
   * Places for the posters in the left shop window, in reading order (top shelf
   * first, left to right). n films give min(n, 8) slots: { x, shelfY, index }.
   */
  function windowPosterSlots(n) {
    const count = Math.max(0, Math.min(Math.floor(Number(n) || 0), MAX_WINDOW_POSTERS));
    const slots = [];
    for (let i = 0; i < count; i++) {
      const row = WINDOW_ROWS.length - 1 - Math.floor(i / WINDOW_COLUMNS.length);
      slots.push({ index: i, x: WINDOW_COLUMNS[i % WINDOW_COLUMNS.length], shelfY: WINDOW_ROWS[row] });
    }
    return slots;
  }

  /**
   * The films that fill the shop window, from the cards of the popular list (js/logic.js toCards):
   * the ones that have a poster come first (in their order), the others fill what is left, up to
   * max. A window of plain covers is only what is left when almost no film has a poster.
   */
  function windowPicks(cards, max) {
    const list = Array.isArray(cards) ? cards.filter(Boolean) : [];
    const limit = Math.max(0, Math.floor(Number(max) || 0));
    const withPoster = list.filter((card) => card.posterUrl);
    const without = list.filter((card) => !card.posterUrl);
    return withPoster.concat(without).slice(0, limit);
  }

  const api = {
    MIN_WIDTH,
    windowPicks,
    MAX_PIXEL_RATIO,
    MAX_WINDOW_POSTERS,
    canUse3D,
    shouldStart3D,
    pixelRatioFor,
    entryPlan,
    afterCounter,
    windowChoices,
    counterChoices,
    BROWSE_SIGN,
    deskScale,
    twoDHref,
    threeDHref,
    shopHref,
    pageName,
    placeOfPage,
    placeIn3D,
    pageOfPlace,
    READY_PLACES,
    neonLevel,
    catIdle,
    rainSettings,
    windowPosterSlots,
    flightSeconds,
    afterSignIn,
    hexToRgb,
    mixHex,
    shade,
    roomLook,
    roomProps,
    propColors,
    navItems,
    placeOfState,
    routeSteps,
    pageSlice,
    AISLE,
    aisleStretch,
    aisleRows,
    aisleSlot,
    aislePose,
    aisleStrollRange,
    CORNER,
    WELCOME,
    welcomePose,
    welcomeView,
    projectPoint,
    WELCOME_VIEW,
    welcomeSlot,
    welcomeRows,
    CLEARANCE,
    WALL_BOXES,
    NAV_NODES,
    NAV_EDGES,
    navBlocked,
    navPath,
    navStands,
    fitPlaqueText,
    cornerSlot,
    cornerRows,
    cornerPose,
    yawLook,
    stickersFor,
    ROW_Y,
    SLOT_Z0,
    SLOT_PITCH,
    HALF_VIEW,
    ATLAS_SIZE,
    CELL_W,
    CELL_H,
    shelfRows,
    flattenRows,
    slotZ,
    strollRange,
    clampStroll,
    startStroll,
    atlasCell,
    solidCell,
    encodeSpot,
    decodeSpot,
    shopRedirectHref,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DiscoStreetLogic = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
