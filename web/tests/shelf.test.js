// Tests of Your shelf without HTML (js/shelf-logic.js, js/surprise.js and the TOP
// sticker rule in js/logic.js). Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../js/logic.js");
const Shelf = require("../js/shelf-logic.js");
const Surprise = require("../js/surprise.js");

const CARLA = { id: 2, display_name: "Carla", username: "carla", n_ratings: 10, onboarding_target: 10 };

function answer(count) {
  const recommendations = [];
  for (let i = 1; i <= count; i += 1) {
    recommendations.push({
      rank: i,
      movie_id: 100 + i,
      title: `Film ${i} (199${i % 10})`,
      genres: ["Drama"],
      score: 1 / i,
      poster_url: null,
      source: "personal",
      because: null,
    });
  }
  return { model_name: "recommender", model_version: "2", recommendations };
}

// ---------- TOP sticker ----------

test("a film gets the TOP sticker with a mean of 4.2 or more from 50 ratings or more", () => {
  assert.equal(L.hasTopSticker({ mean_rating: 4.2, n_ratings: 50 }), true);
  assert.equal(L.hasTopSticker({ mean_rating: 4.6, n_ratings: 80000 }), true);
});

test("a film with a lower mean or too few ratings gets no TOP sticker", () => {
  assert.equal(L.hasTopSticker({ mean_rating: 4.19, n_ratings: 5000 }), false);
  assert.equal(L.hasTopSticker({ mean_rating: 4.9, n_ratings: 49 }), false);
});

test("a film without mean_rating or n_ratings (like POST /recommend today) gets no TOP sticker", () => {
  assert.equal(L.hasTopSticker({ title: "Heat" }), false);
  assert.equal(L.hasTopSticker({ mean_rating: null, n_ratings: 100 }), false);
  assert.equal(L.hasTopSticker({ mean_rating: "4.5", n_ratings: "100" }), false);
  assert.equal(L.hasTopSticker(null), false);
});

test("the sticker shows the mean with one decimal", () => {
  assert.equal(L.stickerText({ mean_rating: 4.36 }), "4.4");
  assert.equal(L.stickerText({}), "");
});

// ---------- the request ----------

test("the shelf asks for 20 films with no filter", () => {
  assert.deepEqual(Shelf.shelfRequest({}), { n: 20 });
  assert.deepEqual(Shelf.shelfRequest(), { n: 20 });
});

test("the shelf sends the mood or the genre that is chosen", () => {
  assert.deepEqual(Shelf.shelfRequest({ mood: "relaxed" }), { n: 20, mood: "relaxed" });
  assert.deepEqual(Shelf.shelfRequest({ genre: "Comedy" }), { n: 20, genre: "Comedy" });
});

test("the shelf never sends a mood and a genre together", () => {
  const body = Shelf.shelfRequest({ mood: "scary", genre: "Comedy" });
  assert.deepEqual(body, { n: 20, mood: "scary" });
});

test("a member and a guest send the same request: the store adds the member's ratings", () => {
  assert.deepEqual(
    Shelf.shelfRequest({ member: CARLA, genre: "Drama" }),
    Shelf.shelfRequest({ member: null, genre: "Drama" })
  );
});

// ---------- filters ----------

test("choosing a mood clears the genre, and choosing a genre clears the mood", () => {
  assert.deepEqual(Shelf.chooseFilter({ mood: "", genre: "Comedy" }, "mood", "relaxed"), { mood: "relaxed", genre: "" });
  assert.deepEqual(Shelf.chooseFilter({ mood: "relaxed", genre: "" }, "genre", "Horror"), { mood: "", genre: "Horror" });
});

test("choosing the active mood again turns it off", () => {
  assert.deepEqual(Shelf.chooseFilter({ mood: "relaxed", genre: "" }, "mood", "relaxed"), { mood: "", genre: "" });
});

