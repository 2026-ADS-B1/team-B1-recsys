// Tests of the drawn decorations (js/rooms-deco.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../js/rooms-deco.js");

test("the same size and seed always draw the same cobweb", () => {
  assert.equal(D.cobwebPath(130, 7).d, D.cobwebPath(130, 7).d);
  assert.deepEqual(D.cobwebPath(96, 3), D.cobwebPath(96, 3));
});

test("another seed draws another cobweb", () => {
  assert.notEqual(D.cobwebPath(130, 7).d, D.cobwebPath(130, 8).d);
});

test("the cobweb has 7 radial threads from the top-right corner", () => {
  const web = D.cobwebPath(130, 7);
  assert.equal(web.radials.length, 7);
  web.radials.forEach((r) => {
    assert.equal(r.x1, 130);
    assert.equal(r.y1, 0);
    assert.ok(r.x2 <= 130 && r.y2 >= 0, "threads go down and to the left");
  });
  assert.equal((web.d.match(/L/g) || []).length, 7);
});

test("the cobweb has 5 rows of curves that sag towards the corner", () => {
  const web = D.cobwebPath(130, 7);
  assert.equal(web.rows.length, 5);
  const dist = (x, y) => Math.hypot(x - web.corner[0], y - web.corner[1]);
  web.rows.forEach((row) => {
    assert.equal(row.length, 6);
    row.forEach((c) => {
      const chordMiddle = dist((c.x1 + c.x2) / 2, (c.y1 + c.y2) / 2);
      assert.ok(dist(c.cx, c.cy) < chordMiddle, "the control point is nearer the corner than the middle of the chord");
    });
  });
  assert.equal((web.d.match(/Q/g) || []).length, 30);
});

test("the rows are less regular the further they are from the corner", () => {
  // Over many seeds, the radius of a point on an outer row varies more than on an inner row.
  const spread = (row) => {
    const values = [];
    for (let seed = 1; seed <= 60; seed += 1) {
      const j = D.cobwebPath(100, seed).junctions.find((x) => x.row === row && x.thread === 3);
      values.push(Math.hypot(j.x - 100, j.y) / row);
    }
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
  };
  assert.ok(spread(5) > spread(1));
});

test("the spider hangs from the lowest junction that fits in the header", () => {
  const web = D.cobwebPath(130, 31);
  const anchor = D.spiderAnchor(web, 22);
  assert.ok(anchor.y <= 22);
  assert.ok(anchor.thread > 0 && anchor.thread < 6, "a middle thread, not the edge ones");
  web.junctions
    .filter((j) => j.y <= 22 && j.thread > 0 && j.thread < 6)
    .forEach((j) => assert.ok(j.y <= anchor.y));
});

test("the cobweb SVG has stroke 0.7 and opacity 0.7", () => {
  const svg = D.cobwebSvg(96, 1, "#fff");
  assert.ok(svg.includes('stroke-width="0.7"') && svg.includes('opacity="0.7"'));
});

test("the spider hangs from a junction of the outer threads, 26px or more from the page edge and high enough to clear the drips", () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const web = D.cobwebPath(100, seed);
    const anchor = D.spiderAnchor(web, 24, { threads: [3, 4], minFromRight: 26 });
    assert.ok([3, 4].includes(anchor.thread), `seed ${seed}`);
    assert.ok(anchor.y <= 24, `seed ${seed}`);
    assert.ok(100 - anchor.x >= 26, `seed ${seed}: the spider box would be under 16px from the edge`);
    assert.ok(web.junctions.some((j) => j.x === anchor.x && j.y === anchor.y), "it is a real junction of the web");
  }
});
