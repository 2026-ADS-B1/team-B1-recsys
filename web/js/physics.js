/*
 * Small physics for the DVD case of Videoclub Disco Loco (US6.15 #199): the case that
 * turns in place with inertia and springs back to its rest angle, and the disc that
 * spins in place, can be flicked and slows back to its idle speed.
 *
 * ROTATION ONLY: nothing here moves the case or the disc away from its centre. The
 * transforms built here contain only rotate / rotateX / rotateY (the zoom of the case
 * from the shelf is a separate FLIP in js/dvd.js).
 *
 * Pure functions, no DOM: units are degrees and seconds. Everything takes the frame
 * time `dt` in seconds, so 60 fps and 120 fps move the same way.
 *
 *   applyFriction(velocity, dt, friction)   velocity after friction (exponential)
 *   approach(value, target, dt, rate)       value moving smoothly towards target
 *   springStep(position, velocity, target, dt, stiffness, damping) -> {position, velocity}
 *   shortestTurn(from, to)                  signed degrees, the short way round
 *   springAngle(angle, velocity, restAngle, dt, stiffness, damping) -> {angle, velocity}
 *   angleStep(axis, restAngle, dt, options) one frame of "coast, then spring to rest"
 *   isClick(distancePx, threshold)          a drag shorter than ~4 px is a click
 *   clampTilt(deg, max)                     tilt kept inside ±max
 *   angleBetween(center, p1, p2)            signed angle p1 -> p2 around center (deg)
 *   settled(position, velocity, eps)        nothing left to move
 *   frameDt(nowMs, lastMs)                  frame time in seconds, capped
 *   velocityFromSamples(samples, nowMs, windowMs) -> {x, y} per second
 *   nearestMultiple(value, step)            e.g. the nearest front of the case
 *   restAfterCoast(angle)                   where a dragged case settles: front (0°) or
 *                                           back (180°), whichever is nearer
 *   boxTransform({rotX, rotY}) / discTransform(angle)   the CSS transforms (rotation only)
 *
 * Click or drag, and the case:
 *   startGesture(x, y, t) / moveGesture(g, x, y, t) / endGesture(g, t) -> {click, velocity}
 *   dragPose(base, dx, dy)   {rotY, rotX} while dragged: Y free, X inside ±25°
 *   releaseSpin(velocity)    the case's turn speed (deg/s) from the pointer speed (px/s)
 *   keyNudge(key)            arrow keys: ← → turn 30°, ↑ ↓ tilt 10°
 *
 * Works in the browser as window.DiscoPhysics and in Node with require().
 */
