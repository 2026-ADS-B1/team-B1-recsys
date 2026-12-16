// Tests of js/physics.js, the held box and the spinning disc. Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../js/physics.js");

const close = (actual, expected, eps, message) =>
  assert.ok(Math.abs(actual - expected) < eps, `${message || ""} expected ~${expected}, got ${actual}`);

/** Runs a spring for `seconds` at a given frame rate. */
function runSpring(fps, seconds, k, c, start) {
  let state = { position: start, velocity: 0 };
  const dt = 1 / fps;
  for (let i = 0; i < Math.round(seconds * fps); i += 1) {
    state = P.springStep(state.position, state.velocity, 0, dt, k, c);
  }
  return state;
}

// ---------- applyFriction and approach ----------

test("friction slows a turning box down and never turns it the other way", () => {
  const v = P.applyFriction(300, 0.1, 3);
  assert.ok(v > 0 && v < 300);
  assert.ok(P.applyFriction(-300, 0.1, 3) < 0);
  assert.equal(P.applyFriction(300, 0, 3), 300);
});

test("friction gives the same speed at 60 and at 120 frames per second", () => {
  let a = 500;
  let b = 500;
  for (let i = 0; i < 60; i += 1) a = P.applyFriction(a, 1 / 60, 2.5);
  for (let i = 0; i < 120; i += 1) b = P.applyFriction(b, 1 / 120, 2.5);
  close(a, b, 1e-9);
});

test("friction ignores bad numbers", () => {
  assert.equal(P.applyFriction(NaN, 0.1, 3), 0);
  assert.equal(P.applyFriction(100, -1, 3), 100);
});

test("a flicked disc slows back to its idle speed", () => {
  let speed = 900;
  for (let i = 0; i < 600; i += 1) speed = P.approach(speed, 45, 1 / 60, 1.2);
  close(speed, 45, 0.01);
  assert.ok(P.approach(900, 45, 1 / 60, 1.2) < 900);
  assert.ok(P.approach(0, 45, 1 / 60, 1.2) > 0, "a stopped disc speeds up to the idle speed");
});

// ---------- springStep ----------

test("the spring brings the box back to the centre", () => {
  const end = runSpring(60, 2, 90, 2 * Math.sqrt(90), 60);
  assert.ok(P.settled(end.position, end.velocity, 0.01), JSON.stringify(end));
});

test("the spring moves the same way at 30, 60 and 144 frames per second", () => {
  const k = 90;
  const c = 14;
  const a = runSpring(30, 0.5, k, c, 50);
  const b = runSpring(60, 0.5, k, c, 50);
  const d = runSpring(144, 0.5, k, c, 50);
  close(a.position, b.position, 0.05);
  close(b.position, d.position, 0.05);
});

test("a critically damped spring does not overshoot the centre", () => {
  let state = { position: 40, velocity: 0 };
  for (let i = 0; i < 200; i += 1) {
    state = P.springStep(state.position, state.velocity, 0, 1 / 60, 200, 2 * Math.sqrt(200));
    assert.ok(state.position > -1e-6, `overshoot at frame ${i}: ${state.position}`);
  }
});

test("one long frame does not make the spring explode", () => {
  const state = P.springStep(30, 0, 0, 0.5, 300, 2 * Math.sqrt(300));
  assert.ok(Math.abs(state.position) < 30 && Number.isFinite(state.velocity));
});

test("a spring already at its target stays there", () => {
  assert.deepEqual(P.springStep(10, 0, 10, 1 / 60, 90, 19), { position: 10, velocity: 0 });
});

// ---------- isClick ----------

test("a drag shorter than 4 px is a click, a longer one is a drag", () => {
  assert.equal(P.isClick(0), true);
  assert.equal(P.isClick(3.9), true);
  assert.equal(P.isClick(4), false);
  assert.equal(P.isClick(25), false);
  assert.equal(P.isClick(8, 10), true, "the threshold can be changed");
  assert.equal(P.isClick(NaN), false);
});

// ---------- clampTilt ----------

