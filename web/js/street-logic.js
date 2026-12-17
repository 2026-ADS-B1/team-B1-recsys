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
   *   end    "shelf" (go to the shelf) or "counter" (stay in the shop at the desk)
   * A member who is already signed in goes straight to the shelf, unless they ask to
   * switch member (that goes to the counter).
   */
  function entryPlan(input) {
    const data = input || {};
    const action = String(data.action || "");
    const member = Boolean(data.member);
    if (action === "switch" || action === "sign-in") return { flight: "counter", end: "counter" };
    if (member) return { flight: "short", end: "shelf" };
    if (action === "browse" || action === "guest") return { flight: "window", end: "shelf" };
    return { flight: "counter", end: "counter" };
  }

  /** From the counter: a new member goes to onboarding, everybody else to the shelf. */
  function afterCounter(input) {
    return { page: input && input.isNew ? "onboarding.html" : "shelf.html" };
  }

  /**
   * Address of the "2D view" button. At the counter it is the 2D counter; anywhere
   * else it is the entry with the 2D sign (?street3d=off). ?store= and ?api= are kept.
   */
  function twoDHref(state, search) {
    const params = new URLSearchParams(search || "");
    if (state === "counter") {
      const keep = new URLSearchParams();
      ["store", "api"].forEach((key) => {
        if (params.has(key)) keep.set(key, params.get(key));
      });
      const text = keep.toString();
      return text ? `members.html?${text}` : "members.html";
    }
    params.set("street3d", "off");
    return `index.html?${params.toString()}`;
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
    twoDHref,
    neonLevel,
    catIdle,
    rainSettings,
    windowPosterSlots,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DiscoStreetLogic = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
