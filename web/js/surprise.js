/*
 * Surprise me (01_DESIGN.md §6): a roulette highlight runs over the visible DVD
 * boxes for about 2 seconds, then a random one opens. With reduced motion it opens
 * straight away. Used by the shelf now, later by the catalogue and Your films.
 *
 *   DiscoSurprise.run(boxes, onPick)  boxes: the box elements of the view;
 *                                     onPick(index) is called with the chosen one.
 *
 * Pure part (tested with Node):
 *   pickSurprise(n, random)                 a random index in 0..n-1 (-1 when n is 0)
 *   rouletteSteps(n, target, count, random) the boxes the light visits, ending on target
 */
(function (root) {
  "use strict";

  const ROULETTE_MS = 2000;
  const STEPS = 16;
  const LIT = "dvd--lit";

  /** A random index in 0..n-1, or -1 when there is nothing to pick. random() gives [0, 1). */
  function pickSurprise(n, random) {
    const count = Number.isInteger(n) && n > 0 ? n : 0;
    if (!count) return -1;
    const draw = typeof random === "function" ? random : Math.random;
    const value = Number(draw());
    const safe = Number.isFinite(value) && value >= 0 && value < 1 ? value : 0;
    return Math.floor(safe * count);
  }

  /**
   * The indexes the roulette light visits: `count` steps, never the same box twice
   * in a row (when there are 2 or more), always ending on target.
   */
  function rouletteSteps(n, target, count, random) {
    if (!(n > 0) || target < 0 || target >= n) return [];
    const total = Math.max(1, count || STEPS);
    if (n === 1) return new Array(total).fill(0);
    const steps = [];
    let last = -1;
    for (let i = 0; i < total - 1; i += 1) {
      let next = pickSurprise(n, random);
      if (next === last) next = (next + 1) % n;
      steps.push(next);
      last = next;
    }
    if (last === target && steps.length) steps[steps.length - 1] = (target + 1) % n;
    steps.push(target);
    return steps;
  }

  // ---------- DOM (browser only) ----------

  let running = false;

  function reducedMotion() {
    return Boolean(root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  // Boxes that can be seen now (at least partly in the window); all of them if none is.
  function visibleOnly(boxes) {
    const height = root.innerHeight || document.documentElement.clientHeight;
    const seen = boxes.filter((box) => {
      const rect = box.getBoundingClientRect();
      return rect.width > 0 && rect.bottom > 0 && rect.top < height;
    });
    return seen.length ? seen : boxes;
  }

  /** Runs the roulette over boxes and calls onPick(index in boxes) at the end. */
  function run(boxes, onPick) {
    const all = Array.from(boxes || []);
    if (!all.length || running || typeof onPick !== "function") return;
    const pool = visibleOnly(all);
    const chosen = pickSurprise(pool.length);
    const finish = () => onPick(all.indexOf(pool[chosen]));

    if (reducedMotion() || (typeof document !== "undefined" && document.hidden)) {
      finish();
      return;
    }

    running = true;
    const steps = rouletteSteps(pool.length, chosen, STEPS);
    const wait = ROULETTE_MS / steps.length;
    let i = 0;
    const tick = () => {
      pool.forEach((box) => box.classList.remove(LIT));
      if (i >= steps.length || document.hidden) {
        running = false;
        finish();
        return;
      }
      pool[steps[i]].classList.add(LIT);
      i += 1;
      setTimeout(tick, i === steps.length ? wait * 2 : wait);
    };
    tick();
  }

  const helpers = { ROULETTE_MS, STEPS, pickSurprise, rouletteSteps };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = helpers;
  } else {
    root.DiscoSurprise = { ...helpers, run };
  }
})(typeof window !== "undefined" ? window : globalThis);
