// Tests of the page logic of the web app. Run with:  node --test web/tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../js/logic.js");

test("year and clean title come from the title", () => {
  assert.equal(L.parseYear("Toy Story (1995)"), 1995);
  assert.equal(L.cleanTitle("Toy Story (1995)"), "Toy Story");
  assert.equal(L.parseYear("Movie without year"), null);
  assert.equal(L.cleanTitle("Movie without year"), "Movie without year");
});

test("known user sends user_id; guest does not", () => {
  assert.deepEqual(L.buildPayload({ isGuest: false, userId: "7", filterType: "none" }), { user_id: 7 });
  assert.deepEqual(L.buildPayload({ isGuest: true, userId: "7", filterType: "none" }), {});
});

test("only one of genre or mood is sent", () => {
  assert.deepEqual(
    L.buildPayload({ isGuest: true, filterType: "genre", genre: "Comedy", mood: "relaxed" }),
    { genre: "Comedy" }
  );
  assert.deepEqual(
    L.buildPayload({ isGuest: true, filterType: "mood", genre: "Comedy", mood: "relaxed" }),
    { mood: "relaxed" }
  );
  assert.deepEqual(L.buildPayload({ isGuest: true, filterType: "none", genre: "Comedy", mood: "relaxed" }), {});
});

test("user ID must be a whole number of 1 or more", () => {
  assert.equal(L.isValidUserId("1"), true);
  assert.equal(L.isValidUserId("0"), false);
  assert.equal(L.isValidUserId("2.5"), false);
  assert.equal(L.isValidUserId(""), false);
  assert.equal(L.isValidUserId("abc"), false);
});

test("cards keep the order received and show title, year, genres and score", () => {
  const cards = L.toCards({
    recommendations: [
      { rank: 1, movie_id: 10, title: "First (1995)", genres: ["Comedy"], score: 4.912 },
      { rank: 2, movie_id: 20, title: "Second (2001)", genres: ["Drama", "War"], score: 4.5 },
    ],
  });
  assert.deepEqual(
    cards.map((c) => c.rank),
    [1, 2]
  );
  assert.deepEqual(cards[0], {
    rank: 1,
    movieId: 10,
    title: "First",
    year: 1995,
    genres: ["Comedy"],
    score: "4.91",
    badge: { kind: "popular", label: "⭐ Popular" },
    posterUrl: null,
  });
  assert.deepEqual(cards[1].genres, ["Drama", "War"]);
  assert.deepEqual(L.toCards({}), []);
});

test("unknown user (404) offers to continue as guest", () => {
  const error = L.errorForStatus(404, "User 99999 is not in the system.", "99999");
  assert.equal(error.kind, "unknown_user");
  assert.match(error.message, /99999/);
  assert.match(error.message, /continue as a guest/);
});

test("wrong genre or mood (422) shows the API detail", () => {
  const error = L.errorForStatus(422, "Mood 'sleepy' doesn't exist.", "1");
  assert.equal(error.kind, "bad_choice");
  assert.match(error.message, /sleepy/);
});

test("service not available and service too slow have friendly messages", () => {
  assert.equal(L.errorForNetwork(false).kind, "unavailable");
  assert.match(L.errorForNetwork(false).message, /not available/);
  assert.equal(L.errorForNetwork(true).kind, "timeout");
  assert.match(L.errorForNetwork(true).message, /taking too long/);
});

test("summary says who asked and with which filter", () => {
  assert.equal(L.summaryText({ isGuest: true, filterType: "none" }), "Guest · No filter");
  assert.equal(L.summaryText({ isGuest: false, userId: "3", filterType: "genre", genre: "Drama" }), "User 3 · Genre: Drama");
  assert.equal(L.summaryText({ isGuest: true, filterType: "mood", mood: "relaxed" }), "Guest · Mood: Relaxed");
});

