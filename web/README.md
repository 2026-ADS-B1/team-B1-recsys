# Web app (JavaScript) · Videoclub Disco Loco

The user web app of the recommender, written in plain **HTML + CSS + JavaScript**
(no framework, nothing to build). It replaced the first Streamlit app (`app/`, US 7.2),
removed in v1.0 (#208) once this page did everything it did.

Since US6.10 the app looks like **Videoclub Disco Loco**, a neighbourhood video store
(design: warm "Walnut" colours, a shop logo, titles in a serif font, technical data in a
typewriter font). Everything the page loads comes from this folder: no CDN, no fonts or
scripts from other websites.

The page only talks to the recommendation API:

| Call | Used for |
|---|---|
| `GET /genres` | Genre selector |
| `GET /moods` | Mood selector |
| `GET /auth/demo-users` | Demo user cards on the start page |
| `POST /auth/demo`, `/auth/login`, `/auth/signup`, `/auth/logout` | Demo sign-in, account login/sign-up, and log out |
| `POST /recommend` | Recommended movies |
| `GET /movies` | Catalogue page (one page of movies, filtered by title, genre, director and decade, in the chosen order) |
| `GET /me`, `/me/ratings`, `PUT /me/ratings/{id}`, `DELETE /me/ratings/{id}`, `PUT /me/genres` | My profile page: read, change, and remove ratings and edit favourite genres |
| `PUT /me/card`, `GET /onboarding/movies`, `GET /movies/{id}`, `GET /movies/{id}/similar` | Through `js/store.js` only (member card, onboarding, movie details, similar films) |

From PR04 on, all account and rating calls go through **`js/store.js`** (see "The store"
below). The temporary pages of US6.11 (`index.html` sign-in panel, `profile.html`) still call
the API themselves until PR06 and PR09 replace them.

## Files

| File | What it is |
|---|---|
| `shelf.html` | Your shelf, the home of the shop: staff picks as DVD boxes (members) or Popular tonight (guests), mood and genre filters, Surprise me |
| `index.html` | Start & recommendations page: guest, demo users, log in or sign up, genre or mood, results as cards |
| `catalogue.html` | Catalogue page: the movies of the catalogue, most rated first |
| `profile.html` | My profile page (temporary, US6.6 #190; Your films replaces it in PR09): signed-in user's rated movies and favourite genres |
| `shelf.js` | Your shelf behaviour: member or guest, filters, `POST /recommend` through the store, shelves, placeholder movie dialog (`openMovie`), `refreshShelf` |
| `app.js` | Start & recommendations page behaviour: entry modes (guest, demo, log in, sign up), calls the API, shows cards, messages and states |
| `catalogue.js` | Catalogue page behaviour: calls `GET /movies` and shows the list |
| `profile.js` | My profile page behaviour: loads `/me` and `/me/ratings`, updates ratings and genres |
| `styles/tokens.css` | Colours and fonts of each room and mode (CSS custom properties) |
| `styles/fonts.css` | `@font-face` of the self-hosted fonts |
| `styles/base.css` | Reset, page, typography, links, buttons, form fields, focus ring, reduced motion |
| `styles/components.css` | Header, footer, panels, chips, badges, post-it, TOP sticker, toasts, states (VHS), bottom sheet, posters, cards, catalogue rows, the temporary sign-in / demo / profile screens, mobile layout |
| `fonts/` | Self-hosted fonts (`.woff2`) with their licences, see `fonts/README.md` |
| `js/config.js` | `DiscoConfig`: flags (`store`, `street3d`, `music`, `themedRooms`, `pages.*`: `shelf` is on, `members`, `films`, `onboarding` off), tested with Node |
| `js/rooms.js` | `DiscoRooms`: the 12 rooms (name, fonts, `ready`, `themed`), `list`, `resolveRoom`, `displayName`, tested with Node |
| `js/theme.js` | `DiscoTheme`: dark / light mode and room on `<html>`, theme button, tested with Node |
| `js/shell.js` | `DiscoShell`: shared header (theme button, member chip and its menu, temporary "My profile" link and, on mobile, the Menu button), footer and toasts; menu items tested with Node |
| `js/member.js` | `DiscoMember`: member helpers without HTML (`tasteOf`, `formatSince`, `displayNameOf`, the 13 avatars, sign-up / card / rating checks), tested with Node |
| `js/store.js` | `DiscoStore`: the only door to members and ratings (real API by default, mock for tests and plan B), tested with Node |
| `js/card.js` | `DiscoCard`: the member card (`render`, `print`) |
| `js/states.js` | `DiscoStates`: loading (VHS rewinding), empty and "shop closed" states; the copy is tested with Node |
| `js/sheet.js` | `DiscoSheet`: bottom sheet (mobile menu, later the DVD overlay on mobile); focus order tested with Node |
| `js/logic.js` | Page logic without HTML (payload, cards, messages, TOP sticker rule `hasTopSticker`), tested with Node |
| `js/shelf-logic.js` | `DiscoShelfLogic`: Your shelf without HTML (request from the filters, 8 + 12 shelves, subtitle, stamps to go), tested with Node |
| `js/box.js` | `DiscoBox`: the DVD box (poster front, angled case with a spine, title on hover / focus, TOP sticker) |
| `js/surprise.js` | `DiscoSurprise`: Surprise me roulette; `pickSurprise` and `rouletteSteps` tested with Node |
| `js/poster.js` | Poster of a movie, or a generated cover when there is none |
| `js/session.js` | `RecsysSession`: session persistence (`localStorage`), auth validation, header session & log out, tested with Node |
| `js/profile.js` | `RecsysProfile`: My profile page logic without HTML, tested with Node |
| `img/avatars/*.svg` | The 13 member avatars (member card, header chip) |
| `demo/team_seed.json` | The 6 demo team members: Dídac's API seeds them from this file; the store fills missing card fields from it and the mock uses it |
| `dev/rooms.html` | Dev only, not linked: every ready room × mode side by side, with contrast ratios |
| `dev/cards.html` | Dev only, not linked: the six demo member cards, dark and light, the sizes and the print animation |
| `tests/*.test.js` | Tests of `js/logic.js`, `js/config.js`, `js/shell.js`, `js/rooms.js`, `js/theme.js`, `js/states.js`, `js/sheet.js`, `js/session.js`, `js/profile.js`, `js/member.js`, `js/store.js`, `js/shelf-logic.js`, `js/surprise.js` and the room colours |

## Open the page

The API serves this folder, so the page and the API share the same address
(no CORS settings needed). With the API running:

```bash
uvicorn api.main:app --reload
```

open http://127.0.0.1:8000/ in the browser.

Your shelf is at http://127.0.0.1:8000/shelf.html (the logo goes there).
The catalogue page is at http://127.0.0.1:8000/catalogue.html. Serving this folder and
`GET /movies` are done in the API (task #142, see `api/README.md`).

### Start page & sessions (US6.11 / #189)

The start page (`index.html`) offers four ways to enter:

1. **Guest**: continue with no account and pick a genre or mood for popular recommendations.
2. **Demo users**: one button per seeded MovieLens demo user (from `GET /auth/demo-users`) showing their name and what they like; clicking signs in with no password.
3. **Log in**: sign in with username and password (`POST /auth/login`); wrong credentials show a clear inline message.
4. **Sign up**: create an account with optional display name, username (3–20 letters, numbers or `_`), and password (at least 8 characters); taken usernames show a clear inline message.

The signed session (`{token, user}` in `localStorage`) is kept when moving between `index.html`, `catalogue.html` and `profile.html`, shown at the right of the shared header as the **member chip** (in the Menu sheet on mobile), and cleared on **Log out** / **Sign out** (`POST /auth/logout`).

### The store (`js/store.js`)

`window.DiscoStore` is the **only door to members and ratings** (01_DESIGN.md §16). Pages
never call `fetch` for accounts or ratings themselves.

**Modes.** `DiscoConfig.store` picks one; `?store=mock` in the address switches it.

| Mode | What it uses |
|---|---|
| `api` (default) | Dídac's accounts API. The session `{token, user}` is kept by his `js/session.js` (`RecsysSession`, `localStorage` `recsys.session`), and calls send `Authorization: Bearer <token>`. A 401 from `/me…` clears the session: the visitor is a guest again. |
| `mock` (plan B, Node tests) | Demo members from `demo/team_seed.json`; the session in `sessionStorage` `disco.mock.session`; new accounts in `localStorage` `disco.mock.accounts`, the password only as a SHA-256 hash. `recommend` sends the member's ratings in the body. |

**Methods** (all `async`, same answers in both modes; errors are thrown as
`{status, detail, field?}`, `status: 0` when the API cannot be reached):

| Method | What it does |
|---|---|
| `demoMembers()` | The demo members `{demo_id, display_name, card_style, avatar, member_no, since, tagline}`; card fields the API does not send come from the seed |
| `signInDemo(demo_id)` | Demo sign-in (no password) → `me` |
| `signUp({username, password, display_name?, card_style?, avatar?})` | New member → `me`. Checked first like the API: username 3–20 letters, numbers or `_`; password 8+; name on card ≤ 20; unknown room → Walnut; unknown avatar → Popcorn |
| `signIn({username, password})` | → `me` (401 wrong username or password) |
| `signOut()` | Ends the session |
| `me()` | `{id, username, display_name, card_style, avatar, member_no, since, favourite_genres, n_ratings, onboarding_target}`, or `null` for a guest |
| `updateCard({display_name?, card_style?, avatar?})` | Sends only what changes → `me` |
| `ratings()` · `rate(movie_id, rating)` · `unrate(movie_id)` | `{movie_id, rating, title?, year?, genres?, poster_url?, rated_at?}`; a rating is 0.5–5 in steps of 0.5 |
| `setGenres([...])` | Favourite genres → the saved list |
| `onboardingMovies({n, exclude, genres?})` | `GET /onboarding/movies`; if it answers 404/405, the most rated `GET /movies` of the genres, not rated yet |
| `movieDetails(id, {title}?)` | `GET /movies/{id}` (with `my_rating`); if it answers 404/405, `GET /movies?search=<title>` |
| `recommend({genre? \| mood?, n?})` | `POST /recommend` (genre **or** mood, never both: 422) |
| `similar(id, n = 3)` | The list of `GET /movies/{id}/similar` |

Also `current()` (the member as the session knows it, no request), `onChange(fn)` (called
with the member or `null` on sign in / out and card changes; returns a function that stops
it) and `refresh()` (read the session again). The header chip and the room follow
`onChange`.

**Demo sessions.** A demo member starts from the seed. During the session everything works
(rate, change the card); on **Sign out** the API puts the member back as the seed says
(in mock mode the session's own copy of the seed is dropped), so the next visitor finds
them unchanged. To change a demo member for good, edit `demo/team_seed.json` and run
`python -m api.seed`.

For the Node tests, `DiscoStore.createStore({mode, storage, sessionStorage, fetch, seed,
session, now, apiBase, hash})` makes a store with fake storage and a fake `fetch`
(see `tests/store.test.js`). Every storage access is in `try/catch`: with storage blocked
the store keeps working for the open page.

### The member card (`js/card.js`)

```js
const card = DiscoCard.render(me, { size: "normal", room, mode, assetBase });
DiscoCard.print(card); // Promise: slides out of a slot (~2 s), fields typed one by one
```

- `size`: `small`, `normal` (336 px wide) or `big`; ratio 1.586 like a credit card.
- The card has a **MEMBER** stripe, the logo, `No. 0001` (hidden when there is no number),
  the avatar in the photo frame, **Name**, **Room**, **Taste**, **Since** (`Dec 2026`) on
  dotted lines, and a barcode.
- `me.taste` is the Taste text: `DiscoMember.tasteOf(ratings, moviesById)` gives the two
  most frequent genres of the ratings of 4 or more (`Drama · Comedy`), or `still deciding`.
- The card sets `data-room` / `data-mode` on itself, so it shows its own room's colours
  even on a page of another room. A room that is not ready yet shows Walnut colours (the
  Room field still says the member's room). Without `mode` it follows the page mode.
- Class `card--<room>` is the hook for the room decorations (PR12).
- *Reduce motion*: `print` shows the card at once.

**The member's room.** When a member is signed in, the page shows the room of their card
(`card_style`, through `DiscoTheme.setMember`); a guest gets the saved room or Walnut.

**Header member chip.** Mini avatar + name; its menu has *Your films*, *Edit your card*,
*Switch member* (links hidden until those pages exist: `pages.films`, `pages.members`) and
*Sign out*. A guest sees **Become a member** (hidden until `pages.members`). Esc or a click
outside closes the menu.

**Card preview (dev).** http://127.0.0.1:8000/dev/cards.html shows the six demo cards in
dark and light, the three sizes and the print animation.

### Your shelf (`shelf.html`, US6.10 #248)

The home of the shop, for members and guests (`01_DESIGN.md` §8).

- **Who is here:** `DiscoStore.me()`. A member sees `Curated for <name>` and two shelves,
  **Staff picks for you** (first 8) and **Also worth a look** (next 12). A guest sees
  `Popular tonight`, one shelf **Popular tonight** and a post-it sign. The words
  "Become a member" in the sign become a link to `members.html` when `pages.members` is on (PR06).
- **Request:** `DiscoStore.recommend({n: 20, mood | genre})`. The store adds the member's
  saved ratings (Bearer token; in mock mode the ratings go in the body).
- **Filters:** the **Filters** button opens the 6 mood pills (`GET /moods`) and the genre
  dropdown (`GET /genres`). Choosing a mood clears the genre and the other way round;
  clicking the active mood again turns it off. The active filter shows as a chip
  (`Mood: relaxed ×`); × clears it.
- **DVD boxes** (`js/box.js`): real buttons named "Title (Year)"; title and year show on
  hover / focus. The **TOP sticker** shows only with `mean_rating ≥ 4.2` and `n_ratings ≥ 50`;
  `POST /recommend` does not send those fields yet, so no sticker on the shelf for now.
- **Opening a film:** `openMovie(movie, list, index)` opens a simple dialog (poster, title,
  year, genres and the post-it `Because you liked …` when the answer has `because`). The
  DVD overlay replaces it in PR07, in that one function.
- **Surprise me** (floating, bottom-right; the page ends with empty room under the footer so the button never covers the last box): a light runs over the visible boxes for about 2 s, then a
  random film opens. With *Reduce motion* it opens straight away.
- **Stamps banner:** members with fewer than 10 ratings see `N stamps to go — finish your card`
  ("finish your card" links to `onboarding.html` when `pages.onboarding` is on, PR11).
- **Restock:** `DiscoShelfPage.refreshShelf({toast: true})` asks again and shows the toast
  `Your shelf has been restocked` (PR08 calls it after rating). The old shelf stays on
  screen until the new one arrives.
- **States:** `Rewinding…` while loading, `This shelf is empty` when nothing comes back,
  and the closed-shop error with **Try again** when the API cannot be reached.
- **Footer:** `Model: <model_name> v<model_version>` from the answer.
- **Mobile (< 640 px):** 2 columns, no angle, title always under the box.

To try it in the console: `await DiscoStore.signInDemo("carla")` then reload for a member,
`await DiscoStore.signOut()` then reload for a guest.

### Personal or popular

Each movie card has a badge, from the `source` field of each recommendation (API task #129):

- 🎯 **Personal**: it comes from the personalized model in use (known users).
- ⭐ **Popular**: it comes from the popularity fallback (guests, new users, or when no personalized model is loaded).

Above the cards the page shows **which model is in use**, e.g. "Model in use: recommender (version 3)",
from the `model_name` and `model_version` fields of the answer.

### Catalogue

The **Catalogue** link in the header opens `catalogue.html`. It shows the movies of
`GET /movies` (API task #142), most rated first, and how many
movies there are in total. If the API cannot be reached it shows a friendly message.

- **Search by title**: type part of a title (capital letters do not matter, e.g. `toy`
  finds "Toy Story"); the list updates while typing. It works together with the genres.
  When nothing matches, the page says "No movies found" and what was searched.
- **Search by director**: type part of the director's name (e.g. `nolan`); it updates while typing.
- **Decade**: choose a decade (e.g. *1990s* = 1990 to 1999) or *All decades*. Movies without a year
  only appear with *All decades*.
- **Order**: *Most rated* (default), *Best rated* (highest average rating among movies with enough
  ratings), *Newest* or *Oldest*.
- All the filters work together, and changing any of them goes back to page 1.
- **Genre filter**: the genres (from `GET /genres`) are buttons. Click one or more to keep
  the movies that have **at least one** of them; click again to remove it, or "Clear genres".
  "(no genres listed)" is not shown as a genre.
  Changing the genres goes back to page 1.
- **Each movie** shows its title, year, genres, **average rating** (e.g. "★ 4.4 / 5") and
  number of ratings; a movie nobody has rated shows "No ratings yet".
- **Pages**: 20 movies per page, most rated first, with **← Previous** / **Next →** and
  "Page 2 of 4,380". The buttons are disabled on the first and the last page.

### Messages the page shows

- **Unknown user ID** (404): explains it and offers a "Continue as guest" button.
- **Wrong genre or mood** (422): shows what the API says.
- **Loading**: a VHS tape rewinding and `Rewinding…`.
- **Nothing found**: `This shelf is empty` / `Try another mood or genre` (recommendations), or
  `This aisle is empty` and what was searched (catalogue).
- **API stopped or too slow** (more than 5 seconds): `Be kind, rewind. The shop is closed for
  a moment.` and a **Try again** button, which asks again (and loads the genres and moods if
  they are still missing).

### States (`js/states.js`)

The loading, empty and error states look the same on every page. Each page has one empty
container with `role="status"` (so screen readers announce the change), and the page script
fills it:

```js
DiscoStates.loading(el);                         // VHS + "Rewinding…" (or your own text)
DiscoStates.empty(el, { title, hint });          // defaults: "This shelf is empty" / "Try another mood or genre"
DiscoStates.error(el, { onRetry: loadAgain });   // "Be kind, rewind. …" + Try again
DiscoStates.clear(el);                           // empty and hidden again
```

`DiscoStates.messageFor(kind, context)` gives the copy of the design (`01_DESIGN.md` §13) for
`"loading" | "empty" | "error"` in `"shelf" | "aisle" | "entry"` (the entry loading text is
`Opening the store…`). The VHS reels are CSS only and stop with *Reduce motion*.

### Mobile and the bottom sheet (`js/sheet.js`)

Below **640 px** the header shows only the logo and a **Menu** button. The button opens a
bottom sheet with the links, the theme button and the member area (`#sheet-member`: who is
signed in and the member menu; Become a member for a guest, once the counter exists). Recommendation cards go in
2 columns, buttons and chips are at least 44 px high, and nothing scrolls sideways at 360 px.

The sheet is a reusable component (the DVD overlay will use it on mobile):

```js
const sheet = DiscoSheet.open(contentEl, { label: "Menu", onClose });
sheet.close(); // or DiscoSheet.close()
```

It is a `role="dialog"` with `aria-modal`, focus stays inside (Tab / Shift+Tab go round),
Esc, the × button or a click on the dimmed page close it, and focus goes back to the button
that opened it.

## Look: rooms, modes and fonts

**Room and mode.** The colours come from attributes on `<html>`:

```html
<html lang="en" data-room="walnut" data-mode="dark">
```

- `data-room`: the colour theme ("room", 01_DESIGN.md §3). Ready now: **Walnut**, **Ebony**,
  **Cherry**, **Linen**, **Lavender**. An unknown or not-ready room shows Walnut.
- `data-mode`: `dark` or `light`.

`styles/tokens.css` has one block of CSS custom properties per room and mode
(`--bg`, `--surface`, `--header`, `--text`, `--muted`, `--logo`, `--accent`, `--stripe`,
`--sticker`, `--border`, plus helpers such as `--accent-text`, `--button-bg`,
`--header-text`, `--header-logo`, `--header-rule`) and the shelf wood of each room
(`--shelf-top`, `--shelf-front`, `--shelf-edge`, used by the shelf later). The rest of the
CSS only uses these variables. Walnut dark is also the default (`:root`).

**How the mode is chosen** (`js/theme.js`):

1. The choice saved with the header button (sun / moon), in `localStorage` `disco.mode`.
2. Otherwise the system setting (`prefers-color-scheme`); the page follows it when it changes.
3. Otherwise dark.

**How the room is chosen:** a signed-in member gets the room of their card (`card_style`);
a guest gets `localStorage` `disco.room`, or Walnut. For testing, add **`?room=<id>`** to the address, e.g.
`catalogue.html?room=cherry` (not saved; `?room=haunted` shows Walnut because it is not ready).

**No colour flash.** Each page has a tiny inline `<script>` at the top of `<head>`, before
the CSS, that sets `data-room` and `data-mode` with the same rules (it reads the member's
`card_style` from the session `recsys.session`). `js/theme.js` then keeps
them up to date. A test checks that every page has this script and that its room list is
the list of ready rooms in `js/rooms.js`.

**Add a room:**

1. Write its two blocks in `styles/tokens.css` (`[data-room="<id>"][data-mode="dark"]` and
   `"light"`) with every token, and its shelf wood (`[data-room="<id>"]`).
2. Add the id to the `rooms` list of the inline script in every page.
3. Set `ready: true` in `js/rooms.js`.
4. Check it in `dev/rooms.html` and run the tests: they check that every ready room has all
   the tokens and that text, muted text, accent text and buttons pass 4.5:1.

**Room preview (dev).** http://127.0.0.1:8000/dev/rooms.html shows every ready room in dark
and light side by side (header, panel, post-it, TOP sticker, text, shelf wood) with the
contrast of `--text` and `--muted` on `--bg` and `--surface`. It is not linked from the site.

Text contrast (WCAG AA, 4.5:1 or more):

| Room · mode | `--text` on `--bg` / `--surface` | `--muted` on `--bg` / `--surface` |
|---|---|---|
| Walnut · dark | 14.5 / 12.6 | 6.2 / 5.5 |
| Walnut · light | 13.7 / 14.9 | 4.7 / 5.1 |
| Ebony · dark | 16.4 / 15.6 | 6.2 / 5.9 |
| Ebony · light | 16.3 / 16.6 | 5.0 / 5.1 |
| Cherry · dark | 15.3 / 14.0 | 6.0 / 5.5 |
| Cherry · light | 14.5 / 15.5 | 4.6 / 4.9 |
| Linen · dark | 12.8 / 11.2 | 6.0 / 5.2 |
| Linen · light | 11.8 / 12.8 | 4.7 / 5.1 |
| Lavender · dark | 13.3 / 11.6 | 6.1 / 5.3 |
| Lavender · light | 12.4 / 13.4 | 4.6 / 5.0 |

Some design colours were darkened or lightened a little to pass AA (marked "AA" in
`tokens.css`): the light `--muted` of Cherry, Linen and Lavender, and the accent used as
text or button in several rooms (e.g. the light Walnut accent `#a8741c` is 3.5:1, so text
and buttons use `#8a5f14`). Ebony light keeps a black header with the gold logo.

**Fonts.** Self-hosted in `fonts/` (`.woff2`, latin) with their licence files; see
`fonts/README.md`. Logo: Shrikhand. Titles: DM Serif Display. Post-it notes: Covered By Your
Grace. Technical data (year, rank, score, pages): Special Elite. Body text: the system font.

**Header and footer.** Each page has empty `<header id="site-header" data-active="catalogue">`
and `<footer id="site-footer">` placeholders and loads `js/shell.js` after them; the script
builds both by itself, so they never depend on the page script. `data-active` (`shelf`,
`catalogue`, `films`, or nothing) marks the link of the current page.
Links to pages that do not exist yet (*Your films*, *Become a member*, onboarding) stay
hidden until their flag in `js/config.js` (`pages.films`, `pages.members`, `pages.onboarding`)
is turned on. `pages.shelf` is on since PR05: *Your shelf* shows and the logo goes to `shelf.html`. The footer shows the TMDB credit, "Made by Team B1", the GitHub link and,
on the recommendations page, the model in use (`Model: <name> v<version>`).
`DiscoShell.toast(text)` shows a short message at the bottom for 3 seconds. At most 2 toasts
are on screen (a third one removes the oldest); they are announced politely
(`role="status"`, `aria-live="polite"`) and do not slide in with *Reduce motion*.

**Same page width everywhere.** The header, the main content and the footer all use
`.container` (max width `--page-width`, side padding `--page-gutter`, both in `tokens.css`),
so the logo, the links and the content start at the same place on every page. The main
content is `<main class="container page">`. `scrollbar-gutter: stable` keeps the same room
for the scrollbar on short and long pages, so nothing moves sideways between pages.

**Browser cache.** The API serves these files without a `Cache-Control` header, so
Safari can keep using an old copy of a CSS or JS file after it changes. The pages link
them with a version, e.g. `app.js?v=6.10.7`: **change the `?v=` in every page when you
change a CSS or JS file**, so browsers load the new one.

**Flags.** `js/config.js` (`window.DiscoConfig`). The accounts store uses the real API by
default; `?store=mock` in the address switches to the mock (plan B).

## Tests

Needs [Node.js](https://nodejs.org) 18 or newer (`brew install node` on macOS):

```bash
node --test web/tests/*.test.js
```