test("the tilt of the box stays between -25 and 25 degrees", () => {
  assert.equal(P.clampTilt(40, 25), 25);
  assert.equal(P.clampTilt(-90, 25), -25);
  assert.equal(P.clampTilt(12, 25), 12);
  assert.equal(P.clampTilt(40), 25, "25 is the default");
  assert.equal(P.clampTilt(NaN, 25), 0);
});

// ---------- angleBetween ----------

test("turning around the disc centre gives a signed angle, clockwise positive", () => {
  const c = { x: 100, y: 100 };
  close(P.angleBetween(c, { x: 200, y: 100 }, { x: 100, y: 200 }), 90, 1e-9, "right to down");
  close(P.angleBetween(c, { x: 100, y: 200 }, { x: 200, y: 100 }), -90, 1e-9, "down to right");
  close(P.angleBetween(c, { x: 150, y: 100 }, { x: 150, y: 101 }), 1.1457, 1e-3, "a small step");
});

test("the disc angle never jumps across the left side", () => {
  const c = { x: 0, y: 0 };
  close(P.angleBetween(c, { x: -10, y: -1 }, { x: -10, y: 1 }), -11.42, 0.01);
  assert.equal(P.angleBetween(c, { x: 10, y: 0 }, { x: -10, y: 0 }), 180);
});

test("a pointer on the disc centre gives no angle", () => {
  assert.equal(P.angleBetween({ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 9, y: 9 }), 0);
});

// ---------- settled ----------

test("the loop stops only when the position and the speed are both tiny", () => {
  assert.equal(P.settled(0.001, 0.001, 0.01), true);
  assert.equal(P.settled(0.001, 2, 0.01), false);
  assert.equal(P.settled(3, 0, 0.01), false);
  assert.equal(P.settled(-0.004, -0.004, 0.01), true);
});

// ---------- frameDt ----------

test("the frame time is in seconds and a long pause is capped", () => {
  close(P.frameDt(1016.7, 1000), 0.0167, 1e-4);
  assert.equal(P.frameDt(5000, 1000), P.MAX_DT, "coming back to the tab");
  close(P.frameDt(1000, 0), 1 / 60, 1e-9, "the first frame");
  assert.equal(P.frameDt(900, 1000), 0, "never negative");
});

// ---------- velocityFromSamples ----------

test("the release speed comes from the last pointer moves", () => {
  const samples = [
    { t: 0, x: 0, y: 0 },
    { t: 500, x: 10, y: 0 },
    { t: 520, x: 20, y: 5 },
    { t: 550, x: 50, y: 5 },
  ];
  const v = P.velocityFromSamples(samples, 555, 100);
  close(v.x, 800, 1e-6, "40 px in 50 ms");
  close(v.y, 100, 1e-6);
});

test("a pointer held still before letting go gives no inertia", () => {
  const samples = [
    { t: 0, x: 0, y: 0 },
    { t: 16, x: 30, y: 0 },
  ];
  assert.deepEqual(P.velocityFromSamples(samples, 400, 100), { x: 0, y: 0 });
});

test("too few samples give no speed", () => {
  assert.deepEqual(P.velocityFromSamples([], 0, 100), { x: 0, y: 0 });
  assert.deepEqual(P.velocityFromSamples([{ t: 1, x: 5, y: 5 }], 1, 100), { x: 0, y: 0 });
  assert.deepEqual(P.velocityFromSamples(null, 0, 100), { x: 0, y: 0 });
  assert.deepEqual(P.velocityFromSamples([{ t: 1, x: 0, y: 0 }, { t: 1, x: 9, y: 0 }], 1, 100), { x: 0, y: 0 });
});

// ---------- nearestMultiple ----------

test("before opening, the box turns to its nearest front", () => {
  assert.equal(P.nearestMultiple(170, 360), 0);
  assert.equal(P.nearestMultiple(200, 360), 360);
  assert.equal(P.nearestMultiple(-200, 360), -360);
  assert.equal(P.nearestMultiple(-10, 360), 0);
  assert.equal(Object.is(P.nearestMultiple(-10, 360), -0), false);
});

test("Turn over goes from the nearest face to the other one", () => {
  assert.equal(P.nearestMultiple(12, 180) + 180, 180);
  assert.equal(P.nearestMultiple(190, 180) + 180, 360);
});

