// Tests of the floor plan: every walk of the camera stays on the open floor (js/street-logic.js), the New members
// corner, and the plaques that must never overflow. Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../js/street-logic.js");
const Shelf = require("../js/shelf-logic.js");

const PLACES = ["street", "counter", "shelf", "aisle", "corner", "welcome"];
const pairs = [];
PLACES.forEach((a) => PLACES.forEach((b) => a !== b && pairs.push([a, b])));

test("every waypoint of the floor plan is on open floor, not in a wall", () => {
  Object.entries(S.NAV_NODES).forEach(([id, point]) => {
    assert.ok(S.navStands(point), `${id} is inside a wall`);
  });
});

test("every walk between every pair of places stays out of the walls", () => {
  pairs.forEach(([from, to]) => {
    [false, true].forEach((fromWindow) => {
      if (fromWindow && from !== "street") return;
      const path = S.navPath(from, to, { fromWindow });
      assert.ok(path.length >= 2, `${from} -> ${to} has a way`);
      assert.equal(path[path.length - 1], to);
      for (let i = 1; i < path.length; i += 1) {
        const a = S.NAV_NODES[path[i - 1]];
        const b = S.NAV_NODES[path[i]];
        assert.equal(S.navBlocked(a, b), false, `${from} -> ${to}${fromWindow ? " (from the window)" : ""}: ${path[i - 1]} -> ${path[i]} goes through a wall`);
      }
    });
  });
});

test("every edge of the floor plan is clear, and the walls really block", () => {
  S.NAV_EDGES.forEach(([a, b]) => {
    assert.ok(S.NAV_NODES[a] && S.NAV_NODES[b], `${a} - ${b} are waypoints`);
    assert.equal(S.navBlocked(S.NAV_NODES[a], S.NAV_NODES[b]), false, `${a} - ${b}`);
  });
  // the straight line from the hall to the aisle goes through the west unit, from the door to the corner through the aisle
  assert.equal(S.navBlocked([0.1, 1.68, -3.2], [3.46, 1.7, -3.2]), true);
  assert.equal(S.navBlocked([0.1, 1.68, -3.2], [3.46, 1.7, -7.2]), true);
  // the old bug: the straight way from the counter to the door side of the right wall crosses the aisle units
  assert.equal(S.navBlocked([0, 1.7, -4.5], [5.0, 1.7, -3.0]), true);
  // through the front wall except at the door
  assert.equal(S.navBlocked([0, 1.7, 1.2], [0, 1.7, -0.8]), false);
  assert.equal(S.navBlocked([2, 1.7, 1.2], [2, 1.7, -0.8]), true);
  // over the desk the camera is high enough
  assert.equal(S.navBlocked([0, 2.4, -5.0], [0, 3.35, -7.0]), false);
  assert.equal(S.navBlocked([0, 1.7, -5.0], [0, 1.7, -7.0]), true);
});

test("a walk is the shortest way along the plan and the same place has no walk", () => {
  assert.deepEqual(S.navPath("shelf", "shelf"), []);
  assert.deepEqual(S.navPath("street", "welcome"), ["street", "door1", "door2", "door3", "hall", "shelfIn", "welcome"]);
  assert.deepEqual(S.navPath("street", "welcome", { fromWindow: true }), ["window1", "door2", "door3", "hall", "shelfIn", "welcome"]);
  assert.deepEqual(S.navPath("aisle", "corner"), ["aisle", "tail1", "tail2", "corner"]);
  assert.deepEqual(S.navPath("corner", "aisle"), ["corner", "tail2", "tail1", "aisle"]);
  // the shelf and the New members corner are neighbours: no detour to the door
  assert.deepEqual(S.navPath("shelf", "welcome"), ["shelf", "shelfIn", "welcome"]);
  assert.deepEqual(S.navPath("counter", "welcome").slice(0, 2), ["counter", "deskTop"]);
});

test("the New members corner is a place: a page, a door rule and a 3D address", () => {
  assert.equal(S.placeOfState("welcome"), "welcome");
  assert.equal(S.shopHref("welcome", "?store=mock"), "index.html?shop=welcome&store=mock");
  assert.equal(S.twoDHref("welcome", ""), "onboarding.html");
  assert.deepEqual(S.routeSteps("shelf", "welcome"), { steps: ["out:shelf", "hall", "in:welcome"], doors: null });
  assert.equal(S.routeSteps("street", "welcome").doors, "open");
  assert.equal(S.routeSteps("welcome", "street").doors, "close");
  assert.equal(S.routeSteps("welcome", "shelf").doors, null); // no door crossed: no door bell
  assert.equal(S.routeSteps("counter", "welcome").doors, null);
});

