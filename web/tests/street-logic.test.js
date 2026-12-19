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

test("from a 3D place the header switch goes to its 2D page and keeps ?store= and ?api=", () => {
  assert.equal(S.twoDHref("counter", ""), "members.html");
  assert.equal(S.twoDHref("counter", "?street3d=on&store=mock"), "members.html?store=mock");
  assert.equal(S.twoDHref("shelf", ""), "shelf.html");
  assert.equal(S.twoDHref("street", ""), "index.html");
  assert.equal(S.twoDHref("window", "?store=mock&api=http://x"), "index.html?store=mock&api=http%3A%2F%2Fx");
  assert.equal(S.twoDHref("aisle", ""), "catalogue.html");
  assert.equal(S.twoDHref("corner", ""), "films.html");
  assert.equal(S.twoDHref("nowhere", ""), "index.html");
});

test("from a 2D page the header switch goes to the equivalent 3D place", () => {
  assert.equal(S.threeDHref("index.html", ""), "index.html");
  assert.equal(S.threeDHref("shelf.html", ""), "index.html?shop=shelf");
  assert.equal(S.threeDHref("members.html", "?store=mock"), "index.html?shop=counter&store=mock");
  assert.equal(S.threeDHref("/web/shelf.html?x=1#top", ""), "index.html?shop=shelf");
  assert.equal(S.threeDHref("", ""), "index.html"); // the folder is the entry page
});

test("the catalogue is the aisle and Your films is the corner, in 3D too", () => {
  assert.deepEqual(S.READY_PLACES, ["street", "counter", "shelf", "aisle", "corner", "welcome"]);
  assert.equal(S.placeOfPage("catalogue.html"), "aisle");
  assert.equal(S.placeOfPage("films.html"), "corner");
  assert.equal(S.placeIn3D("catalogue.html"), "aisle");
  assert.equal(S.placeIn3D("films.html"), "corner");
  assert.equal(S.threeDHref("catalogue.html", ""), "index.html?shop=aisle");
  assert.equal(S.threeDHref("films.html", "?store=mock"), "index.html?shop=corner&store=mock");
  assert.equal(S.twoDHref("aisle", ""), "catalogue.html");
  assert.equal(S.twoDHref("corner", ""), "films.html");
});

test("editing the card has its own address in 3D: the counter with ?edit=card", () => {
  assert.equal(S.shopHref("counter", "", { edit: "card" }), "index.html?shop=counter&edit=card");
  assert.equal(S.shopHref("counter", "?store=mock", { edit: "card" }), "index.html?shop=counter&edit=card&store=mock");
});

test("onboarding is the New members corner, a page with no place at all goes to the street in 3D", () => {
  assert.equal(S.placeOfPage("onboarding.html"), "welcome"); // the New members corner
  assert.equal(S.placeIn3D("onboarding.html"), "welcome");
  assert.equal(S.placeOfPage("profile.html"), null);
  assert.equal(S.placeIn3D("profile.html"), "street");
  assert.equal(S.placeIn3D(undefined), "street"); // no name: the entry page
  assert.equal(S.threeDHref("onboarding.html", ""), "index.html?shop=welcome");
  assert.equal(S.threeDHref("profile.html", ""), "index.html");
});

test("going 2D and back to 3D from the same place ends at the same place", () => {
  ["street", "counter", "shelf", "aisle", "corner", "welcome"].forEach((place) => {
    const page = S.pageOfPlace(place);
    assert.equal(S.placeIn3D(page), place);
  });
  assert.equal(S.pageOfPlace("window"), "index.html");
});

test("a page opens in 3D only when the browser can and the view is 3D", () => {
  assert.equal(S.shouldStart3D({ ...OK, view: "3d" }), true);
  assert.equal(S.shouldStart3D(OK), true); // no view given: the default is 3D
  assert.equal(S.shouldStart3D({ ...OK, view: "2d" }), false);
  assert.equal(S.shouldStart3D({ ...OK, view: "3d", width: 600 }), false);
  assert.equal(S.shouldStart3D({ ...OK, view: "3d", webgl: false }), false);
  assert.equal(S.shouldStart3D({ ...OK, view: "3d", flag: false }), false);
  // the switch is still offered to a visitor who chose 2D
  assert.equal(S.canUse3D({ ...OK, view: "2d" }), true);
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
  assert.equal(S.afterSignIn({ isNew: true }), "welcome");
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
    { id: "picks", title: "Staff picks for you", movies: films(10) },
    { id: "more", title: "Also worth a look", movies: films(10, 11) },
  ]);
  assert.deepEqual(rows.map((r) => [r.id, r.movies.length]), [["picks", 10], ["more", 10]]);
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