test("known user with the personalized model gets the Personal badge", () => {
  const cards = L.toCards({
    recommendations: [{ rank: 1, movie_id: 1, title: "A (2000)", genres: [], score: 4, source: "personal" }],
  });
  assert.deepEqual(cards[0].badge, { kind: "personal", label: "🎯 Personal" });
});

test("guest (popularity fallback) gets the Popular badge, also when source is missing", () => {
  assert.deepEqual(L.badgeFor("popular"), { kind: "popular", label: "⭐ Popular" });
  assert.deepEqual(L.badgeFor(undefined), { kind: "popular", label: "⭐ Popular" });
});

test("the model in use is shown with its name and version", () => {
  assert.equal(L.modelText({ model_name: "recommender", model_version: "3" }), "Model in use: recommender (version 3)");
  assert.equal(L.modelText({ model_name: "popularity-baseline", model_version: "local" }), "Model in use: popularity-baseline (version local)");
  assert.equal(L.modelText({}), "");
});

// ---------- catalogue page (US6.4) ----------

const MOVIES_ANSWER = {
  total: 87585,
  page: 1,
  page_size: 20,
  movies: [
    {
      movie_id: 318, title: "Shawshank Redemption, The (1994)", year: 1994, genres: ["Crime", "Drama"],
      n_ratings: 102929, mean_rating: 4.4, poster_url: "https://image.tmdb.org/t/p/w342/shawshank.jpg",
    },
    { movie_id: 999999, title: "Movie without year", year: null, genres: [], n_ratings: 0, mean_rating: null },
  ],
};

test("catalogue asks GET /movies for one page", () => {
  assert.equal(L.catalogueUrl(), "/movies?page=1&page_size=20");
  assert.equal(L.catalogueUrl({ page: 3 }), "/movies?page=3&page_size=20");
});

test("catalogue rows keep the API order and show title, year and genres", () => {
  assert.deepEqual(L.toMovieRows(MOVIES_ANSWER), [
    {
      movieId: 318, title: "Shawshank Redemption, The", year: 1994, genres: ["Crime", "Drama"],
      rating: "★ 4.4 / 5", ratingsCount: "102,929 ratings",
      posterUrl: "https://image.tmdb.org/t/p/w342/shawshank.jpg",
    },
    {
      movieId: 999999, title: "Movie without year", year: null, genres: [],
      rating: "No ratings yet", ratingsCount: "", posterUrl: null,
    },
  ]);
  assert.deepEqual(L.toMovieRows({}), []);
});

test("catalogue summary says which movies are shown of the total", () => {
  assert.equal(L.catalogueSummary(MOVIES_ANSWER, 20), "Showing 1–20 of 87,585 movies");
  assert.equal(L.catalogueSummary({ ...MOVIES_ANSWER, page: 2 }, 20), "Showing 21–40 of 87,585 movies");
  assert.equal(L.catalogueSummary({ total: 2, page: 1, page_size: 20 }, 2), "Showing 2 of 2 movies");
});

test("catalogue not available or too slow has a friendly message", () => {
  assert.match(L.catalogueError(false), /not available/);
  assert.match(L.catalogueError(true), /too long/);
});

// ---------- catalogue: genre filter and pages (US6.4 task 2) ----------

test("catalogue sends every chosen genre with the page", () => {
  assert.equal(
    L.catalogueUrl({ page: 2, genres: ["Comedy", "Drama"] }),
    "/movies?genre=Comedy&genre=Drama&page=2&page_size=20"
  );
  assert.equal(L.catalogueUrl({ genres: [] }), "/movies?page=1&page_size=20");
});

test("clicking a genre chooses it, clicking it again removes it", () => {
  let chosen = [];
  chosen = L.toggleGenre(chosen, "Comedy");
  chosen = L.toggleGenre(chosen, "Drama");
  assert.deepEqual(chosen, ["Comedy", "Drama"]);
  assert.deepEqual(L.toggleGenre(chosen, "Comedy"), ["Drama"]);
});