test("All genres and the chip × clear the filter", () => {
  assert.deepEqual(Shelf.chooseFilter({ mood: "", genre: "Comedy" }, "genre", ""), { mood: "", genre: "" });
  assert.deepEqual(Shelf.chooseFilter({ mood: "scary", genre: "" }, "none", ""), { mood: "", genre: "" });
});

test("the active filter chip says Mood: or Genre:, and nothing without a filter", () => {
  assert.equal(Shelf.filterChipText({ mood: "relaxed" }), "Mood: relaxed");
  assert.equal(Shelf.filterChipText({ genre: "Sci-Fi" }), "Genre: Sci-Fi");
  assert.equal(Shelf.filterChipText({}), "");
});

test("the mood pills follow our order and keep any new mood of the API", () => {
  const data = { moods: { scary: [], relaxed: [], cosy: [], thoughtful: [] } };
  assert.deepEqual(Shelf.moodList(data), ["relaxed", "scary", "thoughtful", "cosy"]);
});

test("without an answer of GET /moods the 6 known moods are shown", () => {
  assert.deepEqual(Shelf.moodList(null), ["relaxed", "adventurous", "romantic", "thrilling", "scary", "thoughtful"]);
});

// ---------- shelves ----------

test("a member gets 10 staff picks and 10 more films to look at", () => {
  const shelves = Shelf.shelvesFor(answer(20), CARLA);
  assert.deepEqual(
    shelves.map((s) => [s.id, s.title, s.movies.length]),
    [
      ["picks", "Staff picks for you", 10],
      ["more", "Also worth a look", 10],
    ]
  );
  assert.equal(shelves[0].movies[0].movie_id, 101);
  assert.equal(shelves[1].movies[0].movie_id, 111);
});

test("a guest gets one shelf, Popular tonight, with all 20 films", () => {
  const shelves = Shelf.shelvesFor(answer(20), null);
  assert.deepEqual(shelves.map((s) => [s.id, s.title, s.movies.length]), [["popular", "Popular tonight", 20]]);
});

test("a short answer leaves out the empty shelf", () => {
  const shelves = Shelf.shelvesFor(answer(5), CARLA);
  assert.deepEqual(shelves.map((s) => [s.id, s.movies.length]), [["picks", 5]]);
  assert.deepEqual(Shelf.shelvesFor({ recommendations: [] }, CARLA), []);
  assert.deepEqual(Shelf.shelvesFor(null, null), []);
});

test("a film of the shelf has a clean title, the year, a safe poster and the because note", () => {
  const movie = Shelf.toShelfMovie({
    rank: 1,
    movie_id: 1,
    title: "Toy Story (1995)",
    genres: ["Animation"],
    poster_url: "javascript:alert(1)",
    source: "personal",
    because: { movie_id: 3114, title: "Toy Story 2 (1999)" },
  });
  assert.equal(movie.title, "Toy Story");
  assert.equal(movie.year, 1995);
  assert.equal(movie.poster_url, null);
  assert.deepEqual(movie.because, { movie_id: 3114, title: "Toy Story 2" });
  assert.equal(movie.mean_rating, null);
  assert.equal(L.hasTopSticker(movie), false);
});

test("the subtitle says Curated for the member, or Popular tonight for a guest", () => {
  assert.equal(Shelf.subtitleFor(CARLA), "Curated for Carla");
  assert.equal(Shelf.subtitleFor({ username: "neo", display_name: "" }), "Curated for neo");
  assert.equal(Shelf.subtitleFor(null), "Popular tonight");
});

// ---------- stamps ----------

test("a member with fewer than 10 ratings still has stamps to go", () => {
  assert.equal(Shelf.stampsToGo({ n_ratings: 3, onboarding_target: 10 }), 7);
  assert.equal(Shelf.stampsText(7), "7 stamps to go");
  assert.equal(Shelf.stampsText(1), "1 stamp to go");
});

test("a full card and a guest have no stamps to go", () => {
  assert.equal(Shelf.stampsToGo(CARLA), 0);
  assert.equal(Shelf.stampsToGo({ n_ratings: 25, onboarding_target: 10 }), 0);
  assert.equal(Shelf.stampsToGo(null), 0);
  assert.equal(Shelf.stampsText(0), "");
});