// ---------- the details of the themed rooms (Phase 2b) ----------

test("each themed room has its own details and the plain rooms have none", () => {
  assert.deepEqual(S.roomProps("coquette").props, ["teddy", "lace"]);
  assert.deepEqual(S.roomProps("haunted").props, ["cobweb", "spider"]);
  assert.deepEqual(S.roomProps("punk").props, ["steel", "screws"]);
  assert.deepEqual(S.roomProps("cottage").props, ["logs", "wood-plaque"]);
  assert.deepEqual(S.roomProps("retro-platformer").props, ["bricks", "pipe", "mushroom", "coin"]);
  assert.deepEqual(S.roomProps("retro-maze").props, ["pac", "dots", "pellet"]);
  ["walnut", "ebony", "cherry", "linen", "lavender"].forEach((id) => {
    assert.deepEqual(S.roomProps(id), { props: [], grayscale: false });
  });
});

test("Noir is black and white and adds no objects", () => {
  assert.deepEqual(S.roomProps("noir"), { props: [], grayscale: true });
  ["coquette", "haunted", "punk", "cottage", "retro-platformer", "retro-maze", "walnut"].forEach((id) => {
    assert.equal(S.roomProps(id).grayscale, false);
  });
});

test("an unknown or empty room adds nothing, and the answer can be changed without changing the next one", () => {
  assert.deepEqual(S.roomProps("disco"), { props: [], grayscale: false });
  assert.deepEqual(S.roomProps(), { props: [], grayscale: false });
  assert.deepEqual(S.roomProps(" Haunted ").props, ["cobweb", "spider"]);
  S.roomProps("punk").props.push("x");
  assert.deepEqual(S.roomProps("punk").props, ["steel", "screws"]);
});

test("every themed room of js/rooms.js has details, so none is forgotten", () => {
  const Rooms = require("../js/rooms.js");
  Rooms.ROOMS.filter((room) => room.themed).forEach((room) => {
    const found = S.roomProps(room.id);
    assert.ok(found.props.length > 0 || found.grayscale, `${room.id} has no details`);
  });
});