test("pages: first, middle and last page, and no results", () => {
  const first = L.pageInfo({ total: 45, page: 1, page_size: 20 });
  assert.deepEqual(first, { page: 1, totalPages: 3, hasPrevious: false, hasNext: true, text: "Page 1 of 3" });
  const middle = L.pageInfo({ total: 45, page: 2, page_size: 20 });
  assert.equal(middle.hasPrevious && middle.hasNext, true);
  const last = L.pageInfo({ total: 45, page: 3, page_size: 20 });
  assert.equal(last.hasNext, false);
  assert.equal(L.pageInfo({ total: 87585, page: 1, page_size: 20 }).text, "Page 1 of 4,380");
  assert.deepEqual(L.pageInfo({ total: 0, page: 1, page_size: 20 }).totalPages, 1);
});

// ---------- catalogue: details of each movie (US6.4 task 3) ----------

test("average rating with one decimal, or 'No ratings yet'", () => {
  assert.equal(L.ratingText(4.4), "★ 4.4 / 5");
  assert.equal(L.ratingText(3.456), "★ 3.5 / 5");
  assert.equal(L.ratingText(null), "No ratings yet");
  assert.equal(L.ratingText(undefined), "No ratings yet");
});

test("number of ratings in words", () => {
  assert.equal(L.ratingsCountText(102929), "102,929 ratings");
  assert.equal(L.ratingsCountText(1), "1 rating");
  assert.equal(L.ratingsCountText(0), "");
});

// ---------- catalogue: search by title (US6.9 task 1) ----------

test("search is sent with the genres and the page, without spaces at the ends", () => {
  assert.equal(
    L.catalogueUrl({ search: "  toy ", genres: ["Comedy"], page: 1 }),
    "/movies?search=toy&genre=Comedy&page=1&page_size=20"
  );
  assert.equal(L.catalogueUrl({ search: "   " }), "/movies?page=1&page_size=20");
  assert.equal(L.catalogueUrl({ search: "Amélie & co" }), "/movies?search=Am%C3%A9lie+%26+co&page=1&page_size=20");
});

test("'No movies found' says what was searched", () => {
  assert.equal(L.noMoviesMessage({ search: "zzzz" }), 'No movies found for "zzzz". Try another title.');
  assert.equal(
    L.noMoviesMessage({ search: "toy", genres: ["Horror"] }),
    'No movies found for "toy" in Horror. Try another title or other genres.'
  );
  assert.equal(L.noMoviesMessage({ genres: ["Western"] }), "No movies found in Western. Try other genres.");
});

test("genre buttons are sorted and leave out '(no genres listed)'", () => {
  assert.deepEqual(L.filterableGenres(["Drama", "(no genres listed)", "Action"]), ["Action", "Drama"]);
  assert.deepEqual(L.filterableGenres(undefined), []);
});

test("catalogue address with director, decade and order", () => {
  assert.equal(
    L.catalogueUrl({ director: "  Nolan ", decade: "1990", order: "newest", page: 1 }),
    "/movies?director=Nolan&decade=1990&order=newest&page=1&page_size=20"
  );
  // "Most rated" is the default order of the API, so it is not sent
  assert.equal(L.catalogueUrl({ order: "most_rated", director: "  ", decade: "" }), "/movies?page=1&page_size=20");
});

test("director, decade and order work together with the title search and the genres", () => {
  assert.equal(
    L.catalogueUrl({ search: "dark", genres: ["Drama"], director: "nolan", decade: "2000", order: "best_rated", page: 2 }),
    "/movies?search=dark&genre=Drama&director=nolan&decade=2000&order=best_rated&page=2&page_size=20"
  );
});

test("'No movies found' also says the director and the decade", () => {
  assert.equal(
    L.noMoviesMessage({ director: "nobody", decade: "1950" }),
    'No movies found for director "nobody", the 1950s. Try other filters.'
  );
  assert.equal(
    L.noMoviesMessage({ search: "toy", genres: ["Horror"], decade: "1920" }),
    'No movies found for "toy", the 1920s, Horror. Try other filters.'
  );
});

