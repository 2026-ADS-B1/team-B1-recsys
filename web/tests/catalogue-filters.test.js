// The order and the look of the catalogue filters (catalogue.html, js/street3d-aisle.js, styles/components.css).
// Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (...parts) => fs.readFileSync(path.join(__dirname, "..", ...parts), "utf8");
const html = read("catalogue.html");
const css = read("styles", "components.css");

test("the 2D filter bar is Search · Director · Genre · Decade · Sort", () => {
  const at = (id) => html.indexOf(`id="${id}"`);
  const order = ["search", "director", "genre-button", "decade", "order"].map(at);
  assert.ok(order.every((n) => n > 0), "all five are there");
  assert.deepEqual(order, order.slice().sort((a, b) => a - b), "in this order");
});

test("Genre has a label above, like the other filters, and its button says All genres", () => {
  assert.match(html, /<label for="genre-button">Genre<\/label>/);
  assert.match(html, /id="genre-button"[^>]*>All genres<\/button>/);
  assert.match(html, /<div class="field aisle-bar__genre">/);
});

test("the 3D aisle has the same order: Search · Director · Genre · Decade · Sort", () => {
  const src = read("js", "street3d-aisle.js");
  const line = src.split("\n").find((l) => l.includes("panel.append(field("));
  assert.ok(line, "the filters are appended in one place");
  const positions = ['"Search by title"', '"Director"', "genreField", '"Decade"', '"Sort"'].map((t) => line.indexOf(t));
  assert.ok(positions.every((n) => n > 0));
  assert.deepEqual(positions, positions.slice().sort((a, b) => a - b));
  assert.match(src, /el\("label", "", "Genre"\)/);
});

test("the genre dropdown opens above the floating Surprise me button and above the header", () => {
  const z = (selector) => {
    const at = css.indexOf(`${selector} {`);
    assert.ok(at >= 0, selector);
    return Number(css.slice(at, css.indexOf("}", at)).match(/z-index:\s*(\d+)/)[1]);
  };
  assert.ok(z(".genre-drop__panel") > z(".surprise"));
  assert.ok(z(".genre-drop__panel") > z(".site-header"));
  assert.ok(z(".genre-drop__panel") < z(".dvd-overlay"), "but under the DVD case");
});

test("the genre button looks like the selects: same height and text size", () => {
  const at = css.lastIndexOf("\n.genre-drop__button {"); // the rule at the top level, not the phone one
  const rule = css.slice(at, css.indexOf("}", at));
  assert.match(rule, /font-size:\s*1rem/);
  assert.match(rule, /padding:\s*10px 12px/);
  assert.match(css, /\.aisle-bar \.field select,\s*\.genre-drop__button \{[^}]*height: 44px;/, "the five filters are the same height");
  assert.match(css, /\.aisle3d__filters \.genre-drop__button \{\s*height: 44px;/, "and so are the ones of the 3D aisle");
});
