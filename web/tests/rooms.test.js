// Tests of the rooms (js/rooms.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const R = require("../js/rooms.js");

const FINISHED = ["walnut", "ebony", "cherry", "linen", "lavender", "coquette", "noir", "haunted", "punk", "cottage", "retro-platformer", "retro-maze"];

test("there are twelve rooms and all of them are ready", () => {
  assert.equal(R.ROOMS.length, 12);
  assert.deepEqual(R.readyIds(), FINISHED);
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

test("a themed room is not shown without the flag; an unknown one never is", () => {
  assert.equal(R.resolveRoom("haunted", { themedRooms: false }), "walnut");
  assert.equal(R.resolveRoom("mahogany", { themedRooms: true }), "walnut");
  assert.equal(R.resolveRoom("haunted", { themedRooms: true }), "haunted");
});

test("a finished themed room is shown only with the themed rooms flag", () => {
  assert.equal(R.resolveRoom("coquette", { themedRooms: true }), "coquette");
  assert.equal(R.resolveRoom("retro-maze", { themedRooms: true }), "retro-maze");
  assert.equal(R.resolveRoom("noir", { themedRooms: false }), "walnut");
});

test("the room selector shows the finished rooms when the flag is on, and no themed room when it is off", () => {
  assert.deepEqual(R.list({ themedRooms: true }).map((room) => room.id), FINISHED);
  assert.deepEqual(R.list({ themedRooms: false }).map((room) => room.id), FINISHED.slice(0, 5));
});

test("only a finished themed room has a CSS file in styles/rooms", () => {
  assert.equal(R.cssPath("coquette"), "styles/rooms/coquette.css");
  assert.equal(R.cssPath("retro-platformer"), "styles/rooms/retro-platformer.css");
  assert.equal(R.cssPath("walnut"), null);
  assert.equal(R.cssPath("haunted"), "styles/rooms/haunted.css");
  assert.equal(R.cssPath("nope"), null);
});

test("every themed room has its CSS file, and it is the only place with its fonts", () => {
  const fontsCss = fs.readFileSync(path.join(__dirname, "..", "styles", "fonts.css"), "utf8");
  R.ROOMS.filter((room) => room.ready && room.themed).forEach((room) => {
    const file = path.join(__dirname, "..", R.cssPath(room.id));
    assert.ok(fs.existsSync(file), `${room.id} has no ${R.cssPath(room.id)}`);
    ["logoFont", "titleFont"].forEach((key) => {
      if (["Shrikhand", "Special Elite"].includes(room[key])) return;
      assert.ok(!fontsCss.includes(`"${room[key]}"`), `${room[key]} must not be in fonts.css`);
      assert.ok(fs.readFileSync(file, "utf8").includes(`font-family: "${room[key]}"`), `${room.id} declares ${room[key]}`);
    });
  });
});

test("the room selector hides the themed rooms while the flag is off", () => {
  const ids = R.list({ includeNotReady: true, themedRooms: false }).map((room) => room.id);
  assert.deepEqual(ids, FINISHED.slice(0, 5));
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

// ---------- room decorations never clip or cover the header's menu ----------

// The rules of a CSS file as { selectors: [...], body } (comments removed, @media flattened).
function rulesOf(file) {
  const text = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  return text
    .split("}")
    .map((chunk) => {
      const open = chunk.lastIndexOf("{");
      if (open < 0) return null;
      const head = chunk.slice(0, open);
      const selector = head.slice(head.lastIndexOf("{") + 1).trim();
      return { selectors: selector.split(",").map((s) => s.trim()), body: chunk.slice(open + 1) };
    })
    .filter((rule) => rule && rule.selectors[0] && !rule.selectors[0].startsWith("@"));
}

const THEMED_FILES = R.ROOMS.filter((room) => room.themed).map((room) => ({
  room: room.id,
  file: path.join(__dirname, "..", "styles", "rooms", `${room.id}.css`),
}));

test("no room puts mask, clip-path, filter or overflow on the header itself (it would clip the member menu)", () => {
  THEMED_FILES.forEach(({ room, file }) => {
    rulesOf(file).forEach((rule) => {
      rule.selectors.forEach((selector) => {
        if (!/\.site-header$/.test(selector)) return;
        assert.ok(!/(^|[;\s])(-webkit-)?(mask|mask-image|clip-path|filter|backdrop-filter|overflow)\s*:/.test(rule.body),
          `${room}: "${selector}" must not clip: ${rule.body.trim().slice(0, 60)}`);
      });
    });
  });
});

test("the decorations of a room's header sit below the member menu, the sheet and the toasts", () => {
  const components = rulesOf(path.join(__dirname, "..", "styles", "components.css"));
  const zOf = (selector) => {
    const rule = components.find((r) => r.selectors.includes(selector));
    return Number((rule.body.match(/z-index:\s*(-?\d+)/) || [])[1]);
  };
  const menu = zOf(".member-menu");
  assert.ok(menu >= 20, "the member menu is above the header's own layers");
  assert.ok(zOf(".toast-region") > menu, "toasts are above the menu");
  THEMED_FILES.forEach(({ room, file }) => {
    rulesOf(file).forEach((rule) => {
      rule.selectors.forEach((selector) => {
        if (!/\.site-header(__inner)?::(before|after)$/.test(selector)) return;
        const z = (rule.body.match(/z-index:\s*(-?\d+)/) || [])[1];
        assert.ok(z === undefined || Number(z) < menu, `${room}: ${selector} has z-index ${z}, not below the member menu`);
      });
    });
  });
});
