// Tests of js/case-logic.js, the DVD case. Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../js/case-logic.js");

const close = (actual, expected, eps, message) =>
  assert.ok(Math.abs(actual - expected) < eps, `${message || ""} expected ~${expected}, got ${actual}`);

// ---------- caseSize: the shape never changes ----------

test("the case keeps the ratio of a real DVD case on every screen", () => {
  [
    [1280, 800],
    [1440, 900],
    [1024, 700],
    [800, 1200],
    [2560, 1440],
    [700, 500],
  ].forEach(([w, h]) => {
    const size = C.caseSize(w, h);
    close(size.width / size.height, 135 / 190, 1e-9, `${w}×${h}`);
  });
});

test("the open case is two halves of the same size as the closed case", () => {
  const size = C.caseSize(1280, 800);
  assert.equal(size.openWidth, 2 * size.width);
});

test("the open case fits on the screen with small margins for the close button and Turn over", () => {
  [
    [1280, 800],
    [1024, 700],
    [900, 1000],
    [1440, 900],
  ].forEach(([w, h]) => {
    const size = C.caseSize(w, h);
    assert.ok(size.openWidth <= w - 80, `${w}×${h} open width ${size.openWidth}`);
    assert.ok(size.height <= h - 96, `${w}×${h} height ${size.height}`);
  });
});

test("the case uses the screen: about 700 px high on a 1440 × 800 window", () => {
  const size = C.caseSize(1440, 800);
  assert.equal(size.height, 684);
  assert.equal(size.width, 486);
  assert.ok(size.height >= 800 - 96 - 38, "less than one size step under the room there is");
});

test("the case never shrinks under 240 px nor grows past 1140", () => {
  assert.equal(C.caseSize(300, 300).height, 266);
  assert.equal(C.caseSize(9000, 9000).height, 1140);
});

test("the case is always whole pixels wide and high", () => {
  [
    [1280, 800],
    [1366, 768],
    [1512, 982],
  ].forEach(([w, h]) => {
    const size = C.caseSize(w, h);
    assert.ok(Number.isInteger(size.width) && Number.isInteger(size.height), JSON.stringify(size));
  });
});

// ---------- discLabelFor ----------

test("the disc label is the poster when the film has one", () => {
  assert.deepEqual(C.discLabelFor({ title: "Heat", poster_url: "https://image.tmdb.org/heat.jpg" }), {
    kind: "poster",
    url: "https://image.tmdb.org/heat.jpg",
  });
});

test("without a poster the disc gets the printed label with title, year and genre colours", () => {
  const label = C.discLabelFor({ title: "Heat", year: 1995, genres: ["Action", "Crime"], poster_url: null });
  assert.equal(label.kind, "printed");
  assert.equal(label.title, "Heat");
  assert.equal(label.year, "1995");
  assert.deepEqual(label.colours, ["#c0392b", "#2c3e50"]);
});

test("an unsafe poster address is never used on the disc", () => {
  assert.equal(C.discLabelFor({ title: "X", poster_url: "javascript:alert(1)" }).kind, "printed");
  assert.equal(C.discLabelFor(null).title, "Unknown title");
});

// ---------- stats and histogram ----------

test("the number of ratings is said in words", () => {
  assert.equal(C.countText(0), "No ratings yet");
  assert.equal(C.countText(null), "No ratings yet");
  assert.equal(C.countText(1), "1 rating");
  assert.equal(C.countText(4213), "4,213 ratings");
  assert.equal(C.countText(68469), "68K ratings");
  assert.equal(C.countText(1200000), "1.2M ratings");
  assert.equal(C.countText(2000000), "2M ratings");
});

test("the average has one decimal and the stars are said in words", () => {
  const stats = C.ratingStats({ mean_rating: 4.26, n_ratings: 81482 });
  assert.equal(stats.mean, "4.3");
  assert.equal(stats.countText, "81K ratings");
  assert.equal(C.starText(4.5), "4.5 stars");
  assert.equal(C.starText(1), "1 star");
  assert.equal(C.starText(null), "Not rated");
});

