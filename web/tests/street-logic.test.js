// Tests of the pure helpers of the 3D street (js/street-logic.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../js/street-logic.js");

const OK = { width: 1280, reducedMotion: false, webgl: true, flag: true };

// ---------- canUse3D ----------

test("the 3D street runs on a wide window with WebGL and the flag on", () => {
  assert.equal(S.canUse3D(OK), true);
  assert.equal(S.canUse3D({ ...OK, width: 900 }), true);
});

test("the 2D sign is used when the flag is off, the window is narrow or WebGL is missing", () => {
  assert.equal(S.canUse3D({ ...OK, flag: false }), false);
  assert.equal(S.canUse3D({ ...OK, flag: undefined }), false);
  assert.equal(S.canUse3D({ ...OK, width: 899 }), false);
  assert.equal(S.canUse3D({ ...OK, webgl: false }), false);
  assert.equal(S.canUse3D({}), false);
  assert.equal(S.canUse3D(), false);
});

test("reduced motion keeps the 3D street (the camera cuts instead of flying)", () => {
  assert.equal(S.canUse3D({ ...OK, reducedMotion: true }), true);
});

test("the renderer never uses more than 1.5 pixels per CSS pixel", () => {
  assert.equal(S.pixelRatioFor(3), 1.5);
  assert.equal(S.pixelRatioFor(2), 1.5);
  assert.equal(S.pixelRatioFor(1), 1);
  assert.equal(S.pixelRatioFor(undefined), 1);
  assert.equal(S.pixelRatioFor(0), 1);
});

// ---------- routes ----------

test("a guest who comes in walks through the door to the counter", () => {
  assert.deepEqual(S.entryPlan({ member: null, action: "come-in" }), { flight: "counter", end: "counter" });
  assert.deepEqual(S.entryPlan({ member: null, action: "sign-in" }), { flight: "counter", end: "counter" });
});

test("a guest who is just browsing walks to the window and goes to the shelf", () => {
  assert.deepEqual(S.entryPlan({ member: null, action: "browse" }), { flight: "window", end: "shelf" });
  assert.deepEqual(S.entryPlan({ member: null, action: "guest" }), { flight: "window", end: "shelf" });
});

test("a member with a session gets the short version and goes to the shelf", () => {
  const member = { username: "carla" };
  assert.deepEqual(S.entryPlan({ member, action: "shelf" }), { flight: "short", end: "shelf" });
  assert.deepEqual(S.entryPlan({ member, action: "come-in" }), { flight: "short", end: "shelf" });
});

test("a member who wants to switch member goes to the counter", () => {
  assert.deepEqual(S.entryPlan({ member: { username: "carla" }, action: "switch" }), { flight: "counter", end: "counter" });
});

test("from the counter a new member goes to onboarding and everybody else to the shelf", () => {
  assert.equal(S.afterCounter({ isNew: true }).page, "onboarding.html");
  assert.equal(S.afterCounter({ isNew: false }).page, "shelf.html");
  assert.equal(S.afterCounter().page, "shelf.html");
});

test("the 2D view button goes to the 2D counter from the counter and to the 2D sign from the street", () => {
  assert.equal(S.twoDHref("counter", ""), "members.html");
  assert.equal(S.twoDHref("counter", "?street3d=on&store=mock"), "members.html?store=mock");
  assert.equal(S.twoDHref("street", ""), "index.html?street3d=off");
  assert.equal(S.twoDHref("window", "?store=mock&street3d=on"), "index.html?store=mock&street3d=off");
});

// ---------- neon (photosensitivity) ----------

function samples(reduced, seconds, rate) {
  const out = [];
  for (let i = 0; i < seconds * rate; i++) out.push(S.neonLevel(i / rate, reduced));
  return out;
}

test("the neon sign is never darker than 70% and never brighter than full", () => {
  [false, true].forEach((reduced) => {
    samples(reduced, 60, 100).forEach((v) => {
      assert.ok(v >= 0.7 && v <= 1, `${v}`);
    });
  });
});

test("the neon sign never flashes more than 3 times in any second", () => {
  const rate = 100;
  const values = samples(false, 120, rate);
  // a flash = a quick drop of at least 0.15 below the level a moment before
  const flashes = [];
  for (let i = 1; i < values.length; i++) {
    if (values[i - 1] - values[i] >= 0.15) flashes.push(i / rate);
  }
  assert.ok(flashes.length > 0, "the sign does blink now and then");
  flashes.forEach((t) => {
    const inWindow = flashes.filter((f) => f >= t && f < t + 1).length;
    assert.ok(inWindow <= 3, `${inWindow} flashes in the second from ${t}`);
  });
});

test("with reduced motion the neon sign only glows gently (no blinking)", () => {
  const values = samples(true, 60, 100);
  assert.ok(Math.max(...values) - Math.min(...values) <= 0.05);
  for (let i = 1; i < values.length; i++) assert.ok(Math.abs(values[i] - values[i - 1]) < 0.01);
});

// ---------- rain ----------

test("rain with reduced motion is sparser, slower and shorter, but still there", () => {
  const full = S.rainSettings(false);
  const calm = S.rainSettings(true);
  assert.ok(calm.count > 0 && calm.count < full.count);
  assert.ok(calm.speed < full.speed);
  assert.ok(calm.length < full.length);
});

// ---------- shop window posters ----------

test("the shop window shows at most 8 posters on two shelves, top shelf first", () => {
  assert.equal(S.windowPosterSlots(20).length, 8);
  assert.equal(S.windowPosterSlots(0).length, 0);
  assert.equal(S.windowPosterSlots(-3).length, 0);
  assert.equal(S.windowPosterSlots(3).length, 3);
  const slots = S.windowPosterSlots(8);
  assert.deepEqual(slots.slice(0, 4).map((s) => s.shelfY), [2.08, 2.08, 2.08, 2.08]);
  assert.deepEqual(slots.slice(4).map((s) => s.shelfY), [1.38, 1.38, 1.38, 1.38]);
});

test("posters in the shop window do not overlap and stay inside the window", () => {
  const slots = S.windowPosterSlots(8);
  const keys = new Set(slots.map((s) => `${s.x}/${s.shelfY}`));
  assert.equal(keys.size, 8);
  const xs = slots.slice(0, 4).map((s) => s.x);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= 0.7, "a poster is about 0.4 wide");
  slots.forEach((s) => assert.ok(Math.abs(s.x) <= 1.5));
});

// ---------- the cat ----------

test("the cat blinks briefly now and then and twitches its tail tip, always within small limits", () => {
  let blinks = 0;
  let twitches = 0;
  for (let t = 0; t < 60; t += 0.01) {
    const { blink, twitch } = S.catIdle(t);
    assert.ok(blink >= 0 && blink <= 1);
    assert.ok(Math.abs(twitch) <= 0.5);
    if (blink > 0.9) blinks++;
    if (Math.abs(twitch) > 0.2) twitches++;
  }
  assert.ok(blinks > 0 && twitches > 0);
  assert.equal(S.catIdle(2).blink, 0, "eyes are open most of the time");
});

test("the cat's blink is slow: the eyes are closed for well under a second, at most once every four seconds", () => {
  const closed = [];
  for (let t = 0; t < 30; t += 0.01) if (S.catIdle(t).blink > 0.5) closed.push(t);
  const groups = closed.filter((t, i) => i === 0 || t - closed[i - 1] > 0.5);
  assert.ok(groups.length <= 8, `${groups.length} blinks in 30 s`);
});