(function (root) {
  "use strict";

  const CLICK_PX = 4;
  const MAX_DT = 0.05; // a long pause (tab back, slow frame) never makes a jump
  const FIRST_DT = 1 / 60;
  const SPRING_STEP = 1 / 240; // the spring is integrated in small steps: stable at any frame rate

  function finite(value, fallback) {
    return Number.isFinite(value) ? value : fallback;
  }

  /** Velocity after `dt` seconds of friction (exponential decay: frame-rate independent). */
  function applyFriction(velocity, dt, friction) {
    const v = finite(velocity, 0);
    const t = Math.max(0, finite(dt, 0));
    const f = Math.max(0, finite(friction, 0));
    return v * Math.exp(-f * t);
  }

  /** Moves value towards target, smoothly (same decay as the friction). */
  function approach(value, target, dt, rate) {
    return target + applyFriction(finite(value, target) - target, dt, rate);
  }

  /**
   * One step of a damped spring pulling position to target. The step is split in
   * small pieces, so a big dt stays stable. Critical damping: 2 * sqrt(stiffness).
   */
  function springStep(position, velocity, target, dt, stiffness, damping) {
    let p = finite(position, target);
    let v = finite(velocity, 0);
    const k = Math.max(0, finite(stiffness, 0));
    const c = Math.max(0, finite(damping, 0));
    let left = Math.max(0, finite(dt, 0));
    while (left > 1e-9) {
      const h = Math.min(SPRING_STEP, left);
      const a = -k * (p - target) - c * v;
      v += a * h; // semi-implicit Euler: velocity first, then position
      p += v * h;
      left -= h;
    }
    return { position: p, velocity: v };
  }

  /** Signed degrees from `from` to `to`, the short way round, in (-180, 180]. */
  function shortestTurn(from, to) {
    let d = (finite(to, 0) - finite(from, 0)) % 360;
    if (d > 180) d -= 360;
    if (d <= -180) d += 360;
    return d;
  }

  /**
   * One step of a spring that turns `angle` to `restAngle`, the short way round
   * (350° goes to 360°, not back to 0°). Returns { angle, velocity } in deg, deg/s.
   */
  function springAngle(angle, velocity, restAngle, dt, stiffness, damping) {
    const a = finite(angle, 0);
    const target = a + shortestTurn(a, restAngle);
    const s = springStep(a, velocity, target, dt, stiffness, damping);
    return { angle: s.position, velocity: s.velocity };
  }

  /**
   * One frame of a turning axis after release: it coasts with friction while it is
   * fast, then a spring brings it to restAngle (keeping its speed, so no jump).
   *   axis     { angle, velocity, springing }
   *   options  { friction, coastMin (deg/s), stiffness, damping, max (tilt limit, optional) }
   * Returns a new axis.
   */
  function angleStep(axis, restAngle, dt, options) {
    const o = options || {};
    let angle = finite(axis.angle, 0);
    let velocity = finite(axis.velocity, 0);
    let springing = Boolean(axis.springing);
    if (!springing && Math.abs(velocity) > finite(o.coastMin, 40)) {
      angle += velocity * dt;
      velocity = applyFriction(velocity, dt, o.friction);
      if (Number.isFinite(o.max) && Math.abs(angle) > o.max) {
        angle = clampTilt(angle, o.max);
        velocity = 0;
      }
    } else {
      springing = true;
      const s = springAngle(angle, velocity, restAngle, dt, o.stiffness, o.damping);
      angle = s.angle;
      velocity = s.velocity;
    }
    return { angle, velocity, springing };
  }

  /** A pointer that moved less than `threshold` px between down and up made a click. */
  function isClick(distancePx, threshold) {
    const limit = Number.isFinite(threshold) ? threshold : CLICK_PX;
    return Number.isFinite(distancePx) && Math.abs(distancePx) < limit;
  }

  /** The tilt (X axis) of the case, kept inside ±max degrees. */
  function clampTilt(deg, max) {
    const limit = Math.abs(Number.isFinite(max) ? max : 25);
    return Math.max(-limit, Math.min(limit, finite(deg, 0)));
  }

  /**
   * Signed angle in degrees from p1 to p2 around center, in (-180, 180].
   * Screen coordinates (y goes down): positive is clockwise, like CSS rotate().
   */
  function angleBetween(center, p1, p2) {
    const ax = p1.x - center.x;
    const ay = p1.y - center.y;
    const bx = p2.x - center.x;
    const by = p2.y - center.y;
    if ((ax === 0 && ay === 0) || (bx === 0 && by === 0)) return 0;
    const deg = (Math.atan2(ax * by - ay * bx, ax * bx + ay * by) * 180) / Math.PI;
    return deg === -180 ? 180 : deg;
  }

  /** True when the distance to the rest position and the velocity are both under eps. */
  function settled(position, velocity, eps) {
    const e = Number.isFinite(eps) ? Math.abs(eps) : 0.01;
    return Math.abs(finite(position, 0)) < e && Math.abs(finite(velocity, 0)) < e;
  }

  /** Seconds between two animation frames (ms), capped; the first frame counts as 1/60 s. */
  function frameDt(nowMs, lastMs) {
    if (!Number.isFinite(lastMs) || lastMs <= 0 || !Number.isFinite(nowMs)) return FIRST_DT;
    return Math.min(MAX_DT, Math.max(0, (nowMs - lastMs) / 1000));
  }

  /**
   * Release velocity from the last pointer samples [{t (ms), x, y}]: the change per
   * second over the last `windowMs`. A pointer held still before release gives 0.
   */
  function velocityFromSamples(samples, nowMs, windowMs) {
    const none = { x: 0, y: 0 };
    if (!Array.isArray(samples) || samples.length < 2) return none;
    const span = Number.isFinite(windowMs) ? windowMs : 100;
    const last = samples[samples.length - 1];
    if (Number.isFinite(nowMs) && nowMs - last.t > span) return none;
    let first = last;
    for (let i = samples.length - 2; i >= 0; i -= 1) {
      if (last.t - samples[i].t > span) break;
      first = samples[i];
    }
    const seconds = (last.t - first.t) / 1000;
    if (!(seconds > 0)) return none;
    return { x: ((last.x || 0) - (first.x || 0)) / seconds, y: ((last.y || 0) - (first.y || 0)) / seconds };
  }

  /** The multiple of step nearest to value (e.g. the nearest front of the case: step 360). */
  function nearestMultiple(value, step) {
    if (!Number.isFinite(step) || step === 0) return finite(value, 0);
    const n = Math.round(finite(value, 0) / step) * step;
    return n === 0 ? 0 : n; // no -0
  }

  /** Where a dragged case settles once it has slowed down: the nearer of front or back. */
  function restAfterCoast(angle) {
    return nearestMultiple(angle, 180);
  }

  function deg(value) {
    const text = finite(value, 0).toFixed(2);
    return text === "-0.00" ? "0.00" : text;
  }

  /** The CSS transform of the case: only its two rotations (it never leaves its centre). */
  function boxTransform(pose) {
    return `rotateX(${deg(pose && pose.rotX)}deg) rotateY(${deg(pose && pose.rotY)}deg)`;
  }

  /** The CSS transform of the disc: only its spin (its axis never moves). */
  function discTransform(angle) {
    return `rotate(${deg(angle)}deg)`;
  }

  // ---------- the drag of the case (pure helpers used by js/dvd.js) ----------

  const MAX_SAMPLES = 12;
  const BOX = {
    turnPerPx: 0.5, // degrees of Y turn per px dragged across
    tiltPerPx: 0.3, // degrees of X tilt per px dragged up / down
    maxTilt: 25,
    keyTurn: 30,
    keyTilt: 10,
  };

  /** A new pointer gesture (pointerdown at x, y, time t in ms). */
  function startGesture(x, y, t) {
    return { startX: x, startY: y, x, y, distance: 0, samples: [{ t, x, y }] };
  }

  /** The pointer moved: keeps the farthest distance from the start and the last samples. */
  function moveGesture(gesture, x, y, t) {
    gesture.x = x;
    gesture.y = y;
    gesture.distance = Math.max(gesture.distance, Math.hypot(x - gesture.startX, y - gesture.startY));
    gesture.samples.push({ t, x, y });
    if (gesture.samples.length > MAX_SAMPLES) gesture.samples.shift();
    return gesture;
  }

  /** The pointer is up: a click (no inertia) or a drag with its release speed in px/s. */
  function endGesture(gesture, t, windowMs) {
    if (isClick(gesture.distance)) return { click: true, velocity: { x: 0, y: 0 } };
    return { click: false, velocity: velocityFromSamples(gesture.samples, t, windowMs) };
  }

  /**
   * The angles of the case while dragged: base = {rotY, rotX} at pointerdown, dx / dy
   * the pointer move in px. Turns freely in Y, tilts inside ±25° in X. Nothing else:
   * the case stays at its centre.
   */
  function dragPose(base, dx, dy) {
    return {
      rotY: base.rotY + dx * BOX.turnPerPx,
      rotX: clampTilt(base.rotX - dy * BOX.tiltPerPx, BOX.maxTilt),
    };
  }

  /** Release speed of the case in deg/s from the pointer speed in px/s. */
  function releaseSpin(velocity) {
    return { rotY: velocity.x * BOX.turnPerPx, rotX: -velocity.y * BOX.tiltPerPx };
  }

  /** Arrow keys on the closed case: ← → turn 30°, ↑ ↓ tilt 10°. Other keys: null. */
  function keyNudge(key) {
    switch (key) {
      case "ArrowLeft":
        return { rotY: -BOX.keyTurn, rotX: 0 };
      case "ArrowRight":
        return { rotY: BOX.keyTurn, rotX: 0 };
      case "ArrowUp":
        return { rotY: 0, rotX: BOX.keyTilt };
      case "ArrowDown":
        return { rotY: 0, rotX: -BOX.keyTilt };
      default:
        return null;
    }
  }

  const api = {
    CLICK_PX,
    MAX_DT,
    BOX,
    startGesture,
    moveGesture,
    endGesture,
    dragPose,
    releaseSpin,
    keyNudge,
    applyFriction,
    approach,
    springStep,
    shortestTurn,
    springAngle,
    angleStep,
    isClick,
    clampTilt,
    angleBetween,
    settled,
    frameDt,
    velocityFromSamples,
    nearestMultiple,
    restAfterCoast,
    boxTransform,
    discTransform,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DiscoPhysics = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
