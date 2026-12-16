/*
 * Pure logic of the DVD case of Videoclub Disco Loco (01_DESIGN.md §9, US6.15 #199):
 * its size, the disc label, the rating stats with the histogram and the "your rating"
 * stars. No DOM, no fetch: js/dvd.js and js/stars.js draw what this gives.
 *
 *   CASE_RATIO                  width : height of a real DVD case (135 × 190)
 *   caseSize(viewW, viewH)      { width, height, openWidth } of the case on screen:
 *                               the ratio never changes, open = two same-size halves
 *   DEPTH_RATIO                 thickness / width, the same on the shelf and in the hand
 *   SHELF_PERSPECTIVE           the perspective of a box on the shelf (px)
 *   poseFromMatrix(css)         { rotY, lift } of a shelf box from its computed transform
 *   poseFrames(pose, scale)     turning from that pose to facing front (the flight)
 *   caseTiming(calm)            { flight, swing, rise, easing }: the same with reduced
 *                               motion, only shorter (70 %), never 0
 *   flightFrames(from, home)    the zoom from the shelf slot to the centre (FLIP)
 *   swingFrames(depth)          the cover turning on the spine, closed -> open
 *   spreadFrames(width, depth)  the open case sliding to stay centred, closed -> open
 *   reversed(frames)            the same frames backwards (closing = opening reversed)
 *   mirrorEasing(easing)        the easing of the reverse path
 *   discLabelFor(movie)         { kind: "poster", url } or the printed fallback
 *                               { kind: "printed", title, year, colours: [a, b] }
 *   countText(n)                "1 rating", "4,213 ratings", "68K ratings", "1.2M ratings"
 *   starText(value)             "4.5 stars", "1 star", "Not rated"
 *   ratingStats(movie)          { mean, count, countText, bars | null, summary }
 *   RATING_VALUES               0.5, 1, … 5
 *   stepRating(value, key)      arrow keys / Home / End on the stars; null for Delete /
 *                               Backspace (clear); undefined when the key does nothing
 *   valueText(value)            "4.5★" next to the stars, or "Not rated"
 *   seenText(value)             the "I've seen it" button: "Seen ★4" when rated
 *   SEEN_HINT                   the line it shows for a film with no rating
 *   ratingFromPointer(i, f)     star i (0-4), f = where in the star (0-1) -> 0.5 … 5
 *   starFill(value, i)          "full" | "half" | "empty" for star i
 *   ratedToast(value)           "Rated ★4 — it leaves your shelf"
 *
 * Works in the browser as window.DiscoCaseLogic (after js/logic.js) and in Node.
 */