// ---------- posters and generated covers (task #196) ----------

test("recommendation cards take the poster from poster_url", () => {
  const cards = L.toCards({
    recommendations: [
      { rank: 1, movie_id: 1, title: "A (2000)", genres: [], score: 4, poster_url: "https://image.tmdb.org/t/p/w342/a.jpg" },
    ],
  });
  assert.equal(cards[0].posterUrl, "https://image.tmdb.org/t/p/w342/a.jpg");
});

test("a missing, empty or non-web poster address gives no poster", () => {
  assert.equal(L.posterUrlOf(undefined), null);
  assert.equal(L.posterUrlOf(null), null);
  assert.equal(L.posterUrlOf(""), null);
  assert.equal(L.posterUrlOf("   "), null);
  assert.equal(L.posterUrlOf("javascript:alert(1)"), null);
  assert.equal(L.posterUrlOf(" https://image.tmdb.org/t/p/w342/a.jpg "), "https://image.tmdb.org/t/p/w342/a.jpg");
});

test("the generated cover shows the title, the year and the colour of the first genre", () => {
  assert.deepEqual(L.coverFor({ title: "Toy Story", year: 1995, genres: ["Animation", "Comedy"] }), {
    title: "Toy Story",
    year: "1995",
    colour: L.GENRE_COLOURS.Animation,
  });
});

test("the same genre always gives the same cover colour", () => {
  const a = L.coverFor({ title: "A", year: 2000, genres: ["Horror"] });
  const b = L.coverFor({ title: "B", year: 1980, genres: ["Horror", "Comedy"] });
  assert.equal(a.colour, b.colour);
});

test("the cover skips unknown genres and has a default colour, title and year", () => {
  assert.equal(L.coverFor({ title: "A", genres: ["(no genres listed)", "Drama"] }).colour, L.GENRE_COLOURS.Drama);
  assert.deepEqual(L.coverFor({ title: "", year: null, genres: [] }), {
    title: "Unknown title",
    year: "",
    colour: L.DEFAULT_COVER_COLOUR,
  });
  assert.equal(L.coverFor().colour, L.DEFAULT_COVER_COLOUR);
});

// ---------- catalogue as aisles (US6.10 task 8) ----------

test("the aisle sign names the genre, counts the others, or says the whole shop", () => {
  assert.equal(L.aisleTitle([]), "The whole shop");
  assert.equal(L.aisleTitle(), "The whole shop");
  assert.equal(L.aisleTitle(["Sci-Fi"]), "Aisle · Sci-Fi");
  assert.equal(L.aisleTitle(["Sci-Fi", "Drama", "War"]), "Aisle · Sci-Fi +2");
});

test("the genre button says Genre, the genre, or the genre and how many more", () => {
  assert.equal(L.genreButtonText([]), "All genres");
  assert.equal(L.genreButtonText(["Sci-Fi"]), "Sci-Fi");
  assert.equal(L.genreButtonText(["Sci-Fi", "Drama"]), "Sci-Fi +1");
});

test("the pages text counts shelves", () => {
  assert.equal(L.shelfText(1, 4220, 20), "Shelf 1 of 211");
  assert.equal(L.shelfText(2, 45, 20), "Shelf 2 of 3");
  assert.equal(L.shelfText(1, 87585, 20), "Shelf 1 of 4,380");
  assert.equal(L.shelfText(1, 0, 20), "Shelf 1 of 1");
});

test("a film the member rated gets a Seen sticker with the rating, others none", () => {
  const ratings = L.ratingsById([{ movie_id: 1, rating: 4.5 }, { movie_id: 2, rating: 3 }]);
  assert.equal(L.seenSticker(ratings, 1), "Seen ★4.5");
  assert.equal(L.seenSticker(ratings, 2), "Seen ★3");
  assert.equal(L.seenSticker(ratings, 9), "");
  assert.equal(L.seenSticker(L.ratingsById([]), 1), ""); // a guest
  assert.equal(L.seenSticker(null, 1), "");
});
