// Tests of the header and footer helpers (js/shell.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../js/shell.js");
const C = require("../js/config.js");

test("the header links are Your shelf, Catalogue and Your films, in that order", () => {
  const items = S.navItems(C.build(""), null);
  assert.deepEqual(
    items.map((i) => [i.label, i.href]),
    [
      ["Your shelf", "shelf.html"],
      ["Catalogue", "catalogue.html"],
      ["Your films", "films.html"],
    ]
  );
});

test("links to pages that do not exist yet are hidden", () => {
  const config = C.build("");
  config.pages.shelf = false;
  config.pages.films = false;
  const hidden = S.navItems(config, null).map((i) => [i.id, i.hidden]);
  assert.deepEqual(hidden, [
    ["shelf", true],
    ["catalogue", false],
    ["films", true],
  ]);

  config.pages.shelf = true;
  assert.equal(S.navItems(config, null)[0].hidden, false);
});

test("the Your shelf link is on by default (the shelf exists since PR05)", () => {
  assert.equal(S.navItems(C.build(""), null)[0].hidden, false);
});

test("only the link of the current page is active", () => {
  const items = S.navItems(C.build(""), "catalogue");
  assert.deepEqual(
    items.filter((i) => i.active).map((i) => i.id),
    ["catalogue"]
  );
  assert.equal(S.navItems(C.build(""), null).some((i) => i.active), false);
});

test("the logo goes to the home page until the shelf exists", () => {
  const config = C.build("");
  config.pages.shelf = false;
  assert.equal(S.logoHref(config), "index.html");
  config.pages.shelf = true;
  assert.equal(S.logoHref(config), "shelf.html");
  assert.equal(S.logoHref(C.build("")), "shelf.html");
});

test("the footer says which model is in use, with its version when there is one", () => {
  assert.equal(S.modelLabel({ model_name: "recommender", model_version: "3" }), "Model: recommender v3");
  assert.equal(S.modelLabel({ model_name: "popularity" }), "Model: popularity");
  assert.equal(S.modelLabel({}), "");
  assert.equal(S.modelLabel(null), "");
});

test("the active header link comes from data-active on the header, unknown values give none", () => {
  assert.equal(S.activeFrom("catalogue"), "catalogue");
  assert.equal(S.activeFrom(" Films "), "films");
  assert.equal(S.activeFrom(""), null);
  assert.equal(S.activeFrom(undefined), null);
  assert.equal(S.activeFrom("admin"), null);
});

test("at most 2 toasts: a new toast removes the oldest when 2 are on screen", () => {
  assert.equal(S.TOAST_MAX, 2);
  assert.deepEqual(S.toastsToDrop([], 2), []);
  assert.deepEqual(S.toastsToDrop(["a"], 2), []);
  assert.deepEqual(S.toastsToDrop(["a", "b"], 2), ["a"]);
  assert.deepEqual(S.toastsToDrop(["a", "b", "c"], 2), ["a", "b"]);
});

test("the member menu has Your films, Edit your card, Switch member and Sign out", () => {
  const config = C.build("");
  config.pages = { shelf: true, films: true, members: true };
  assert.deepEqual(
    S.memberMenuItems(config).map((i) => [i.label, i.hidden]),
    [
      ["Your films", false],
      ["Edit your card", false],
      ["Switch member", false],
      ["Sign out", false],
    ]
  );
  assert.equal(S.memberMenuItems(config)[3].action, "signout");
});

test("member menu links to pages that do not exist yet are hidden, Sign out never is", () => {
  const config = C.build("");
  config.pages = { shelf: true, films: false, members: false };
  const shown = S.memberMenuItems(config).filter((i) => !i.hidden).map((i) => i.id);
  assert.deepEqual(shown, ["signout"]);
});

test("Switch member goes to the counter, which is open by default since PR06", () => {
  const shown = S.memberMenuItems(C.build("")).filter((i) => !i.hidden);
  assert.deepEqual(shown.map((i) => i.id), ["films", "card", "switch", "signout"]);
  assert.equal(shown[2].href, "members.html");
});

test("Your films is open since PR09, and Edit your card opens its dialog there", () => {
  assert.equal(S.navItems(C.build(""), "films")[2].hidden, false);
  assert.equal(S.memberMenuItems(C.build(""))[1].href, "films.html#edit-card");
});

test("a guest sees Sign in and Become a member, both at the counter", () => {
  assert.deepEqual(
    S.guestActions(C.build("")).map((i) => [i.label, i.href, i.hidden]),
    [
      ["Sign in", "members.html#sign-in", false],
      ["Become a member", "members.html#join", false],
    ]
  );
});

test("the guest actions are hidden while the counter page does not exist", () => {
  const config = C.build("");
  config.pages = { shelf: true, members: false };
  assert.ok(S.guestActions(config).every((i) => i.hidden));
  assert.ok(S.guestActions(null).every((i) => i.hidden));
});

function fakeStorage(start) {
  const data = new Map(Object.entries(start || {}));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    has: (k) => data.has(k),
  };
}

test("a toast left by the previous page shows once on the next page", () => {
  const storage = fakeStorage({ [S.FLASH_KEY]: "Welcome back, Tiziano" });
  assert.equal(S.takeFlash(storage), "Welcome back, Tiziano");
  assert.equal(storage.has(S.FLASH_KEY), false);
  assert.equal(S.takeFlash(storage), "");
});

test("without a toast or with blocked storage there is no toast", () => {
  assert.equal(S.takeFlash(fakeStorage()), "");
  assert.equal(S.takeFlash(null), "");
  const broken = { getItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };
  assert.equal(S.takeFlash(broken), "");
});

test("the member chip shows the display name or the username, and a known avatar", () => {
  assert.deepEqual(S.chipOf({ display_name: "Carla", username: "carla", avatar: "tulip" }), { name: "Carla", avatar: "tulip" });
  assert.deepEqual(S.chipOf({ display_name: "", username: "lola_01", avatar: "dragon" }), { name: "lola_01", avatar: "popcorn" });
  assert.equal(S.chipOf(null), null);
});

test("the 2D / 3D button names the other view, like the sun / moon button", () => {
  assert.deepEqual(S.viewButtonInfo("2d"), { target: "3d", text: "3D", label: "Switch to the 3D shop" });
  assert.deepEqual(S.viewButtonInfo("3d"), { target: "2d", text: "2D", label: "Switch to the 2D pages" });
  assert.equal(S.viewButtonInfo(undefined).target, "3d");
});

test("the speaker button reads Music on/off and says if the music is on", () => {
  assert.deepEqual(S.musicButtonInfo(false, false), {
    label: "Music on/off",
    pressed: false,
    pulsing: false,
    title: "Turn the music on",
    text: "Music: off",
  });
  assert.equal(S.musicButtonInfo(true, false).pressed, true);
  assert.equal(S.musicButtonInfo(true, false).title, "Turn the music off");
});

test("the speaker pulses only when the browser blocked the sound", () => {
  assert.equal(S.musicButtonInfo(true, true).pulsing, true);
  assert.equal(S.musicButtonInfo(true, true).text, "Music: tap to start");
  assert.equal(S.musicButtonInfo(false, true).pulsing, false);
  assert.equal(S.musicButtonInfo(true, false).pulsing, false);
});