(function (root) {
  "use strict";

  const L = typeof module !== "undefined" && module.exports ? require("./logic.js") : root.RecsysLogic;

  const CASE_RATIO = 135 / 190;
  const DEPTH_RATIO = 0.1; // the CSS of the shelf box uses the same 10cqw
  const CASE_DEPTH = 40; // when no size is given
  const SHELF_PERSPECTIVE = 900; // .dvd { perspective } in components.css
  const SHELF_REST = { rotY: -14, lift: 0 }; // .dvd__case { transform } in components.css
  const CASE_MAX_HEIGHT = 1140;
  const CASE_MIN_HEIGHT = 240;
  const ROOM_AROUND_Y = 96; // 48 px above (the × button) and below (Turn over)
  const ROOM_AROUND_X = 80; // 40 px on each side of the open case

  const RATING_MIN = 0.5;
  const RATING_MAX = 5;
  const RATING_STEP = 0.5;
  const RATING_VALUES = Array.from({ length: 10 }, (_, i) => (i + 1) / 2);
  const SEEN_HINT = "How was it? Rate it so we stop suggesting it.";

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  /**
   * The size of the case for a viewport of viewW × viewH px. Closed it is width ×
   * height; open, the cover lies on the left with the same size: openWidth = 2 × width.
   * 135 : 190 = 27 : 38, so the height is a multiple of 38 px and the width of 27 px:
   * whole pixels (crisp text) and always exactly the ratio of a real DVD case.
   * The open case always fits on the screen (between 266 and 1140 px high).
   */
  function caseSize(viewW, viewH) {
    const w = Number.isFinite(viewW) ? viewW : 1280;
    const h = Number.isFinite(viewH) ? viewH : 800;
    const fitsHigh = h - ROOM_AROUND_Y;
    const fitsWide = (w - ROOM_AROUND_X) / (2 * CASE_RATIO);
    const raw = Math.min(CASE_MAX_HEIGHT, fitsHigh, fitsWide);
    const k = clamp(Math.floor(raw / 38), Math.ceil(CASE_MIN_HEIGHT / 38), Math.floor(CASE_MAX_HEIGHT / 38));
    return { width: 27 * k, height: 38 * k, openWidth: 54 * k, depth: Math.round(27 * k * DEPTH_RATIO * 10) / 10 };
  }

  /**
   * How a shelf box stands right now (at rest, lifted by the hover, or on its way),
   * read from its computed CSS transform: the turn in degrees and the lift in px.
   * An unreadable value gives the resting pose.
   */
  function poseFromMatrix(css) {
    const match = /^matrix(3d)?\(([^)]+)\)$/.exec(String(css || "").trim());
    if (!match) return { ...SHELF_REST };
    const m = match[2].split(",").map(Number);
    if (m.some((v) => !Number.isFinite(v))) return { ...SHELF_REST };
    if (!match[1]) return { rotY: 0, lift: m[5] || 0 }; // a flat matrix: no turn
    const rotY = Math.round(((Math.atan2(-m[2], m[0]) * 180) / Math.PI) * 100) / 100;
    return { rotY: rotY || 0, lift: Math.round(m[13] * 100) / 100 || 0 };
  }

  /**
   * The turn of the case during the flight: from the pose of the shelf box (its lift
   * scaled to the size of the big case) to facing front. reversed() lands it again.
   */
  function poseFrames(pose, scale) {
    const p = pose || SHELF_REST;
    const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
    return [
      { transform: `translateY(${px(p.lift * k)}) rotateX(0deg) rotateY(${p.rotY}deg)` },
      { transform: "translateY(0px) rotateX(0deg) rotateY(0deg)" },
    ];
  }

  /** The label of the disc: the film poster, or the printed label when there is none. */
  function discLabelFor(movie) {
    const m = movie || {};
    const url = L.posterUrlOf(m.poster_url);
    if (url) return { kind: "poster", url };
    const genres = Array.isArray(m.genres) ? m.genres : [];
    return {
      kind: "printed",
      title: m.title || "Unknown title",
      year: Number.isInteger(m.year) ? String(m.year) : "",
      colours: [L.coverFor(m).colour, L.coverFor({ genres: genres.slice(1) }).colour],
    };
  }

  /** How many ratings, in words for the stats block. */
  function countText(n) {
    if (!Number.isFinite(n) || n <= 0) return "No ratings yet";
    const count = Math.round(n);
    if (count === 1) return "1 rating";
    if (count < 10000) return `${count.toLocaleString("en-US")} ratings`;
    if (count < 1000000) return `${Math.round(count / 1000)}K ratings`;
    return `${(count / 1000000).toFixed(1).replace(/\.0$/, "")}M ratings`;
  }

  /** "4.5 stars", "1 star", or "Not rated". */
  function starText(value) {
    if (!Number.isFinite(value)) return "Not rated";
    return `${String(value)} ${value === 1 ? "star" : "stars"}`;
  }

  /**
   * What the stats block shows for a film:
   *   mean       "4.2" (one decimal) or null
   *   count      the number of ratings (0 when unknown)
   *   countText  countText(count)
   *   bars       null without a histogram, else 10 bars from 0.5 to 5:
   *              { value, count, share (0-100, whole), height (0-1, tallest = 1) }
   *   summary    a sentence for screen readers, e.g. "Most ratings: 4 stars (28%)."
   */
  function ratingStats(movie) {
    const m = movie || {};
    const mean = Number.isFinite(m.mean_rating) && m.mean_rating > 0 ? m.mean_rating.toFixed(1) : null;
    const count = Number.isFinite(m.n_ratings) && m.n_ratings > 0 ? Math.round(m.n_ratings) : 0;

    let bars = null;
    let summary = "";
    const h = m.rating_histogram;
    if (h && typeof h === "object") {
      const counts = RATING_VALUES.map((v) => {
        const raw = h[v.toFixed(1)] != null ? h[v.toFixed(1)] : h[String(v)];
        return Number.isFinite(raw) && raw > 0 ? raw : 0;
      });
      const total = counts.reduce((a, b) => a + b, 0);
      if (total > 0) {
        const max = Math.max(...counts);
        bars = RATING_VALUES.map((value, i) => ({
          value,
          count: counts[i],
          share: Math.round((counts[i] / total) * 100),
          height: counts[i] / max,
        }));
        const top = bars.reduce((best, bar) => (bar.count > best.count ? bar : best), bars[0]);
        summary = `Most ratings: ${starText(top.value)} (${top.share}%).`;
      }
    }
    return { mean, count, countText: countText(count), bars, summary };
  }

  /** The rating after a key on the stars: null clears it, undefined = the key does nothing. */
  function stepRating(value, key) {
    const now = Number.isFinite(value) ? value : 0;
    switch (key) {
      case "ArrowRight":
      case "ArrowUp":
        return clamp(now + RATING_STEP, RATING_MIN, RATING_MAX);
      case "ArrowLeft":
      case "ArrowDown":
        return clamp(now - RATING_STEP, RATING_MIN, RATING_MAX);
      case "Home":
        return RATING_MIN;
      case "End":
        return RATING_MAX;
      case "Delete":
      case "Backspace":
        return null;
      default:
        return undefined;
    }
  }

  /** The rating under the pointer: left half of star i gives i + 0.5, right half i + 1. */
  function ratingFromPointer(index, fraction) {
    const i = clamp(Math.floor(Number.isFinite(index) ? index : 0), 0, 4);
    const f = Number.isFinite(fraction) ? fraction : 1;
    return f < 0.5 ? i + 0.5 : i + 1;
  }

  /** How star i (0-4) is drawn for a rating. */
  function starFill(value, index) {
    if (!Number.isFinite(value)) return "empty";
    if (value >= index + 1) return "full";
    if (value >= index + 0.5) return "half";
    return "empty";
  }

  /** The short value next to the stars. */
  function valueText(value) {
    return Number.isFinite(value) ? `${String(value)}★` : "Not rated";
  }

  /** A rating is how the API knows a film was seen. */
  function seenText(value) {
    return Number.isFinite(value) ? `Seen ★${String(value)}` : "I've seen it";
  }

  /** The toast after rating. */
  function ratedToast(value) {
    return `Rated ★${String(value)} — it leaves your shelf`;
  }

  // ---------- the motion of the case (Web Animations keyframes, js/dvd.js) ----------

  const OPEN_EASING = "cubic-bezier(0.4, 0.1, 0.25, 1)";
  const FLIGHT_EASING = "cubic-bezier(0.2, 0.7, 0.3, 1)";
  const CALM_RATIO = 0.7;

  /**
   * Durations (ms) and easings. Reduced motion plays the same motion, a bit shorter:
   * never 0, never a fade instead.
   */
  function caseTiming(calm) {
    const k = calm ? CALM_RATIO : 1;
    return {
      flight: Math.round(500 * k),
      swing: Math.round(700 * k),
      rise: Math.round(380 * k),
      riseScale: calm ? 1.03 : 1.06,
      flightEasing: FLIGHT_EASING,
      swingEasing: OPEN_EASING,
    };
  }

  function px(value) {
    const n = Math.round(value * 100) / 100;
    return `${Object.is(n, -0) ? 0 : n}px`;
  }

  /**
   * The zoom (FLIP): the case starts exactly over the shelf slot `from` and ends at its
   * place `home` (both {left, top, width, height}). The case keeps its shape: only a
   * move and a scale of the whole object.
   */
  function flightFrames(from, home) {
    const sx = from.width / home.width;
    const sy = from.height / home.height;
    return [
      { transformOrigin: "0 0", transform: `translate(${px(from.left - home.left)}, ${px(from.top - home.top)}) scale(${sx}, ${sy})` },
      { transformOrigin: "0 0", transform: "translate(0px, 0px) scale(1, 1)" },
    ];
  }

  /** The cover on its spine hinge: closed (0°) -> open (-180°), in front of the tray. */
  function swingFrames(depth) {
    const z = px((Number.isFinite(depth) ? depth : CASE_DEPTH) / 2 + 1);
    return [{ transform: `translateZ(${z}) rotateY(0deg)` }, { transform: `translateZ(${z}) rotateY(-180deg)` }];
  }

  /**
   * While the cover opens, the case slides half a case to the right so the open spread
   * stays centred. The translateZ keeps the front at z = 0 (the text at its real size).
   */
  function spreadFrames(width, depth) {
    const z = px(-((Number.isFinite(depth) ? depth : CASE_DEPTH) / 2 + 1));
    return [
      { transform: `translateX(0px) translateZ(${z})` },
      { transform: `translateX(${px(width / 2)}) translateZ(${z})` },
    ];
  }

  /** The same keyframes backwards: closing is the opening played in reverse. */
  function reversed(frames) {
    return frames
      .slice()
      .reverse()
      .map((frame) => {
        const copy = { ...frame };
        if (typeof copy.offset === "number") copy.offset = 1 - copy.offset;
        return copy;
      });
  }

  /** The easing that makes the reverse path the exact mirror of the forward one. */
  function mirrorEasing(easing) {
    const named = {
      linear: "linear",
      ease: "cubic-bezier(0.75, 0, 0.75, 0.9)",
      "ease-in": "ease-out",
      "ease-out": "ease-in",
      "ease-in-out": "ease-in-out",
    };
    if (named[easing]) return named[easing];
    const m = /^cubic-bezier\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^)]+)\)$/.exec(String(easing || ""));
    if (!m) return "linear";
    const [x1, y1, x2, y2] = m.slice(1).map(Number);
    const r = (v) => Math.round(v * 1000) / 1000;
    return `cubic-bezier(${r(1 - x2)}, ${r(1 - y2)}, ${r(1 - x1)}, ${r(1 - y1)})`;
  }

  const api = {
    CASE_RATIO,
    DEPTH_RATIO,
    SHELF_PERSPECTIVE,
    SHELF_REST,
    poseFromMatrix,
    poseFrames,
    caseTiming,
    flightFrames,
    swingFrames,
    spreadFrames,
    reversed,
    mirrorEasing,
    RATING_VALUES,
    caseSize,
    discLabelFor,
    countText,
    starText,
    ratingStats,
    stepRating,
    ratingFromPointer,
    starFill,
    ratedToast,
    valueText,
    seenText,
    SEEN_HINT,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DiscoCaseLogic = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