test("the banner counts the stamps to go and says 1 stamp in the singular", () => {
  assert.equal(Shelf.bannerText(7), "7 stamps to go — finish your card");
  assert.equal(Shelf.bannerText(1), "1 stamp to go — finish your card");
  assert.equal(Shelf.bannerText(0), "");
});

test("the number of stamps to go follows onboarding_target, not a fixed 10", () => {
  assert.equal(Shelf.stampsToGo({ n_ratings: 3, onboarding_target: 5 }), 2);
  assert.equal(Shelf.stampsToGo({ n_ratings: 5, onboarding_target: 5 }), 0);
});

test("a member with a full card and liked films gets Staff picks for you", () => {
  const titles = Shelf.shelfTitles({ member: CARLA, likedCount: 8 });
  assert.deepEqual(titles, { personal: true, subtitle: "Curated for Carla", picks: "Staff picks for you", more: "Also worth a look" });
});

test("a member with no liked films gets the popular films and a title that says so", () => {
  const titles = Shelf.shelfTitles({ member: CARLA, likedCount: 0 });
  assert.equal(titles.personal, false);
  assert.equal(titles.picks, "Popular tonight — your picks will appear as you rate");
  assert.equal(titles.subtitle, "Popular tonight");
});

test("below the card target nothing is presented as your picks, even with liked films", () => {
  const titles = Shelf.shelfTitles({ member: { ...CARLA, n_ratings: 3 }, likedCount: 5 });
  assert.equal(titles.personal, false);
  assert.equal(titles.picks, "Popular tonight — your picks will appear as you rate");
});

test("a guest gets Popular tonight", () => {
  assert.equal(Shelf.shelfTitles({ member: null, likedCount: 0 }).picks, "Popular tonight");
});

test("below the card target the shelf is one popular shelf with all 20 films", () => {
  const shelves = Shelf.shelvesFor(answer(20), { ...CARLA, n_ratings: 3 });
  assert.deepEqual(shelves.map((s) => [s.id, s.title, s.movies.length]), [
    ["popular", "Popular tonight — your picks will appear as you rate", 20],
  ]);
});

test("a full card with only popular films in the answer shows the popular shelf", () => {
  const data = answer(20);
  data.recommendations.forEach((rec) => (rec.source = "popular"));
  const shelves = Shelf.shelvesFor(data, CARLA);
  assert.deepEqual(shelves.map((s) => s.id), ["popular"]);
});

// ---------- Surprise me ----------

test("Surprise me picks a box between the first and the last", () => {
  assert.equal(Surprise.pickSurprise(20, () => 0), 0);
  assert.equal(Surprise.pickSurprise(20, () => 0.999), 19);
  assert.equal(Surprise.pickSurprise(20, () => 0.5), 10);
});

test("Surprise me picks nothing when the shelf is empty", () => {
  assert.equal(Surprise.pickSurprise(0, () => 0.5), -1);
  assert.equal(Surprise.pickSurprise(undefined), -1);
});

test("a broken random number still gives a box on the shelf", () => {
  assert.equal(Surprise.pickSurprise(5, () => 1), 0);
  assert.equal(Surprise.pickSurprise(5, () => NaN), 0);
});

test("the roulette ends on the chosen box and never lights the same box twice in a row", () => {
  let seed = 7;
  const random = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  const steps = Surprise.rouletteSteps(6, 4, 16, random);
  assert.equal(steps.length, 16);
  assert.equal(steps[steps.length - 1], 4);
  steps.forEach((index, i) => {
    assert.ok(index >= 0 && index < 6);
    if (i > 0) assert.notEqual(index, steps[i - 1]);
  });
});

test("the roulette over one box stays on it, and a bad target gives no steps", () => {
  assert.deepEqual(Surprise.rouletteSteps(1, 0, 3), [0, 0, 0]);
  assert.deepEqual(Surprise.rouletteSteps(3, 5, 10), []);
});
