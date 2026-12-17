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

test("a guest who is just browsing walks to the window and stops there, nothing happens by itself", () => {
  assert.deepEqual(S.entryPlan({ member: null, action: "browse" }), { flight: "window", end: "window" });
  assert.deepEqual(S.entryPlan({ member: null, action: "guest" }), { flight: "window", end: "window" });
});

test("at the window the guest chooses: Step inside or Back to the street", () => {
  assert.deepEqual(S.windowChoices().map((c) => c.id), ["step-inside", "back"]);
  assert.equal(S.windowChoices()[0].label, "Step inside");
  assert.equal(S.windowChoices()[1].label, "← Back to the street");
});

test("at the counter only a guest is offered Just browsing, next to the cards and the papers", () => {
  assert.deepEqual(S.counterChoices(null), ["cards", "sign-in", "join", "browse"]);
  assert.deepEqual(S.counterChoices({ username: "carla" }), ["cards", "sign-in", "join"]);
  assert.match(S.BROWSE_SIGN, /Just browsing/);
  assert.match(S.BROWSE_SIGN, /popular films/);
});

test("the desk layout is scaled down on small windows (the footer is accounted for) and never up too much", () => {
  assert.equal(S.deskScale(1280, 800), 1);
  assert.equal(S.deskScale(1920, 1080), 1.3);
  assert.ok(Math.abs(S.deskScale(1024, 600) - 544 / 744) < 1e-9);
  assert.ok(Math.abs(S.deskScale(1024, 640) - 584 / 744) < 1e-9, "limited by the height");
  assert.ok(Math.abs(S.deskScale(800, 900) - 0.625) < 1e-9, "limited by the width");
  assert.ok(Math.abs(S.deskScale(1280, 500) - 444 / 744) < 1e-9);
  assert.equal(S.deskScale(100, 100), 0.4);
  assert.equal(S.deskScale(NaN, 800), 1);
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

test("the 2D view button goes to the 2D counter, the 2D shelf or the 2D sign, and turns the 3D street off for the tab", () => {
  assert.equal(S.twoDHref("counter", ""), "members.html?street3d=off");
  assert.equal(S.twoDHref("counter", "?street3d=on&store=mock"), "members.html?store=mock&street3d=off");
  assert.equal(S.twoDHref("shelf", ""), "shelf.html?street3d=off");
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

// ---------- walking through the shop ----------

const fs = require("node:fs");
const path = require("node:path");

test("reduced motion keeps every walk but makes it 25% shorter", () => {
  assert.equal(S.flightSeconds(4, false), 4);
  assert.equal(S.flightSeconds(4, true), 3);
  assert.equal(S.flightSeconds(2.9, true), 2.9 * 0.75);
});

test("after the counter a new member goes to the new members corner and everybody else to the shelf", () => {
  assert.equal(S.afterSignIn({ isNew: true }), "corner");
  assert.equal(S.afterSignIn({ isNew: false }), "shelf");
  assert.equal(S.afterSignIn(), "shelf");
});

// ---------- the colours of a room ----------

// Reads the tokens of a room straight from styles/tokens.css, like the browser does with the probe element.
const TOKENS_CSS = fs.readFileSync(path.join(__dirname, "../styles/tokens.css"), "utf8");
function tokensOf(room, mode) {
  const block = TOKENS_CSS.split("\n\n").find((b) => b.includes(`[data-room="${room}"][data-mode="${mode}"]`) && b.includes("--bg:"));
  assert.ok(block, `${room} ${mode} block`);
  const out = {};
  ["bg", "surface", "header", "text", "accent", "border"].forEach((name) => {
    out[name] = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,6})`).exec(block)[1];
  });
  return out;
}
const ROOMS = ["walnut", "ebony", "cherry", "linen", "lavender", "coquette", "noir", "haunted", "punk", "cottage", "retro-platformer", "retro-maze"];
const lum = (hex) => {
  const [r, g, b] = S.hexToRgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

test("every room, dark and light, gives valid colours for the shop inside", () => {
  ROOMS.forEach((room) =>
    ["dark", "light"].forEach((mode) => {
      const look = S.roomLook(tokensOf(room, mode), mode);
      ["wall", "ceiling", "floor", "counter", "shelf", "wood", "light"].forEach((k) => {
        assert.match(look[k], /^#[0-9a-f]{6}$/, `${room} ${mode} ${k}`);
      });
      assert.ok(look.lightScale > 0 && look.lightScale <= 1);
    })
  );
});

test("the shop inside takes its colours from the room tokens, so rooms differ", () => {
  const walnut = S.roomLook(tokensOf("walnut", "dark"), "dark");
  const lavender = S.roomLook(tokensOf("lavender", "dark"), "dark");
  const cherry = S.roomLook(tokensOf("cherry", "dark"), "dark");
  assert.notEqual(walnut.wall, lavender.wall);
  assert.notEqual(walnut.shelf, cherry.shelf);
  assert.notEqual(lavender.floor, cherry.floor);
});

test("light mode is a lighter shop than dark mode in every room", () => {
  ROOMS.forEach((room) => {
    const dark = S.roomLook(tokensOf(room, "dark"), "dark");
    const light = S.roomLook(tokensOf(room, "light"), "light");
    assert.ok(lum(light.wall) > lum(dark.wall), `${room} wall`);
    assert.ok(lum(light.floor) > lum(dark.floor), `${room} floor`);
  });
});

test("the floor and the wall are not the same colour, so the shop has depth", () => {
  ROOMS.forEach((room) =>
    ["dark", "light"].forEach((mode) => {
      const look = S.roomLook(tokensOf(room, mode), mode);
      assert.ok(Math.abs(lum(look.wall) - lum(look.floor)) > 4 || look.wall !== look.floor, `${room} ${mode}`);
    })
  );
});

test("mixing and shading colours work and stay valid", () => {
  assert.equal(S.mixHex("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(S.mixHex("#102030", "#102030", 0.7), "#102030");
  assert.equal(S.shade("#808080", 0.5), "#404040");
  assert.equal(S.shade("#ffffff", 2), "#ffffff");
  assert.equal(S.hexToRgb("#abc").join(), "170,187,204");
  assert.equal(S.hexToRgb("nonsense").length, 3);
});

// ---------- the shelf wall ----------

const film = (n) => ({ movie_id: n, title: `Film ${n}` });
const films = (n, from = 1) => Array.from({ length: n }, (_, i) => film(from + i));

test("a member's two shelves are the two rows of the wall, Staff picks on top", () => {
  const rows = S.shelfRows([
    { id: "picks", title: "Staff picks for you", movies: films(8) },
    { id: "more", title: "Also worth a look", movies: films(12, 9) },
  ]);
  assert.deepEqual(rows.map((r) => [r.id, r.movies.length]), [["picks", 8], ["more", 12]]);
});

test("one shelf of 20 popular films is split in two rows, a short one stays in one row", () => {
  const rows = S.shelfRows([{ id: "popular", title: "Popular tonight", movies: films(20) }]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].movies.length + rows[1].movies.length, 20);
  assert.equal(rows[0].title, "Popular tonight");
  assert.equal(S.shelfRows([{ id: "popular", title: "Popular tonight", movies: films(6) }]).length, 1);
  assert.deepEqual(S.shelfRows([]), []);
  assert.deepEqual(S.shelfRows(null), []);
});

test("the list for the DVD case has every film once, upper row first", () => {
  const rows = S.shelfRows([{ id: "popular", title: "Popular tonight", movies: films(20) }]);
  assert.deepEqual(S.flattenRows(rows).map((m) => m.movie_id), films(20).map((m) => m.movie_id));
});

test("the boxes stand along the wall, one pitch apart, from the door end", () => {
  assert.equal(S.slotZ(0), S.SLOT_Z0);
  assert.ok(Math.abs(S.slotZ(0) - S.slotZ(1) - S.SLOT_PITCH) < 1e-9);
  assert.ok(S.slotZ(11) > -6.95, "inside the shelf (it ends at z = -6.95)");
});

test("the camera can walk the length of the longest row and no further", () => {
  const range = S.strollRange(12);
  assert.ok(range.min < range.max);
  // at both ends the first and the last box are in view
  assert.ok(range.max + S.HALF_VIEW >= S.slotZ(0));
  assert.ok(range.min - S.HALF_VIEW <= S.slotZ(11));
  assert.equal(S.clampStroll(10, range), range.max);
  assert.equal(S.clampStroll(-10, range), range.min);
  assert.equal(S.clampStroll(NaN, range), range.max);
});

test("a short row does not need any walking", () => {
  const range = S.strollRange(4);
  assert.equal(range.min, range.max);
});

test("every poster has its own cell in the atlas, inside the texture, and the two generations do not overlap", () => {
  const seen = new Set();
  [0, 1].forEach((generation) => {
    for (let i = 0; i < 20; i++) {
      const c = S.atlasCell(i, generation);
      assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= S.ATLAS_SIZE && c.y + c.h <= S.ATLAS_SIZE - 128);
      const key = `${c.x},${c.y}`;
      assert.ok(!seen.has(key), `cell ${key} used twice`);
      seen.add(key);
    }
  });
  assert.equal(seen.size, 40);
  const solid = S.solidCell();
  assert.ok(solid.y >= S.ATLAS_SIZE - 128, "the solid cell is below every poster");
});

test("the spot you stood at survives a visit to a 2D page, and rubbish is ignored", () => {
  const spot = { z: -4.567, mood: "relaxed", genre: "" };
  assert.deepEqual(S.decodeSpot(S.encodeSpot(spot)), { z: -4.57, mood: "relaxed", genre: "" });
  assert.equal(S.decodeSpot("not json"), null);
  assert.equal(S.decodeSpot(null), null);
  assert.deepEqual(S.decodeSpot('{"z":"far"}'), { z: null, mood: "", genre: "" });
});

test("shelf.html sends you to the 3D shelf and keeps ?store= and ?api=", () => {
  assert.equal(S.shopRedirectHref(""), "index.html?shop=shelf");
  assert.equal(S.shopRedirectHref("?store=mock&x=1"), "index.html?shop=shelf&store=mock");
});