test("the colours of the details follow the accent of the room, and the web is readable in both modes", () => {
  const a = S.propColors({ accent: "#ff4fa3" }, "dark");
  const b = S.propColors({ accent: "#3366ff" }, "dark");
  assert.notEqual(a.bow, b.bow);
  assert.notEqual(a.teddy, b.teddy);
  assert.equal(a.brick, b.brick); // brick stays brick
  assert.equal(a.dot, "#4f86ff"); // the dots of the maze are blue in every room
  assert.equal(a.pac, "#ffd400");
  assert.equal(a.pipe, b.pipe); // a pipe stays green
  assert.notEqual(S.propColors({ accent: "#ff4fa3" }, "light").web, a.web);
  assert.ok(/^#[0-9a-f]{6}$/.test(S.propColors().coin));
});

test("the shop window shows the films with a poster first, and plain covers only fill the rest", () => {
  const card = (id, poster) => ({ movieId: id, title: `Film ${id}`, posterUrl: poster });
  const cards = [card(1, null), card(2, "https://x/2.jpg"), card(3, null), card(4, "https://x/4.jpg"), card(5, "https://x/5.jpg")];
  assert.deepEqual(S.windowPicks(cards, 3).map((c) => c.movieId), [2, 4, 5]);
  assert.deepEqual(S.windowPicks(cards, 4).map((c) => c.movieId), [2, 4, 5, 1]);
  assert.equal(S.windowPicks(cards, 8).length, 5);
  assert.deepEqual(S.windowPicks(null, 8), []);
  assert.deepEqual(S.windowPicks(cards, 0), []);
});

test("the 10 staff picks are all in view when the shelf is first stocked", () => {
  const range = S.strollRange(10);
  const z = S.startStroll(10, range);
  assert.ok(z <= range.max && z >= range.min);
  // every one of the 10 boxes is inside what the camera sees
  for (let i = 0; i < 10; i++) {
    assert.ok(Math.abs(S.slotZ(i) - z) <= S.HALF_VIEW, `box ${i} is in view`);
  }
  // with more boxes it starts at the first 10, not in the middle of the row
  const long = S.strollRange(12);
  assert.ok(S.startStroll(12, long) <= long.max && S.startStroll(12, long) >= long.min);
  assert.equal(S.startStroll(1, S.strollRange(1)), S.strollRange(1).max);
});

// ---------- free movement ----------

test("the 3D navigation in the header: a member gets five buttons, a guest four (no Your films)", () => {
  assert.deepEqual(S.navItems({ id: 1 }).map((i) => i.id), ["street", "counter", "shelf", "aisle", "corner"]);
  assert.deepEqual(S.navItems(null).map((i) => i.id), ["street", "counter", "shelf", "aisle"]);
  assert.equal(S.navItems({ id: 1 })[2].label, "Your shelf");
  assert.equal(S.navItems(null)[2].label, "Popular shelf");
  assert.equal(S.navItems(null)[0].label, "← Street");
});

test("the place you are in (or walking to) is the one marked active in the header, only one at a time", () => {
  const at = (place) => S.navItems({ id: 1 }, place).filter((i) => i.active).map((i) => i.id);
  ["street", "counter", "shelf", "aisle", "corner"].forEach((place) => assert.deepEqual(at(place), [place]));
  assert.deepEqual(at(undefined), []);
  assert.deepEqual(S.navItems(null, "corner").filter((i) => i.active), [], "a guest has no corner to mark");
  assert.deepEqual(S.navItems(null, S.placeOfState("window")).filter((i) => i.active).map((i) => i.id), ["street"]);
});

test("the shop window is part of the street, and the walks belong to where you are going", () => {
  assert.equal(S.placeOfState("window"), "street");
  assert.equal(S.placeOfState("street"), "street");
  assert.equal(S.placeOfState("flying"), "street");
  ["counter", "shelf", "aisle", "corner"].forEach((p) => assert.equal(S.placeOfState(p), p));
});

test("a walk from the street goes through the door and the doors open; back to the street they close", () => {
  assert.deepEqual(S.routeSteps("street", "shelf"), { steps: ["door-in", "hall", "in:shelf"], doors: "open" });
  assert.deepEqual(S.routeSteps("street", "aisle"), { steps: ["door-in", "hall", "in:aisle"], doors: "open" });
  assert.deepEqual(S.routeSteps("corner", "street"), { steps: ["out:corner", "hall", "door-out"], doors: "close" });
  assert.deepEqual(S.routeSteps("counter", "street"), { steps: ["out:counter", "hall", "door-out"], doors: "close" });
});

test("a walk inside the shop meets in the hall and never touches the doors", () => {
  assert.deepEqual(S.routeSteps("shelf", "aisle"), { steps: ["out:shelf", "hall", "in:aisle"], doors: null });
  assert.deepEqual(S.routeSteps("aisle", "corner"), { steps: ["aisle-to-corner"], doors: null }); // down the aisle
  assert.deepEqual(S.routeSteps("corner", "aisle"), { steps: ["corner-to-aisle"], doors: null });
  assert.deepEqual(S.routeSteps("corner", "counter"), { steps: ["out:corner", "hall", "in:counter"], doors: null });
  assert.deepEqual(S.routeSteps("shelf", "shelf"), { steps: [], doors: null });
  assert.deepEqual(S.routeSteps("street", "street"), { steps: [], doors: null });
});

test("every pair of places has a walk, with a way out and a way in for each place inside", () => {
  const places = ["street", "counter", "shelf", "aisle", "corner"];
  places.forEach((from) =>
    places.forEach((to) => {
      const route = S.routeSteps(from, to);
      if (from === to) return assert.equal(route.steps.length, 0);
      if (/^(aisle|corner)$/.test(from) && /^(aisle|corner)$/.test(to)) return assert.equal(route.steps.length, 1);
      assert.ok(route.steps.length >= 3, `${from} -> ${to}`);
      if (from !== "street") assert.ok(route.steps[0] === `out:${from}`);
      if (to !== "street") assert.ok(route.steps[route.steps.length - 1] === `in:${to}`);
    })
  );
});

// ---------- the aisle ----------

test("the pages of the catalogue take turns in the two stretches of the aisle", () => {
  assert.equal(S.aisleStretch(1), 0);
  assert.equal(S.aisleStretch(2), 1);
  assert.equal(S.aisleStretch(3), 0);
  assert.equal(S.aisleStretch(1000), 1);
  assert.equal(S.aisleStretch(0), 0);
  assert.equal(S.aisleStretch(undefined), 0);
});

test("a page of 20 films fills 4 rows of 5, the west unit first", () => {
  const films = Array.from({ length: 20 }, (_, i) => ({ movie_id: i + 1 }));
  const rows = S.aisleRows(films);
  assert.deepEqual(rows.map((r) => r.movies.length), [5, 5, 5, 5]);
  assert.equal(rows[0].movies[0].movie_id, 1);
  assert.equal(rows[1].movies[0].movie_id, 6);
  assert.equal(rows[2].movies[0].movie_id, 11);
  assert.equal(rows[3].movies[4].movie_id, 20);
  assert.deepEqual(S.aisleRows(films.slice(0, 7)).map((r) => r.movies.length), [5, 2, 0, 0]);
  assert.deepEqual(S.aisleRows(null).map((r) => r.movies.length), [0, 0, 0, 0]);
});

test("the boxes of the aisle face the middle of the aisle, read left to right and stay on the units", () => {
  [0, 1].forEach((stretch) => {
    for (let row = 0; row < 4; row++) {
      let last = null;
      for (let i = 0; i < 5; i++) {
        const slot = S.aisleSlot(row, i, stretch);
        // the west unit faces +x (ry 0), the east unit faces -x (ry PI)
        assert.equal(slot.ry, row < 2 ? 0 : Math.PI);
        assert.ok(row < 2 ? slot.x < S.AISLE.x : slot.x > S.AISLE.x);
        assert.ok(slot.z <= S.AISLE.zNear && slot.z >= S.AISLE.zFar, `inside the units (z ${slot.z})`);
        // left to right on the screen: -z on the west unit (you look -x), +z on the east unit (you look +x)
        if (last !== null) assert.ok(row < 2 ? slot.z < last : slot.z > last);
        last = slot.z;
      }
    }
  });
  assert.ok(S.aisleSlot(0, 0, 0).y > S.aisleSlot(1, 0, 0).y, "the upper row is above the lower one");
});

test("the two stretches do not overlap, and the camera stays on its stretch", () => {
  const near = S.aisleStrollRange(0);
  const far = S.aisleStrollRange(1);
  assert.ok(near.min > far.max, "the far stretch is further down the aisle");
  assert.ok(S.aisleSlot(0, 0, 0).z > S.aisleSlot(0, 4, 1).z);
  assert.ok(near.max - near.min > 0.5);
});

test("turning the camera: 0 faces the west unit, 1 the east unit, in between it looks down the aisle", () => {
  const west = S.aislePose(-3, 0);
  const east = S.aislePose(-3, 1);
  const middle = S.aislePose(-3, 0.5);
  assert.ok(west.look[0] < west.pos[0] && Math.abs(west.look[2] - west.pos[2]) < 1e-9);
  assert.ok(east.look[0] > east.pos[0] && Math.abs(east.look[2] - east.pos[2]) < 1e-9);
  assert.ok(middle.look[2] < middle.pos[2] && Math.abs(middle.look[0] - middle.pos[0]) < 1e-9);
  assert.equal(S.aislePose(-3, 7).look[0], east.look[0]); // kept inside 0..1
});

// ---------- the corner ----------

test("the corner shows 14 films at a time: two rows of 7 on the right wall, facing the middle", () => {
  const films = Array.from({ length: 30 }, (_, i) => ({ movie_id: i + 1 }));
  const first = S.pageSlice(films, 1, S.CORNER.pageSize);
  assert.equal(first.items.length, 14);
  assert.equal(first.pages, 3);
  assert.deepEqual(S.cornerRows(first.items).map((r) => r.movies.length), [7, 7]);
  assert.equal(S.pageSlice(films, 3, 14).items.length, 2);
  const slot = S.cornerSlot(0, 0);
  assert.equal(slot.ry, Math.PI);
  assert.ok(slot.x > S.CORNER.x);
  for (let i = 0; i < 7; i++) {
    const s = S.cornerSlot(1, i);
    assert.ok(s.z >= S.CORNER.backZ + 0.2 && s.z < S.AISLE.zFar, `on the wall behind the aisle (z ${s.z})`);
    if (i) assert.ok(s.z > S.cornerSlot(1, i - 1).z);
  }
});

test("paging keeps the page inside the range and an empty list has one empty page", () => {
  assert.deepEqual(S.pageSlice([], 5, 14), { items: [], page: 1, pages: 1 });
  assert.equal(S.pageSlice([1, 2, 3], 99, 2).page, 2);
  assert.equal(S.pageSlice([1, 2, 3], -4, 2).page, 1);
  assert.equal(S.pageSlice(null, 1, 14).pages, 1);
});

test("the corner turns between the back wall (card, chalkboard) and the right wall (films)", () => {
  const card = S.cornerPose(0);
  const films = S.cornerPose(1);
  assert.ok(card.look[2] < card.pos[2] && Math.abs(card.look[0] - card.pos[0]) < 1e-9);
  assert.ok(films.look[0] > films.pos[0] && Math.abs(films.look[2] - films.pos[2]) < 1e-9);
});

test("the corner and the aisle do not share floor: the aisle ends before the corner starts", () => {
  assert.ok(S.AISLE.zFar > S.CORNER.zFirst);
  assert.ok(S.CORNER.z < S.AISLE.zFar && S.CORNER.zCard < S.AISLE.zFar);
});

test("in the corner the camera stands where the aisle camera stands (same x, same height), in the middle of the films wall", () => {
  const first = S.cornerSlot(0, 0).z;
  const last = S.cornerSlot(0, S.CORNER.cols - 1).z;
  assert.ok(Math.abs(S.cornerPose(1).pos[2] - (first + last) / 2) < 0.01, "the 7 boxes are centred");
  assert.equal(S.CORNER.x, S.AISLE.x, "same distance to the shelf as in the aisle");
  assert.equal(S.CORNER.y, S.AISLE.y, "same height");
  assert.equal(S.cornerSlot(0, 0).x, S.aisleSlot(2, 0, 0).x, "the films stand where the east unit boxes stand");
  assert.equal(S.cornerSlot(0, 0).y, S.aisleSlot(2, 0, 0).y, "on the same two heights");
  assert.equal(S.cornerSlot(1, 0).y, S.aisleSlot(3, 0, 0).y);
});

test("looking at the card the camera stands further from the back wall, so the card and the chalkboard fit", () => {
  assert.equal(S.cornerPose(0).pos[2], S.CORNER.zCard);
  assert.ok(S.cornerPose(0).pos[2] > S.cornerPose(1).pos[2]);
  assert.ok(S.cornerPose(0.5).pos[2] < S.cornerPose(0).pos[2] && S.cornerPose(0.5).pos[2] > S.cornerPose(1).pos[2]);
  assert.ok(S.CORNER.zCard < S.AISLE.zFar, "still behind the end of the aisle");
});

// ---------- stickers ----------

test("the stickers of a box: TOP from the mean, Seen from your ratings, and your own rating in Your films", () => {
  const logic = require("../js/logic.js");
  const top = { movie_id: 1, mean_rating: 4.4, n_ratings: 900 };
  const plain = { movie_id: 2, mean_rating: 3.1, n_ratings: 900 };
  const ratings = logic.ratingsById([{ movie_id: 2, rating: 4 }]);
  assert.deepEqual(S.stickersFor(top, { logic, ratings }), { top: "4.4", tag: "" });
  assert.deepEqual(S.stickersFor(plain, { logic, ratings }), { top: "", tag: "Seen ★4" });
  assert.deepEqual(S.stickersFor({ ...plain, my_rating: 4.5 }, { logic, mine: true }), { top: "", tag: "4.5★" });
  assert.deepEqual(S.stickersFor(plain, { logic }), { top: "", tag: "" }); // a guest has no ratings
  assert.deepEqual(S.stickersFor(null, { logic }), { top: "", tag: "" });
  assert.deepEqual(S.stickersFor(top, {}), { top: "", tag: "" });
});

test("looking along the aisle: the yaw turns the look-at point round the camera", () => {
  const p = [0, 1, 0];
  const w = S.yawLook(p, 0, 3);
  const n = S.yawLook(p, Math.PI / 2, 3);
  assert.ok(Math.abs(w[0] + 3) < 1e-9 && Math.abs(w[2]) < 1e-9);
  assert.ok(Math.abs(n[2] + 3) < 1e-9 && Math.abs(n[0]) < 1e-9);
});

// ---------- the header of the 3D shop is ONE row ----------

test("every place has a short label for the header between 900 and 1200 px, and the full name stays the accessible name", () => {
  const member = S.navItems({ id: 1 });
  assert.deepEqual(member.map((i) => i.short), ["← Street", "Counter", "Shelf", "Catalogue", "Films"]);
  assert.deepEqual(S.navItems(null).map((i) => i.short), ["← Street", "Counter", "Shelf", "Catalogue"]);
  member.forEach((i) => assert.ok(i.short.length <= i.label.length, `${i.id}: short is not longer than the full label`));
  assert.equal(member[2].label, "Your shelf");
  assert.equal(member[4].label, "Your films");
  assert.equal(S.navItems(null)[2].label, "Popular shelf");
});

test("the css keeps the 3D header in one row: no wrapping, shorter labels and a smaller logo on narrower windows", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const css = fs.readFileSync(path.join(__dirname, "..", "styles", "components.css"), "utf8");
  const rule = (selector) => {
    const at = css.indexOf(`${selector} {`);
    assert.ok(at >= 0, `${selector} has a rule`);
    return css.slice(at, css.indexOf("}", at));
  };
  assert.match(rule(".site-header--3d .site-header__inner"), /flex-wrap:\s*nowrap/);
  assert.match(rule(".site-header--3d .site-nav"), /flex-wrap:\s*nowrap/);
  assert.match(rule(".site-header--3d .site-nav__link"), /white-space:\s*nowrap/);
  assert.match(rule(".site-header--3d .site-logo"), /white-space:\s*nowrap/);
  assert.match(rule(".site-header--3d .site-header__tools"), /flex:\s*none/);
  assert.doesNotMatch(css.slice(css.indexOf(".site-header--3d")), /flex-wrap:\s*wrap/, "nothing of the 3D header ever wraps");
  assert.match(css, /@media \(max-width: 1199\.98px\) \{\s*\.site-header--3d \.nav-long \{\s*display: none;/);
  assert.match(css, /\.site-header--3d \.nav-short \{\s*display: inline;/);
});

test("the bars over the scene are one row and the 3D footer is one slim line (css)", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const css = fs.readFileSync(path.join(__dirname, "..", "styles", "components.css"), "utf8");
  // every rule of a selector, in order (the later ones win)
  const rules = (selector) => {
    const found = [];
    let at = css.indexOf(`${selector} {`);
    while (at >= 0) {
      found.push(css.slice(at, css.indexOf("}", at)));
      at = css.indexOf(`${selector} {`, at + 1);
    }
    assert.ok(found.length, `${selector} has a rule`);
    return found;
  };
  const final = (selector, property) => {
    const values = rules(selector).flatMap((r) => [...r.matchAll(new RegExp(`${property}:\\s*([^;]+);`, "g"))].map((m) => m[1].trim()));
    return values[values.length - 1];
  };
  assert.equal(final(".shop-bar__row", "flex-wrap"), "nowrap", "the bar never wraps");
  assert.equal(final(".shop-bar__title", "text-overflow"), "ellipsis", "a long title is cut, not wrapped");
  assert.equal(final(".entry--3d .site-footer__inner", "flex-wrap"), "nowrap", "the footer is one line");
  assert.equal(final(".entry--3d .site-footer p", "white-space"), "nowrap");
  assert.match(css, /@media \(max-width: 1199\.98px\) \{\s*\.shop-bar \.bar-long \{\s*display: none;/, "short labels on narrower windows");
  // the TMDB statement is never one of the things that give way
  const hidden = [...css.matchAll(/\.entry--3d \.site-footer__(\w+) \{\s*display: none;/g)].map((m) => m[1]);
  assert.ok(hidden.length >= 2 && !hidden.includes("tmdb"), `hidden on narrow windows: ${hidden}`);
});
