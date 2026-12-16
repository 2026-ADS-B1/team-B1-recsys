// Tests of the rooms (js/rooms.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../js/rooms.js");

test("there are twelve rooms and five of them are ready", () => {
  assert.equal(R.ROOMS.length, 12);
  assert.deepEqual(R.readyIds(), ["walnut", "ebony", "cherry", "linen", "lavender"]);
});

test("every room has a name, a logo font and a title font", () => {
  R.ROOMS.forEach((room) => {
    assert.ok(room.name, room.id);
    assert.ok(room.logoFont, room.id);
    assert.ok(room.titleFont, room.id);
    assert.equal(typeof room.ready, "boolean");
    assert.equal(typeof room.themed, "boolean");
  });
});

test("a ready room is shown as it is, whatever the capital letters or spaces", () => {
  assert.equal(R.resolveRoom("cherry"), "cherry");
  assert.equal(R.resolveRoom("Ebony"), "ebony");
  assert.equal(R.resolveRoom("  lavender "), "lavender");
});

test("an unknown, empty or missing room falls back to Walnut", () => {
  assert.equal(R.resolveRoom("mahogany"), "walnut");
  assert.equal(R.resolveRoom(""), "walnut");
  assert.equal(R.resolveRoom(null), "walnut");
  assert.equal(R.resolveRoom(undefined), "walnut");
});

test("a room that is not ready yet falls back to Walnut, even with the themed rooms flag on", () => {
  assert.equal(R.resolveRoom("haunted"), "walnut");
  assert.equal(R.resolveRoom("haunted", { themedRooms: true }), "walnut");
});

test("the room selector shows only the ready rooms by default", () => {
  const ids = R.list().map((room) => room.id);
  assert.deepEqual(ids, ["walnut", "ebony", "cherry", "linen", "lavender"]);
});

test("the room selector hides the themed rooms while the flag is off", () => {
  const ids = R.list({ includeNotReady: true, themedRooms: false }).map((room) => room.id);
  assert.deepEqual(ids, ["walnut", "ebony", "cherry", "linen", "lavender"]);
});

test("with the flag on and not-ready rooms asked for, all twelve rooms are listed", () => {
  assert.equal(R.list({ includeNotReady: true, themedRooms: true }).length, 12);
});

test("the display name of a room, and Walnut for an unknown one", () => {
  assert.equal(R.displayName("linen"), "Linen");
  assert.equal(R.displayName("retro-maze"), "Retro · Maze");
  assert.equal(R.displayName("nope"), "Walnut");
});

// ---------- the colours of the ready rooms in styles/tokens.css ----------

const fs = require("node:fs");
const path = require("node:path");
const css = fs.readFileSync(path.join(__dirname, "..", "styles", "tokens.css"), "utf8");

const TOKENS = ["bg", "surface", "header", "text", "muted", "logo", "accent", "stripe", "stripe-text",
  "sticker", "sticker-text", "border", "header-text", "header-logo", "header-rule", "accent-text",
  "button-bg", "button-text", "focus", "danger-text", "ok-text"];

function tokensOf(room, mode) {
  const start = css.indexOf(`[data-room="${room}"][data-mode="${mode}"] {`);
  if (start < 0) return null;
  const body = css.slice(start, css.indexOf("}", start));
  const tokens = {};
  for (const [, name, value] of body.matchAll(/--([a-z-]+):\s*([^;]+);/g)) tokens[name] = value.trim();
  return tokens;
}

// WCAG contrast ratio of two #rgb / #rrggbb colours.
function contrast(a, b) {
  const lum = (hex) => {
    let h = hex.replace("#", "");
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    const [r, g, bl] = [0, 2, 4].map((i) => {
      const v = parseInt(h.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

test("every ready room has a dark and a light block with all the tokens", () => {
  R.readyIds().forEach((room) => {
    ["dark", "light"].forEach((mode) => {
      const tokens = tokensOf(room, mode);
      assert.ok(tokens, `${room} ${mode} is missing in tokens.css`);
      TOKENS.forEach((name) => assert.ok(tokens[name], `${room} ${mode} has no --${name}`));
    });
  });
});

test("the MEMBER stripe of the card passes AA (4.5:1) in every ready room and mode", () => {
  R.readyIds().forEach((room) => {
    ["dark", "light"].forEach((mode) => {
      const t = tokensOf(room, mode);
      const ratio = contrast(t["stripe-text"], t.stripe);
      assert.ok(ratio >= 4.5, `${room} ${mode}: --stripe-text on --stripe is ${ratio.toFixed(2)}:1`);
    });
  });
});

test("the TOP sticker text passes AA (4.5:1) in every ready room and mode", () => {
  R.readyIds().forEach((room) => {
    ["dark", "light"].forEach((mode) => {
      const t = tokensOf(room, mode);
      const ratio = contrast(t["sticker-text"], t.sticker);
      assert.ok(ratio >= 4.5, `${room} ${mode}: --sticker-text on --sticker is ${ratio.toFixed(2)}:1`);
    });
  });
});

test("text, muted text and buttons pass AA (4.5:1) in every ready room and mode", () => {
  R.readyIds().forEach((room) => {
    ["dark", "light"].forEach((mode) => {
      const t = tokensOf(room, mode);
      const pairs = [
        ["text", "bg"], ["text", "surface"], ["muted", "bg"], ["muted", "surface"],
        ["accent-text", "bg"], ["accent-text", "surface"], ["button-text", "button-bg"],
        ["header-text", "header"],
      ];
      pairs.forEach(([fg, bg]) => {
        const ratio = contrast(t[fg], t[bg]);
        assert.ok(ratio >= 4.5, `${room} ${mode}: --${fg} on --${bg} is ${ratio.toFixed(2)}:1`);
      });
      assert.ok(contrast(t["header-logo"], t.header) >= 3, `${room} ${mode}: logo on the header`);
    });
  });
});
