// Tests of dark / light mode and the room choice (js/theme.js), and of the
// small inline script in the <head> of each page. Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const T = require("../js/theme.js");
const R = require("../js/rooms.js");

test("the saved choice wins over the system", () => {
  assert.equal(T.resolveMode({ saved: "light", systemPrefersDark: true }), "light");
  assert.equal(T.resolveMode({ saved: "dark", systemPrefersDark: false }), "dark");
});

test("without a saved choice the system decides", () => {
  assert.equal(T.resolveMode({ saved: null, systemPrefersDark: false }), "light");
  assert.equal(T.resolveMode({ saved: null, systemPrefersDark: true }), "dark");
});

test("without a saved choice or a system setting the page is dark", () => {
  assert.equal(T.resolveMode({ saved: null, systemPrefersDark: null }), "dark");
  assert.equal(T.resolveMode({}), "dark");
  assert.equal(T.resolveMode(), "dark");
});

test("a broken saved value is ignored", () => {
  assert.equal(T.resolveMode({ saved: "sepia", systemPrefersDark: false }), "light");
  assert.equal(T.resolveMode({ saved: "", systemPrefersDark: null }), "dark");
});

test("the theme button switches to the other mode and says so", () => {
  assert.equal(T.nextMode("dark"), "light");
  assert.equal(T.nextMode("light"), "dark");
  assert.equal(T.buttonLabel("dark"), "Switch to light mode");
  assert.equal(T.buttonLabel("light"), "Switch to dark mode");
});

test("?room= in the address is read for testing", () => {
  assert.equal(T.roomFromSearch("?room=cherry"), "cherry");
  assert.equal(T.roomFromSearch("?store=api&room=Linen"), "linen");
  assert.equal(T.roomFromSearch("?room="), null);
  assert.equal(T.roomFromSearch(""), null);
});

test("the room in the address wins over the saved room, and a not-ready one gives Walnut", () => {
  assert.equal(T.resolveRoomChoice({ search: "?room=cherry", saved: "ebony" }), "cherry");
  assert.equal(T.resolveRoomChoice({ search: "", saved: "ebony" }), "ebony");
  assert.equal(T.resolveRoomChoice({ search: "?room=haunted", saved: "ebony" }), "walnut");
  assert.equal(T.resolveRoomChoice({ search: "", saved: null }), "walnut");
});

test("a signed-in member gets the room of their card, a guest the saved room", () => {
  assert.equal(T.roomFor({ member: { card_style: "cherry" }, saved: "ebony" }), "cherry");
  assert.equal(T.roomFor({ member: null, saved: "ebony" }), "ebony");
  assert.equal(T.roomFor({}), "walnut");
});

test("a member whose room is not ready yet gets Walnut, not the saved room", () => {
  assert.equal(T.roomFor({ member: { card_style: "coquette" }, saved: "ebony" }), "walnut");
  assert.equal(T.roomFor({ member: { card_style: "disco" }, saved: "ebony" }), "walnut");
});

test("?room= in the address wins over the member's room, for testing", () => {
  assert.equal(T.roomFor({ search: "?room=linen", member: { card_style: "cherry" } }), "linen");
});

// ---------- the inline script in each page ----------

const WEB = path.join(__dirname, "..");
// profile.html only redirects to films.html: it has no colours and no CSS.
const pages = fs.readdirSync(WEB).filter((name) => name.endsWith(".html") && name !== "profile.html");

function inlineRooms(html) {
  const match = html.match(/var rooms = (\[[^\]]*\]);/);
  return match ? JSON.parse(match[1]) : null;
}

test("profile.html redirects to Your films and keeps ?store= and #edit-card", () => {
  const html = fs.readFileSync(path.join(WEB, "profile.html"), "utf8");
  assert.ok(html.includes('location.replace("films.html" + location.search + location.hash)'));
  assert.ok(!html.includes('rel="stylesheet"'));
});

test("every page sets the room and mode in <head>, before the stylesheets", () => {
  assert.ok(pages.length >= 2);
  pages.forEach((name) => {
    const html = fs.readFileSync(path.join(WEB, name), "utf8");
    const script = html.indexOf("var rooms = ");
    const firstCss = html.indexOf('rel="stylesheet"');
    assert.ok(script > 0, `${name} has no early theme script`);
    assert.ok(script < firstCss, `${name}: the theme script must come before the CSS`);
    assert.ok(html.includes(`"${T.MODE_KEY}"`) && html.includes(`"${T.ROOM_KEY}"`), name);
  });
});

test("the inline script of every page reads the member's room from Dídac's session", () => {
  pages.forEach((name) => {
    const html = fs.readFileSync(path.join(WEB, name), "utf8");
    assert.ok(html.includes('localStorage.getItem("recsys.session")'), name);
    assert.ok(html.includes("session.user.card_style"), name);
  });
});

test("the inline script of every page knows the same ready rooms as rooms.js", () => {
  pages.forEach((name) => {
    const html = fs.readFileSync(path.join(WEB, name), "utf8");
    assert.deepEqual(inlineRooms(html), R.readyIds(), name);
  });
});

test("the inline script of every page loads the CSS of the finished themed rooms, and only those", () => {
  const themedReady = R.ROOMS.filter((room) => room.ready && room.themed).map((room) => room.id);
  pages.forEach((name) => {
    const html = fs.readFileSync(path.join(WEB, name), "utf8");
    const match = html.match(/var themed = \[([^\]]*)\]/);
    assert.ok(match, `${name} has no themed room list`);
    const ids = Array.from(match[1].matchAll(/"([^"]+)"/g)).map((m) => m[1]);
    assert.deepEqual(ids, themedReady, name);
    assert.ok(html.includes("styles/rooms/"), name);
  });
});

test("every page loads js/rooms-deco.js (the cobweb of the Haunted room) after js/theme.js", () => {
  pages.forEach((name) => {
    const html = fs.readFileSync(path.join(WEB, name), "utf8");
    assert.ok(html.includes("js/rooms-deco.js"), name);
    assert.ok(html.indexOf("js/theme.js") < html.indexOf("js/rooms-deco.js"), name);
  });
});