// The room the bars and the footer take, in px: the bar with its note reaches about 170 px from the top, the footer is 26 px.
const BARS = 170;
const FOOTER = 26;
const WINDOWS = [[1440, 900], [1280, 800], [1100, 700], [1920, 1080], [1280, 600], [1100, 560], [900, 640]];

test("the New members corner shows the whole board and both shelf rows with margins, in every window size", () => {
  WINDOWS.forEach(([w, h]) => {
    const { view, pos } = S.welcomeView(w, h);
    const name = `${w}x${h}`;
    assert.ok(view.boardTop >= BARS + 10, `${name}: the top of the board is ${Math.round(view.boardTop)} px down, under the bar and its note`);
    assert.ok(h - view.boxBottom >= FOOTER + 20, `${name}: the lowest boxes end ${Math.round(h - view.boxBottom)} px above the bottom, over the footer`);
    assert.ok(view.left >= 24 && w - view.right >= 24, `${name}: the unit is inside the window`);
    assert.ok(view.boardTop < view.boxBottom);
    assert.ok(pos[2] > S.WELCOME.wallZ + 2, `${name}: not inside the wall`);
  });
});

test("the corner camera is closer than before where the window allows it, and the old one was under the bar in small windows", () => {
  // before: the camera stood 4.03 m from the wall (looking at 1.95 m high) with the same lens
  const W = S.WELCOME;
  const oldPos = [W.x, W.y, W.wallZ + 4.03];
  const oldLook = [W.x, 1.95, W.wallZ];
  const boxPx = (pos, look, w, h) => {
    const low = S.projectPoint(pos, look, 46, w, h, [W.x, W.rowY[1], W.wallZ + 0.32]);
    const high = S.projectPoint(pos, look, 46, w, h, [W.x, W.rowY[1] + 0.34, W.wallZ + 0.32]);
    return low.y - high.y;
  };
  const boardTopPx = (pos, look, w, h) => S.projectPoint(pos, look, 46, w, h, [W.x, W.boardY + W.boardH / 2 + 0.07, W.wallZ + 0.07]).y;
  [[1440, 900], [1280, 800]].forEach(([w, h]) => {
    const now = S.welcomeView(w, h);
    assert.ok(now.distance < 4.03, `${w}x${h}: closer than 4.03 m (${now.distance.toFixed(2)})`);
    assert.ok(boxPx(now.pos, now.look, w, h) > boxPx(oldPos, oldLook, w, h) * 1.1, `${w}x${h}: the boxes are at least 10% bigger`);
  });
  // measured, in px: the DVD box (0.34 m high) in the lower row
  assert.ok(S.welcomeView(1440, 900).view.boxHeight >= 110);
  assert.ok(S.welcomeView(1280, 800).view.boxHeight >= 95);
  assert.ok(S.welcomeView(1100, 700).view.boxHeight >= 78);
  // in a 1100 x 700 window the old camera put the board under the bar and its note (170 px): the margins win over zoom there
  assert.ok(boardTopPx(oldPos, oldLook, 1100, 700) < BARS);
  assert.ok(boardTopPx(S.welcomeView(1100, 700).pos, S.welcomeView(1100, 700).look, 1100, 700) > BARS + 20);
});

test("a short window makes the corner camera stand further back, never over the margins", () => {
  assert.ok(S.welcomeView(1280, 600).distance > S.welcomeView(1280, 800).distance);
  assert.ok(S.welcomeView(1280, 800).distance > S.welcomeView(1440, 900).distance);
  assert.deepEqual(S.welcomeView(1280, 800), S.welcomeView(1280, 800));
});

test("the corner camera is on open floor and the way there is clear, for every window size", () => {
  WINDOWS.forEach(([w, h]) => {
    const pos = S.welcomePose(w, h).pos;
    assert.ok(S.navStands(pos), `${w}x${h} stands in a wall`);
    assert.equal(S.navBlocked(S.NAV_NODES.shelfIn, pos), false, `${w}x${h}: shelfIn -> corner`);
  });
});