// ---------- click or drag: the gesture ----------

test("pressing and letting go without moving is a click, with no inertia", () => {
  const g = P.startGesture(100, 100, 0);
  P.moveGesture(g, 102, 101, 16);
  assert.deepEqual(P.endGesture(g, 30, 100), { click: true, velocity: { x: 0, y: 0 } });
});

test("a drag that comes back to where it started is still a drag", () => {
  const g = P.startGesture(100, 100, 0);
  P.moveGesture(g, 140, 100, 16);
  P.moveGesture(g, 101, 100, 32);
  assert.equal(g.distance, 40);
  assert.equal(P.endGesture(g, 40, 100).click, false);
});

test("a fast drag lets the box go with speed", () => {
  const g = P.startGesture(0, 0, 0);
  for (let i = 1; i <= 5; i += 1) P.moveGesture(g, i * 10, 0, i * 10);
  const end = P.endGesture(g, 52, 100);
  assert.equal(end.click, false);
  close(end.velocity.x, 1000, 1e-6, "10 px every 10 ms");
});

test("the gesture keeps only the last pointer samples", () => {
  const g = P.startGesture(0, 0, 0);
  for (let i = 1; i <= 100; i += 1) P.moveGesture(g, i, 0, i);
  assert.ok(g.samples.length <= 12);
  assert.equal(g.samples[g.samples.length - 1].x, 100);
});

// ---------- the held box ----------

test("dragging across turns the box freely, past a full turn", () => {
  const pose = P.dragPose({ rotY: 0, rotX: 0 }, 1000, 0);
  assert.equal(pose.rotY, 500);
  assert.equal(pose.rotX, 0);
});

test("dragging up and down tilts the box, never more than 25 degrees", () => {
  assert.equal(P.dragPose({ rotY: 0, rotX: 0 }, 0, -1000).rotX, 25);
  assert.equal(P.dragPose({ rotY: 0, rotX: 0 }, 0, 1000).rotX, -25);
  close(P.dragPose({ rotY: 0, rotX: 5 }, 0, -10).rotX, 8, 1e-9);
});

test("the release speed of the box follows the pointer: right turns right, up tilts up", () => {
  const spin = P.releaseSpin({ x: 1000, y: -200 });
  assert.ok(spin.rotY > 0);
  assert.ok(spin.rotX > 0);
});

test("arrow keys turn the held box 30 degrees and tilt it 10", () => {
  assert.deepEqual(P.keyNudge("ArrowLeft"), { rotY: -30, rotX: 0 });
  assert.deepEqual(P.keyNudge("ArrowRight"), { rotY: 30, rotX: 0 });
  assert.deepEqual(P.keyNudge("ArrowUp"), { rotY: 0, rotX: 10 });
  assert.deepEqual(P.keyNudge("ArrowDown"), { rotY: 0, rotX: -10 });
  assert.equal(P.keyNudge("Enter"), null);
});

// ---------- rotation only: the case and the disc never move away from their centre ----------

test("dragging the case gives only two angles, no position", () => {
  const pose = P.dragPose({ rotY: 10, rotX: 0 }, 300, -120);
  assert.deepEqual(Object.keys(pose).sort(), ["rotX", "rotY"]);
});

test("the transform of the case contains only rotations", () => {
  const css = P.boxTransform({ rotX: -12.345, rotY: 725 });
  assert.equal(css, "rotateX(-12.35deg) rotateY(725.00deg)");
  assert.doesNotMatch(css, /translate|matrix|scale|perspective/);
  assert.equal(P.boxTransform({ rotX: -0, rotY: NaN }), "rotateX(0.00deg) rotateY(0.00deg)");
});

test("the transform of the disc is only its spin", () => {
  assert.equal(P.discTransform(90), "rotate(90.00deg)");
  assert.doesNotMatch(P.discTransform(-3000.5), /translate|matrix|scale/);
});

test("no helper of the physics moves things in x or y any more", () => {
  assert.equal(P.softLimit, undefined);
  assert.equal("x" in P.dragPose({ rotY: 0, rotX: 0, x: 30, y: 30 }, 50, 50), false);
});

// ---------- shortestTurn and springAngle ----------

