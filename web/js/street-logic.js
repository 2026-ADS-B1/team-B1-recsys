/*
 * Pure helpers of the 3D street (js/street3d.js, 01_DESIGN.md §7). No DOM, no WebGL,
 * no fetch, so Node can test them.
 *
 *   canUse3D({ width, reducedMotion, webgl, flag })
 *                         true when the 3D entry may run (see below)
 *   entryPlan({ member, action })
 *                         what a button of the entry does: which flight, where it ends
 *   afterCounter({ isNew })
 *                         where a member goes from the counter: onboarding or the shelf
 *   windowChoices()       the two buttons at the shop window (Step inside, Back to the street)
 *   counterChoices(member) what the desk offers (guests also get "Just browsing")
 *   deskScale(w, h)       scale of the desk layout (designed for 1280 x 800)
 *   twoDHref(state, search)
 *                         address of the "2D view" button
 *   neonLevel(seconds, reducedMotion)
 *                         brightness (0..1) of the neon sign; never more than 3 flashes a second
 *   rainSettings(reducedMotion)
 *                         how many drops, how fast, how long
 *   catIdle(seconds)      the cat's small life: { blink: 0..1, twitch: radians }
 *   windowPosterSlots(n)  where the posters stand in the left shop window
 *   pixelRatioFor(dpr)    the pixel ratio the renderer uses (capped at 1.5)
 *
 * Walking through the shop (Phase 2):
 *   flightSeconds(s, reduced)     length of a camera walk (reduced motion: 25% shorter, never cut)
 *   afterSignIn({ isNew })        "corner" (new members, then onboarding) or "shelf"
 *   roomLook(tokens, mode)        colours of the shop inside from the tokens of a room (tokens.css)
 *   mixHex, shade                 colour helpers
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
   * True when the 3D street may run: the flag is on, the window is wide enough
   * and WebGL works. reducedMotion is accepted but does not matter here (see above).
   */
  function canUse3D(input) {
    const data = input || {};
    return data.flag === true && data.webgl === true && Number(data.width) >= MIN_WIDTH;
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

  /**
   * Address of the "2D view" button. At the counter it is the 2D counter, at the shelf the 2D
   * shelf, anywhere else the entry with the 2D sign. All of them carry ?street3d=off (kept for the
   * tab, so the other pages stay 2D too). ?store= and ?api= are kept.
   */
  function twoDHref(state, search) {
    const params = new URLSearchParams(search || "");
    const keep = new URLSearchParams();
    ["store", "api"].forEach((key) => {
      if (params.has(key)) keep.set(key, params.get(key));
    });
    keep.set("street3d", "off"); // the choice is kept for the tab (js/config.js)
    if (state === "counter") return `members.html?${keep.toString()}`;
    if (state === "shelf") return `shelf.html?${keep.toString()}`;
    return `index.html?${keep.toString()}`;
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
    return input && input.isNew ? "corner" : "shelf";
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

  // ---------- the shelf wall ----------

  const ROW_Y = [2.2725, 1.4525]; // top of the upper and the lower board (js/street3d.js)
  const SLOT_Z0 = -3.0; // first box (the door end of the wall)
  const SLOT_PITCH = 0.3;
  const HALF_VIEW = 1.3; // how much of the wall the camera sees to each side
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
    const params = new URLSearchParams(search || "");
    const keep = new URLSearchParams({ shop: "shelf" });
    ["store", "api"].forEach((key) => {
      if (params.has(key)) keep.set(key, params.get(key));
    });
    return `index.html?${keep.toString()}`;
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

  const api = {
    MIN_WIDTH,
    MAX_PIXEL_RATIO,
    MAX_WINDOW_POSTERS,
    canUse3D,
    pixelRatioFor,
    entryPlan,
    afterCounter,
    windowChoices,
    counterChoices,
    BROWSE_SIGN,
    deskScale,
    twoDHref,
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
