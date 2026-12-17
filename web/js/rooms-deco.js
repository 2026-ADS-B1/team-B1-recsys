/*
 * Drawn decorations of the themed rooms (01_DESIGN.md §3.2). Today: the cobweb of the
 * Haunted room.
 *
 *   cobwebPath(size, seed)   the web in a size × size square, with its corner at the
 *                            top-right (size, 0). Always the same for the same seed.
 *                            Returns { size, corner, radials, rows, junctions, d }:
 *                              radials    7 threads from the corner, spread over the quarter
 *                                         turn that points down and left, with a little
 *                                         jitter in the angle: [{ x1, y1, x2, y2 }]
 *                              rows       5 rows of curves, one curve between each two
 *                                         neighbouring threads (6 per row). A curve is a
 *                                         quadratic one whose control point is pulled back
 *                                         towards the corner, so it sags. The radius jitter
 *                                         grows outwards: [[{ x1, y1, cx, cy, x2, y2 }]]
 *                              junctions  where a row meets a thread: [{ x, y, thread, row }]
 *                              d          the whole web as one SVG path string
 *   cobwebSvg(size, seed, colour)   the web as an SVG string (stroke 0.7, opacity 0.7)
 *   spiderAnchor(web, maxY, options)  the junction the spider hangs from: the lowest one that
 *                                   is not lower than maxY (so it fits in the header). By
 *                                   default on a middle thread (1 to 5); options.threads is a
 *                                   list of thread numbers to choose from instead, and
 *                                   options.minFromRight keeps the junction at least that far
 *                                   from the right edge of the web (the page edge)
 *
 * In the browser it also sets the CSS variables the Haunted room uses, once, when the
 * page loads (styles/rooms/haunted.css draws them as background images):
 *   --web-header-dark / --web-header-light   the web for the header
 *   --web-card-dark / --web-card-light       a smaller web for the member card
 *   --spider-top / --spider-right            where the spider's thread starts in the header
 * Works in the browser as window.DiscoDeco and in Node with require() for the tests.
 */
(function (root) {
  "use strict";

  const THREADS = 7;
  const ROWS = 5;
  const WEB_STROKE = 0.7;
  const WEB_OPACITY = 0.7;

  // Small seeded random numbers (mulberry32): the same seed gives the same web.
  function random(seed) {
    let a = (Number(seed) || 0) >>> 0;
    return function next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const round = (n) => Math.round(n * 100) / 100;

  function cobwebPath(size, seed) {
    const rand = random(seed);
    const R = Math.max(1, Number(size) || 100);
    const corner = [R, 0];
    const at = (angle, radius) => [corner[0] + Math.cos(angle) * radius, corner[1] + Math.sin(angle) * radius];

    // 7 threads over a quarter turn: from straight down (90°) to straight left (180°).
    const angles = [];
    for (let i = 0; i < THREADS; i += 1) {
      const base = Math.PI / 2 + (Math.PI / 2) * (i / (THREADS - 1));
      const jitter = i === 0 || i === THREADS - 1 ? 0 : (rand() - 0.5) * 0.14; // ±4°
      angles.push(base + jitter);
    }

    const radials = angles.map((angle) => {
      const [x2, y2] = at(angle, R * (0.97 + rand() * 0.03));
      return { x1: round(corner[0]), y1: round(corner[1]), x2: round(x2), y2: round(y2) };
    });

    const rows = [];
    const junctions = [];
    for (let k = 1; k <= ROWS; k += 1) {
      const baseRadius = (R * k) / ROWS;
      // One radius per thread; the jitter grows with the row (outer rows are less regular).
      const radii = angles.map(() => baseRadius * (1 + (rand() - 0.5) * 0.035 * k));
      const row = [];
      for (let i = 0; i < THREADS; i += 1) {
        const [x, y] = at(angles[i], radii[i]);
        junctions.push({ x: round(x), y: round(y), thread: i, row: k });
      }
      for (let i = 0; i < THREADS - 1; i += 1) {
        const [x1, y1] = at(angles[i], radii[i]);
        const [x2, y2] = at(angles[i + 1], radii[i + 1]);
        // The control point sags towards the corner.
        const sag = 0.1 + rand() * 0.07 + k * 0.006;
        const [cx, cy] = at((angles[i] + angles[i + 1]) / 2, ((radii[i] + radii[i + 1]) / 2) * (1 - sag));
        row.push({ x1: round(x1), y1: round(y1), cx: round(cx), cy: round(cy), x2: round(x2), y2: round(y2) });
      }
      rows.push(row);
    }

    const d = [
      ...radials.map((r) => `M${r.x1} ${r.y1}L${r.x2} ${r.y2}`),
      ...rows.flat().map((c) => `M${c.x1} ${c.y1}Q${c.cx} ${c.cy} ${c.x2} ${c.y2}`),
    ].join("");

    return { size: R, corner, radials, rows, junctions, d };
  }

  function cobwebSvg(size, seed, colour) {
    const web = cobwebPath(size, seed);
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${web.size} ${web.size}" width="${web.size}" height="${web.size}">` +
      `<path d="${web.d}" fill="none" stroke="${colour}" stroke-width="${WEB_STROKE}" stroke-linecap="round" opacity="${WEB_OPACITY}"/></svg>`
    );
  }

  function spiderAnchor(web, maxY, options) {
    const threads = options && Array.isArray(options.threads) ? options.threads : null;
    const minFromRight = options && Number(options.minFromRight) > 0 ? Number(options.minFromRight) : 0;
    const fitting = web.junctions.filter(
      (j) =>
        j.y <= maxY &&
        web.size - j.x >= minFromRight &&
        (threads ? threads.includes(j.thread) : j.thread > 0 && j.thread < THREADS - 1)
    );
    if (!fitting.length) return web.junctions[0];
    return fitting.reduce((best, j) => (j.y > best.y ? j : best));
  }

  const api = { THREADS, ROWS, cobwebPath, cobwebSvg, spiderAnchor };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
    return;
  }

  // ---------- browser ----------

  const SEED = 31;
  const HEADER_SIZE = 100;
  const CARD_SIZE = 96;
  const COLOURS = { dark: "#d9c9e6", light: "#5a4a6a" };
  const SPIDER_MAX_Y = 24; // the header is about 62px high; the spider is 34px tall, so it ends above the drips
  const SPIDER_THREADS = [3, 4]; // the outer side of the web
  const SPIDER_MIN_FROM_RIGHT = 26; // the 20px spider box then stays at least 16px from the window edge

  function uri(svg) {
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }

  function install() {
    const style = root.document.documentElement.style;
    Object.keys(COLOURS).forEach((mode) => {
      style.setProperty(`--web-header-${mode}`, uri(cobwebSvg(HEADER_SIZE, SEED, COLOURS[mode])));
      style.setProperty(`--web-card-${mode}`, uri(cobwebSvg(CARD_SIZE, SEED + 1, COLOURS[mode])));
    });
    const anchor = spiderAnchor(cobwebPath(HEADER_SIZE, SEED), SPIDER_MAX_Y, { threads: SPIDER_THREADS, minFromRight: SPIDER_MIN_FROM_RIGHT });
    // The spider box is 20px wide with its thread in the middle; at least 16px from the page edge.
    style.setProperty("--spider-top", `${Math.round(anchor.y)}px`);
    style.setProperty("--spider-right", `${Math.max(16, Math.round(HEADER_SIZE - anchor.x - 10))}px`);
  }

  root.DiscoDeco = api;
  install();
})(typeof window !== "undefined" ? window : globalThis);