test("the histogram gives ten bars from half a star to five, the tallest at full height", () => {
  const histogram = { "0.5": 0, "1.0": 10, "1.5": 0, "2.0": 20, "2.5": 0, "3.0": 30, "3.5": 0, "4.0": 40, "4.5": 0, "5.0": 0 };
  const stats = C.ratingStats({ mean_rating: 3, n_ratings: 100, rating_histogram: histogram });
  assert.equal(stats.bars.length, 10);
  assert.deepEqual(
    stats.bars.map((b) => b.value),
    [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]
  );
  assert.equal(stats.bars[7].height, 1);
  assert.equal(stats.bars[7].share, 40);
  assert.equal(stats.bars[1].height, 0.25);
  assert.equal(stats.summary, "Most ratings: 4 stars (40%).");
});

test("without a histogram (precomputed files) there are no bars, only the average and the count", () => {
  const stats = C.ratingStats({ mean_rating: 3.9, n_ratings: 68469, rating_histogram: null });
  assert.equal(stats.bars, null);
  assert.equal(stats.mean, "3.9");
  assert.equal(stats.countText, "68K ratings");
  assert.equal(C.ratingStats({ rating_histogram: { "4.0": 0 } }).bars, null, "an all-zero histogram draws nothing");
});

test("a film nobody rated has no average", () => {
  const stats = C.ratingStats({ mean_rating: null, n_ratings: 0 });
  assert.equal(stats.mean, null);
  assert.equal(stats.countText, "No ratings yet");
});

// ---------- your rating ----------

test("the arrow keys move the rating by half a star, between 0.5 and 5", () => {
  assert.equal(C.stepRating(null, "ArrowRight"), 0.5);
  assert.equal(C.stepRating(3, "ArrowRight"), 3.5);
  assert.equal(C.stepRating(3, "ArrowLeft"), 2.5);
  assert.equal(C.stepRating(5, "ArrowUp"), 5);
  assert.equal(C.stepRating(0.5, "ArrowDown"), 0.5);
  assert.equal(C.stepRating(3, "Home"), 0.5);
  assert.equal(C.stepRating(3, "End"), 5);
  assert.equal(C.stepRating(3, "Enter"), undefined);
});

test("the left half of a star gives a half star, the right half the whole star", () => {
  assert.equal(C.ratingFromPointer(0, 0.2), 0.5);
  assert.equal(C.ratingFromPointer(0, 0.8), 1);
  assert.equal(C.ratingFromPointer(3, 0.49), 3.5);
  assert.equal(C.ratingFromPointer(4, 0.9), 5);
  assert.equal(C.ratingFromPointer(9, 0.9), 5, "never past five stars");
});

test("each star is drawn full, half or empty", () => {
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => C.starFill(3.5, i)), ["full", "full", "full", "half", "empty"]);
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => C.starFill(null, i)), ["empty", "empty", "empty", "empty", "empty"]);
});

test("the toast says the rating and that the film leaves the shelf", () => {
  assert.equal(C.ratedToast(4), "Rated ★4 — it leaves your shelf");
  assert.equal(C.ratedToast(4.5), "Rated ★4.5 — it leaves your shelf");
});

// ---------- the motion of the case: closing is the opening reversed ----------

test("reduced motion plays the same motion a bit shorter, never zero", () => {
  const full = C.caseTiming(false);
  const calm = C.caseTiming(true);
  assert.equal(full.flight, 500);
  assert.equal(full.swing, 700);
  assert.equal(calm.flight, 350);
  assert.equal(calm.swing, 490);
  assert.ok(calm.rise > 0 && calm.riseScale > 1 && calm.riseScale < full.riseScale, "a softer disc rise");
  assert.equal(calm.swingEasing, full.swingEasing);
});

test("the flight starts exactly over the shelf slot and ends at the case's place", () => {
  const frames = C.flightFrames({ left: 100, top: 50, width: 81, height: 114 }, { left: 500, top: 100, width: 486, height: 684 });
  assert.equal(frames[0].transform, `translate(-400px, -50px) scale(${81 / 486}, ${114 / 684})`);
  assert.equal(frames[1].transform, "translate(0px, 0px) scale(1, 1)");
  assert.equal(frames[0].transformOrigin, "0 0");
});

test("the cover turns on its hinge only: no slide, no scale", () => {
  const frames = C.swingFrames(22);
  assert.deepEqual(frames.map((f) => f.transform), ["translateZ(12px) rotateY(0deg)", "translateZ(12px) rotateY(-180deg)"]);
  frames.forEach((f) => assert.doesNotMatch(f.transform, /translateX|translateY|scale/));
});