test("the short way round between two angles", () => {
  assert.equal(P.shortestTurn(350, 0), 10);
  assert.equal(P.shortestTurn(10, 350), -20);
  assert.equal(P.shortestTurn(0, 180), 180);
  assert.equal(P.shortestTurn(720, 30), 30);
  assert.equal(P.shortestTurn(-170, 170), -20);
});

test("springAngle turns the case to its rest angle the short way round", () => {
  let s = { angle: 350, velocity: 0 };
  for (let i = 0; i < 120; i += 1) s = P.springAngle(s.angle, s.velocity, 0, 1 / 60, 120, 2 * Math.sqrt(120));
  close(s.angle, 360, 0.05, "350 goes on to 360, not back to 0");
  assert.ok(Math.abs(s.velocity) < 0.5);
});

test("springAngle moves the same way at 30 and 120 frames per second", () => {
  const run = (fps) => {
    let s = { angle: 100, velocity: 300 };
    for (let i = 0; i < Math.round(0.4 * fps); i += 1) s = P.springAngle(s.angle, s.velocity, 0, 1 / fps, 90, 19);
    return s.angle;
  };
  close(run(30), run(120), 0.1);
});

test("springAngle at rest stays at rest", () => {
  assert.deepEqual(P.springAngle(180, 0, 180, 1 / 60, 120, 22), { angle: 180, velocity: 0 });
});

// ---------- angleStep: coast with friction, then spring to rest ----------

function settle(axis, rest, fps, options) {
  let a = axis;
  let frames = 0;
  while (frames < fps * 10) {
    a = P.angleStep(a, rest, 1 / fps, options);
    frames += 1;
    if (a.springing && P.settled(P.shortestTurn(rest, a.angle), a.velocity, 0.05)) break;
  }
  return { ...a, seconds: frames / fps };
}

const TURN = { friction: 2.4, coastMin: 40, stiffness: 120, damping: 2 * Math.sqrt(120) };

test("a flicked case keeps turning, slows down and settles facing front", () => {
  const first = P.angleStep({ angle: 0, velocity: 600, springing: false }, 0, 1 / 60, TURN);
  assert.ok(first.angle > 0 && first.velocity < 600 && !first.springing, "it coasts first");
  const end = settle({ angle: 0, velocity: 600, springing: false }, 0, 60, TURN);
  assert.equal(P.nearestMultiple(end.angle, 360) % 360, 0);
  close(P.shortestTurn(0, end.angle), 0, 0.05, "front");
  assert.ok(end.seconds < 4, `settles in ${end.seconds}s`);
});

test("the settle of a flicked case does not depend on the frame rate", () => {
  const a = settle({ angle: 0, velocity: 500, springing: false }, 0, 60, TURN);
  const b = settle({ angle: 0, velocity: 500, springing: false }, 0, 120, TURN);
  close(a.angle, b.angle, 0.5);
});

test("while it coasts the tilt never passes 25 degrees", () => {
  let a = { angle: 20, velocity: 400, springing: false };
  for (let i = 0; i < 30; i += 1) {
    a = P.angleStep(a, 0, 1 / 60, { ...TURN, max: 25 });
    assert.ok(Math.abs(a.angle) <= 25, String(a.angle));
  }
});

test("a slow release goes straight to the spring", () => {
  const a = P.angleStep({ angle: 30, velocity: 10, springing: false }, 0, 1 / 60, TURN);
  assert.equal(a.springing, true);
  assert.ok(a.angle < 30);
});

// ---------- restAfterCoast: a dragged case settles on its front or its back ----------

test("after a drag the case settles on the nearer of front or back", () => {
  assert.equal(P.restAfterCoast(30), 0);
  assert.equal(P.restAfterCoast(120), 180);
  assert.equal(P.restAfterCoast(250), 180);
  assert.equal(P.restAfterCoast(300) % 360, 0);
  assert.equal(P.restAfterCoast(-30), 0);
  assert.equal(P.restAfterCoast(-120), -180);
  assert.equal(P.restAfterCoast(-300), -360);
  assert.equal(P.restAfterCoast(89), 0);
  assert.equal(P.restAfterCoast(91), 180);
});