test("the projection puts the point you look at in the middle of the window", () => {
  const p = S.projectPoint([0, 1.7, 0], [0, 1.7, -5], 46, 1000, 600, [0, 1.7, -5]);
  assert.ok(Math.abs(p.x - 500) < 1e-6 && Math.abs(p.y - 300) < 1e-6);
  const above = S.projectPoint([0, 1.7, 0], [0, 1.7, -5], 46, 1000, 600, [0, 2.7, -5]);
  assert.ok(above.y < 300, "higher in the world is higher on the screen");
  const right = S.projectPoint([0, 1.7, 0], [0, 1.7, -5], 46, 1000, 600, [1, 1.7, -5]);
  assert.ok(right.x > 500, "to the right in the world is to the right on the screen");
});

test("the tasting shelf has 12 places in two rows, facing the room", () => {
  const rows = S.welcomeRows(Array.from({ length: 14 }, (_, i) => ({ movie_id: i })));
  assert.deepEqual(rows.map((r) => r.movies.length), [6, 6]);
  assert.deepEqual(S.welcomeRows(undefined).map((r) => r.movies.length), [0, 0]);
  const first = S.welcomeSlot(0, 0);
  const last = S.welcomeSlot(0, 5);
  assert.ok(last.x > first.x, "the viewer's right is +x");
  assert.ok(first.y > S.welcomeSlot(1, 0).y, "row 0 is the upper one");
  assert.ok(Math.abs((first.x + last.x) / 2 - S.WELCOME.x) < 1e-9, "centred on the unit");
  assert.ok(Math.abs(first.ry + Math.PI / 2) < 1e-9, "facing +z");
});

// ---------- plaques ----------

// a rough width of text at a font size: what measureText gives, near enough for the rule
const measure = (px, text) => text.length * px * 0.5;

test("a plaque text that fits is left as it is", () => {
  assert.deepEqual(S.fitPlaqueText("Popular tonight", measure, 400, 22, 11), { text: "Popular tonight", size: 22 });
});

test("a long plaque text gets smaller, then is cut with an ellipsis, and never overflows", () => {
  const long = "Popular tonight — your picks will appear as you rate";
  [200, 300, 400, 488].forEach((width) => {
    const fit = S.fitPlaqueText(long, measure, width, 22, 11);
    assert.ok(measure(fit.size, fit.text) <= width, `fits in ${width}`);
    assert.ok(fit.size >= 11);
  });
  const small = S.fitPlaqueText(long, measure, 250, 22, 11);
  assert.equal(small.size, 11);
  assert.ok(small.text.endsWith("…") && small.text.length < long.length);
  assert.equal(S.fitPlaqueText("", measure, 100, 22, 11).text, "");
  assert.equal(S.fitPlaqueText(undefined, measure, 100, 22, 11).text, "");
});

test("every plaque of the shelf fits its plaque (the longest title included)", () => {
  // the plaque is 0.95 m wide; the texture is 512 px wide and 40 px high, the text is at most 56% of that height
  const width = 512 - 24;
  const size = Math.round(40 * 0.56);
  const titles = [...Object.values(Shelf.TITLES), `More: ${Shelf.TITLES.picks}`, `More: ${Shelf.TITLES.popular}`];
  titles.forEach((title) => {
    const fit = S.fitPlaqueText(title, measure, width, size, Math.round(size * 0.5));
    assert.ok(measure(fit.size, fit.text) <= width, title);
  });
});

test("the plaque only says the short title; the explanation is for the bar", () => {
  const member = { display_name: "Carla", n_ratings: 3, onboarding_target: 10 };
  const titles = Shelf.shelfTitles({ member, likedCount: 4 });
  assert.equal(titles.picks, "Popular tonight");
  assert.equal(titles.note, Shelf.POPULAR_NOTE);
  assert.ok(Shelf.POPULAR_NOTE.length > 20);
  const shelves = Shelf.shelvesFor({ recommendations: [{ movie_id: 1, title: "A (2000)", genres: [], source: "popular" }] }, member);
  assert.equal(shelves[0].title, "Popular tonight");
  Object.values(Shelf.TITLES).forEach((title) => assert.ok(title.length <= 22, `${title} is short`));
});

test("the corner camera is measured for the same lens the 3D shop uses", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const source = fs.readFileSync(path.join(__dirname, "..", "js", "street3d.js"), "utf8");
  const fov = /const FOV = \{ street: (\d+)/.exec(source);
  assert.ok(fov, "FOV.street is in js/street3d.js");
  assert.equal(Number(fov[1]), S.WELCOME_VIEW.fov);
});