test("the open case slides half a case so the open spread stays centred", () => {
  const frames = C.spreadFrames(486, 22);
  assert.deepEqual(frames.map((f) => f.transform), ["translateX(0px) translateZ(-12px)", "translateX(243px) translateZ(-12px)"]);
});

test("closing plays the same keyframes as opening, backwards", () => {
  const open = C.swingFrames(22);
  const close = C.reversed(open);
  assert.deepEqual(close, [open[1], open[0]]);
  assert.deepEqual(C.reversed(close), open, "reversing twice gives the opening back");
  const flight = C.flightFrames({ left: 0, top: 0, width: 50, height: 70 }, { left: 10, top: 10, width: 100, height: 140 });
  assert.equal(C.reversed(flight)[0].transform, flight[1].transform);
  assert.equal(C.reversed(flight)[1].transform, flight[0].transform);
  assert.deepEqual(C.reversed([{ offset: 0.2, a: 1 }]), [{ offset: 0.8, a: 1 }]);
});

test("the reverse easing mirrors the forward one", () => {
  assert.equal(C.mirrorEasing("cubic-bezier(0.4, 0.1, 0.25, 1)"), "cubic-bezier(0.75, 0, 0.6, 0.9)");
  assert.equal(C.mirrorEasing(C.mirrorEasing("cubic-bezier(0.2, 0.7, 0.3, 1)")), "cubic-bezier(0.2, 0.7, 0.3, 1)");
  assert.equal(C.mirrorEasing("ease-in"), "ease-out");
  assert.equal(C.mirrorEasing("linear"), "linear");
});

// ---------- the shelf box and the case in the hand are the same box ----------

test("the case is 10 % as thick as it is wide, like the box on the shelf", () => {
  const size = C.caseSize(1440, 800);
  close(size.depth / size.width, C.DEPTH_RATIO, 0.001);
});

test("the pose of a shelf box is read from its transform: turn and lift", () => {
  const rad = (-14 * Math.PI) / 180;
  const rest = `matrix3d(${Math.cos(rad)}, 0, ${-Math.sin(rad)}, 0, 0, 1, 0, 0, ${Math.sin(rad)}, 0, ${Math.cos(rad)}, 0, 0, 0, 0, 1)`;
  assert.deepEqual(C.poseFromMatrix(rest), { rotY: -14, lift: 0 });
  const h = (-6 * Math.PI) / 180;
  const hover = `matrix3d(${Math.cos(h)}, 0, ${-Math.sin(h)}, 0, 0, 1, 0, 0, ${Math.sin(h)}, 0, ${Math.cos(h)}, 0, 0, -6, 0, 1)`;
  assert.deepEqual(C.poseFromMatrix(hover), { rotY: -6, lift: -6 });
  assert.deepEqual(C.poseFromMatrix("none"), { rotY: -14, lift: 0 });
  assert.deepEqual(C.poseFromMatrix(undefined), { rotY: -14, lift: 0 });
});

test("the flight turns from the shelf pose to the front, and lands at the shelf pose", () => {
  const frames = C.poseFrames({ rotY: -6, lift: -6 }, 3);
  assert.equal(frames[0].transform, "translateY(-18px) rotateX(0deg) rotateY(-6deg)");
  assert.equal(frames[1].transform, "translateY(0px) rotateX(0deg) rotateY(0deg)");
  const landing = C.reversed(C.poseFrames(C.SHELF_REST, 1));
  assert.equal(landing[1].transform, "translateY(0px) rotateX(0deg) rotateY(-14deg)");
});

test("Delete and Backspace on the stars clear the rating", () => {
  assert.equal(C.stepRating(4, "Delete"), null);
  assert.equal(C.stepRating(null, "Backspace"), null);
});

test("the value next to the stars is short", () => {
  assert.equal(C.valueText(4.5), "4.5★");
  assert.equal(C.valueText(null), "Not rated");
});

test("I've seen it turns into the rating once the film is rated", () => {
  assert.equal(C.seenText(null), "I've seen it");
  assert.equal(C.seenText(4), "Seen ★4");
  assert.equal(C.SEEN_HINT, "How was it? Rate it so we stop suggesting it.");
});
