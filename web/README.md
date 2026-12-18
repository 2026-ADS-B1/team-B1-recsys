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
| `GET /auth/demo-users` | The team cards at the counter (through `js/store.js`) |
| `POST /auth/demo`, `/auth/login`, `/auth/signup`, `/auth/logout` | Counter: demo sign-in, sign in, become a member; Sign out (through `js/store.js`) |
| `POST /recommend` | Recommended movies |
| `GET /movies` | Catalogue page (one page of movies, filtered by title, genre, director and decade, in the chosen order) |
| `GET /me`, `/me/ratings`, `PUT /me/ratings/{id}`, `DELETE /me/ratings/{id}`, `PUT /me/genres`, `PUT /me/card` | Your films and the DVD case: the card, the ratings and the favourite genres (through `js/store.js`) |
| `GET /onboarding/movies`, `GET /movies/{id}`, `GET /movies/{id}/similar` | Through `js/store.js` only (onboarding, movie details, similar films) |

From PR04 on, all account and rating calls go through **`js/store.js`** (see "The store"
below). Since PR06 the counter (`members.html`) replaces the temporary sign-in panel of
US6.11 in `index.html`, and since PR09 Your films (`films.html`) replaces the temporary
`profile.html`.

## Files

| File | What it is |
|---|---|
| `shelf.html` | Your shelf, the home of the shop: staff picks as DVD boxes (members) or Popular tonight (guests), mood and genre filters, Surprise me |
| `index.html` | The entry: the 2D shop sign (Come in, Just browsing, Sign in · Continue as guest; Welcome back for a member). No header. Empty `#street3d` for the 3D street (PR13) |
| `members.html` | The counter: the 6 team cards fanned out, Sign in, Become a member (paper application form, live card preview, the card prints) |
| `catalogue.html` | The catalogue as aisles: filter bar, aisle sign, a grid of DVD boxes, `Shelf N of M` pages, Surprise me |
| `onboarding.html` | Onboarding: pick your aisles, rate 12 posters at a time, fill the 10-stamp card (`Card complete!` → the shelf) |
| `films.html` | Your films, the member's shelf at home: big member card, four stats, rated films (Shelf / Grid), Edit your card and Edit favourite genres |
| `favicon.svg`, `favicon.ico` | The tab icon (a gold disc on Walnut brown), linked from every page, dev pages included; the `.ico` is the fallback |
| `profile.html` | Only a redirect to `films.html` (keeps `?store=`, `?api=` and the `#hash`) |
| `shelf.js` | Your shelf behaviour: member or guest, filters, `POST /recommend` through the store, shelves, the DVD overlay on click (`openMovie`), `refreshShelf` |
| `entry.js` | Entry behaviour: Welcome back for the member who is signed in NOW (it follows `DiscoStore.onChange`), links that keep `?store=` / `?api=`, and the 3D street when `shouldStart3D` says yes (falls back to the 2D sign after 8 s or on any error) |
| `members.js` | Counter behaviour: team cards, sign in, application form, card print, all through `js/store.js`. `DiscoCounterPage.mount(root, hooks)` wires the same markup inside another page (the 3D street); on `members.html` it mounts itself |
| `js/street-logic.js` | `DiscoStreetLogic`: pure helpers of the 3D shop (`canUse3D`, `shouldStart3D`, `entryPlan`, `threeDHref`, `twoDHref`, `navItems`, `routeSteps`, `aisleSlot`, `cornerSlot`, `roomProps`, `stickersFor`, `windowPicks`, `neonLevel`, `rainSettings`), tested with Node |
| `js/street3d-shop.js` | The DVD boxes of the shelf wall (texture atlas, hover, picking, where the DVD case flies out of); loaded by `js/street3d.js` |
| `js/view.js` | `DiscoView`: the 2D / 3D switch (browser side): can this browser do 3D, which view is on, saves the choice, goes to the equivalent place |
| `js/shop-redirect.js` | `shelf.html`, `members.html`, `catalogue.html` and `films.html` when the view is 3D: go to `index.html?shop=shelf`, `counter`, `aisle` or `corner` (`films.html#edit-card` goes to `?shop=counter&edit=card`) |
| `js/street3d-props.js` | One signature 3D detail for each themed room (teddy bears and lace, cobweb and spider, steel shelves with a reflection and screws, logs, bricks, pipe, mushroom and coin, a round character eating blue dots and a power pellet); built by `applyRoomAccent` |
| `js/street3d-gray.js` | Noir: black and white in the shaders of the scene only (the HTML over it keeps its colours); a box you point at or focus keeps its poster in colour |
| `js/street3d-aisle.js` | The catalogue as an aisle of the 3D shop: two facing shelf units, the sign, the filter bar over `js/catalogue-query.js`, pages as stretches of the aisle |
| `js/street3d-corner.js` | Your films as a corner of the 3D shop: your card framed on the wall, the stats on a chalkboard, your rated films on the right wall |
| `js/catalogue-query.js` | `DiscoCatalogueQuery`: what the catalogue asks for (search, director, decade, genres, sort, page) and what comes back, shared by `catalogue.js` and the 3D aisle, tested with Node |
| `js/card-editor.js` | `DiscoCardEditor`: the *Edit your card* and *Edit favourite genres* forms, shared by `films.html` (dialogs) and the papers on the desk of the 3D counter, tested with Node |
| `js/street3d.js` | The 3D street (ES module, Three.js from `vendor/`): facade, doors, shop window, hall and desk, day/night, rain, camera walks. Loaded with `import()` only when 3D is allowed |
| `vendor/` | Libraries served from our own origin (Three.js r152, MIT licence), see `vendor/README.md` |
| `catalogue.js` | Catalogue behaviour: filters (bottom sheet on a phone) and the page of boxes over `js/catalogue-query.js` (`GET /movies`), "Seen" stickers through the store, the DVD case, Surprise me |
| `onboarding.js` | Onboarding behaviour: genres step, poster grid (hover stars / tap sheet), stamp card, all through `js/store.js` |
| `films.js` | Your films behaviour, all member data through `js/store.js`; the two dialogs are filled by `js/card-editor.js` |
| `profile.js` | Page script of the old My profile page; no page loads it any more |
| `styles/tokens.css` | Colours and fonts of each room and mode (CSS custom properties) |
| `styles/fonts.css` | `@font-face` of the self-hosted fonts used by every room |
| `styles/rooms/<id>.css` | One file per themed room (Coquette, Noir, Haunted, Punk, Cottage, Retro · Platformer, Retro · Maze): its fonts (`@font-face`) and the decorations built into the header, shelf and member card. Loaded only while the room is shown (the inline script in each page's `<head>`, `js/theme.js` and `js/card.js` add the `<link>`) |
| `styles/base.css` | Reset, page, typography, links, buttons, form fields, focus ring, reduced motion |
| `styles/components.css` | Header, footer, panels, chips, badges, post-it, TOP sticker, toasts, states (VHS), bottom sheet, posters, cards, catalogue rows, entry sign, counter (fan, application form), the temporary profile screen, mobile layout |
| `fonts/` | Self-hosted fonts (`.woff2`) with their licences, see `fonts/README.md` |
| `js/config.js` | `DiscoConfig`: flags (`store`, `street3d`, `street3dDefault`, `view`, `music`, `themedRooms`, `pages.*`: `shelf`, `members`, `films` and `onboarding` are all on), tested with Node |
| `js/rooms.js` | `DiscoRooms`: the 12 rooms (name, fonts, `ready`, `themed`), `list`, `resolveRoom`, `displayName`, `cssPath`, tested with Node |
| `js/rooms-deco.js` | `DiscoDeco`: `cobwebPath(size, seed)` (the Haunted cobweb: 7 threads, 5 sagging rows), `cobwebSvg`, `spiderAnchor`; in the browser it sets the `--web-*` and `--spider-*` CSS variables used by `styles/rooms/haunted.css`; tested with Node |
| `js/theme.js` | `DiscoTheme`: dark / light mode and room on `<html>`, theme button, tested with Node |
| `js/street3d-welcome.js` | The New members corner of the 3D shop: the stamp board, the "Pick your aisles" paper and the tasting shelf (onboarding in 3D) |
| `js/onboarding-session.js` | `DiscoOnboardingSession`: what the onboarding keeps track of (queue of films, skipped, rated, search, stamps), shared by `onboarding.js` and the 3D corner; tested with Node |
| `js/music.js` | `DiscoMusic`: lo-fi music generated with Web Audio (a flavour per room, a mix per place, two bells), off by default; the pure helpers (`flavourFor`, `mixFor`, `validateTracks`, `crossfadeGains`, `rampValues`, `buildPattern`, ...) tested with Node |
| `audio/tracks.json` | one entry per music flavour (`general` plus the 7 themed rooms): a generated preset or a royalty-free file |
| `js/shell.js` | `DiscoShell`: shared header (theme button, member chip and its menu, Sign in / Become a member for guests, and, on mobile, the Menu button), footer, toasts and `flash` (a toast for the next page); menu items, guest actions and `takeFlash` tested with Node |
| `js/member.js` | `DiscoMember`: member helpers without HTML (`tasteOf`, `formatSince`, `displayNameOf`, the 13 avatars, sign-up / card / rating checks), tested with Node |
| `js/store.js` | `DiscoStore`: the only door to members and ratings (real API by default, mock for tests and plan B), tested with Node |
| `js/card.js` | `DiscoCard`: the member card (`render`, `print`) |
| `js/counter.js` | `DiscoCounter`: counter helpers without HTML (`validateApplication`, `fieldErrorsFrom`, `fanLayout`, `avatarLabel`, `welcomeText`, `carryParams`), tested with Node |
| `js/states.js` | `DiscoStates`: loading (VHS rewinding), empty and "shop closed" states; the copy is tested with Node |
| `js/sheet.js` | `DiscoSheet`: bottom sheet (mobile menu, the DVD overlay on mobile); focus order tested with Node |
| `js/logic.js` | Page logic without HTML (payload, cards, messages, TOP sticker rule `hasTopSticker`, DVD overlay helpers `formatRuntime`, `trailerUrl`, `firstSentence`, `neighbourIndex`, `pickDetails`, `mergeDetails`, `factsOf`, `toBoxMovie`; catalogue: `aisleTitle`, `genreButtonText`, `shelfText`, `ratingsById`, `seenSticker`), tested with Node |
| `js/shelf-logic.js` | `DiscoShelfLogic`: Your shelf without HTML (request from the filters, 8 + 12 shelves, subtitle, stamps to go, banner text, shelf titles), tested with Node |
| `js/box.js` | `DiscoBox`: the DVD box, a real 3D case (six faces, 135 : 190), title on hover / focus, TOP sticker; `ratingSticker` is the member's mustard sticker; `frontParts` is the front shared with the case in the hand |
| `js/dvd.js` | `DiscoDVD`: the DVD case, the movie page: one 3D object that zooms out of its shelf slot, turns in place, opens on its hinge with the film printed inside, poster disc for the trailer; bottom sheet on mobile |
| `js/physics.js` | `DiscoPhysics`: small pure physics for the case, rotations only (friction, `springAngle`, coast-then-spring, click or drag, tilt limit, disc angle, release speed), frame-rate independent, tested with Node |
| `js/case-logic.js` | `DiscoCaseLogic`: the case size (always 135 : 190), the disc label (poster or printed), rating stats and histogram, the "your rating" helpers; tested with Node |
| `js/stars.js` | `DiscoStars`: the single place that draws rating stars (half-star slider for members, `Members only` for guests, the optional `I've seen it` button) |
| `js/onboarding-logic.js` | `DiscoOnboarding`: stamps, next poster (no repeats), stamp turn, first step; tested with Node |
| `js/genres-picker.js` | `DiscoGenresPicker`: favourite-genre cards with line icons, 1 to 5 (`render`, `toggleGenre`), tested with Node |
| `js/surprise.js` | `DiscoSurprise`: Surprise me roulette; `pickSurprise` and `rouletteSteps` tested with Node |
| `js/poster.js` | Poster of a movie, or a generated cover when there is none |
| `js/session.js` | `RecsysSession` (Dídac): session persistence (`localStorage` `recsys.session`), used by the store; tested with Node |
| `js/profile.js` | `RecsysProfile`: helpers of the old My profile page; Your films uses its `profileErrorMessage`, tested with Node |
| `js/stats.js` | `DiscoStats`: Your films without HTML (the four stats, filters, sorts, at most 6 detail requests at a time), tested with Node |
| `js/avatar-picker.js` | `DiscoAvatarPicker`: the avatar and room choices, shared by the counter and Edit your card |
| `img/avatars/*.svg` | The 13 member avatars (member card, header chip) |
| `demo/team_seed.json` | The 6 demo team members: Dídac's API seeds them from this file; the store fills missing card fields from it and the mock uses it |
| `dev/rooms.html` | Dev only, not linked: every ready room × mode side by side (header, shelf boxes, banner, member card), with contrast ratios |
| `dev/cards.html` | Dev only, not linked: the six demo member cards, one card for every ready room (dark and light), the sizes and the print animation |
| `dev/controls.html` | Dev only, not linked: the stars (member and guest) and the genres picker, with a fake store |
| `tests/*.test.js` | Tests of `js/logic.js`, `js/config.js`, `js/shell.js`, `js/rooms.js`, `js/theme.js`, `js/states.js`, `js/sheet.js`, `js/session.js`, `js/profile.js`, `js/member.js`, `js/store.js`, `js/shelf-logic.js`, `js/stats.js`, `js/surprise.js`, `js/counter.js`, `js/genres-picker.js`, the DVD overlay helpers (`tests/dvd.test.js`), `js/physics.js` (`tests/physics.test.js`), `js/case-logic.js` (`tests/case-logic.test.js`) and the room colours |

## Open the page

The API serves this folder, so the page and the API share the same address
(no CORS settings needed). With the API running:

```bash
uvicorn api.main:app --reload
```

open http://127.0.0.1:8000/ in the browser (the entry sign).

Your shelf is at http://127.0.0.1:8000/shelf.html (the logo goes there).
The catalogue page is at http://127.0.0.1:8000/catalogue.html. Serving this folder and
`GET /movies` are done in the API (task #142, see `api/README.md`).

### Entry and counter (PR06, #249)

**Entry (`index.html`)** is the 2D shop sign: the logo, `Your neighbourhood video store`,
**Come in** (→ the counter) and **Just browsing** (→ the shelf as a guest; it never signs
anybody out), and the small links `Sign in · Continue as guest`. A member with a session
sees `Welcome back, <name>` and **Go to your shelf**. No header; the usual footer. This
page is also the fallback of the 3D street (next section).

### The 3D street (PR13, US6.10 #253)

On desktop the entry can be a 3D street (`js/street3d.js`, Three.js r152 from `vendor/`, no
CDN). The 2D sign above stays underneath as the fallback.

**When it runs.** On desktop the app **starts in 3D** unless the visitor chose 2D before.
`DiscoStreetLogic.canUse3D({ width, webgl, flag })` says the browser can do 3D (flag `street3d` on,
window at least 900 px wide, WebGL works) and `shouldStart3D(...)` adds that the view is `"3d"`.
Otherwise (flag off, narrow window, no WebGL, view 2D) the pages are exactly the 2D ones. If anything
throws while it starts, the WebGL context is lost later, or the scene is not ready in **8 seconds**,
`entry.js` logs to the console and shows the 2D page, silently (for that tab only: the saved choice is
not touched). Meanwhile the page shows `Opening the store…`, and `index.html` starts downloading
Three.js (`modulepreload`) before the page scripts run. Nothing from another domain is loaded.

**The 2D / 3D switch.** A small button in the header, next to the sun / moon button (`js/shell.js`,
logic in `js/view.js`): a cube icon with the text "3D" for screen readers when you are in 2D, a flat
icon with "2D" when you are in 3D. It is shown only where the browser can do 3D, on every page with a
header. It saves the choice in this browser (`localStorage` "disco.view") and walks you to the
equivalent place (`DiscoStreetLogic.threeDHref` / `twoDHref`):

| 2D page | 3D place |
|---|---|
| `index.html` | the street |
| `members.html` | the counter (`index.html?shop=counter`) |
| `shelf.html` | the shelf wall (`index.html?shop=shelf`) |
| `catalogue.html` | the catalogue aisle (`index.html?shop=aisle`) |
| `films.html` | your films corner (`index.html?shop=corner`); `films.html#edit-card` is your card at the counter (`?shop=counter&edit=card`) |
| any other page | the street |

`shelf.html` and `members.html` send you to the 3D place when 3D is the view
(`js/shop-redirect.js`), so every link to them lands in 3D. The 2D sign has no header, so it has a
small **Walk in 3D** button.

**Flags and tests.** `js/config.js`: `street3d: true` means "the switch is offered", and
`street3dDefault: "3d"` is the view before the visitor chooses. `?street3d=on` or `?street3d=off`
in the address overrides both for a test (kept for the tab in `sessionStorage` "disco.street3d"; the
switch clears it). A 3D error is not that override: it only makes the tab 2D (`sessionStorage` "disco.street3d.failed"), the 2D / 3D
switch stays in the header, and pressing it tries 3D again.

**What you can do.**
- **Come in** (and **Sign in**): the doors swing open and the camera walks in, turns to the reception
  desk and glides to a view straight down at it, like at a table top. The counter of `members.html` lies
  on the desk as HTML: the six cards (full size text, slightly turned like cards dropped on a table; hover
  lifts one), the application form as a sheet of paper (Special Elite labels, lines to write on) with a
  fountain pen next to it, and Sign in as a smaller index card with a rubber-stamp button. The tabs (or a
  press on the paper that lies behind) bring the other paper to the front with a short slide; errors
  appear on the paper. A bell and a lamp stand on the desk. It is the same markup and code (`members.js`,
  `DiscoCounterPage.mount`), so signing in works exactly as in 2D. The whole desk is drawn for 1280 x 800
  and scaled to the window (`DiscoStreetLogic.deskScale`), so it never scrolls or gets cut.
  **← Back to the street** plays the walk in reverse and the doors close behind you.
- **Signed in at the counter**: `Welcome back, <name>`, the inside takes the colours of the member's room, and
  the camera walks along the shop to the **shelf wall** (the built-in library of the reference scene).
  A **new member** (just signed up) walks to the "New members" corner instead, then `onboarding.html` (2D).
- **Just browsing**: the camera walks along the pavement to the shop window and **stops** (the popular posters are
  in view). Nothing happens by itself: **Step inside** opens the doors and walks in to the counter (the same view
  as Come in), **← Back to the street** walks back. At the counter a guest also has a small sign next to the bell,
  *Just browsing — show me tonight's popular films*, which walks to the shelf wall with *Popular tonight*. A small
  yellow sign on that shelf invites guests to become a member: click it and the camera walks back to the counter.
- A member with a session sees **Go to your shelf**: through the door and to the shelf wall.
- **The shelf wall** (`js/street3d-shop.js`): *Staff picks for you* on the upper board, *Also worth a look*
  below (a guest or a thin card gets one *Popular tonight* list split over both boards). Stroll with the
  scroll wheel / trackpad, the ← → keys or by dragging (smooth, with inertia, it stops at the ends). A box
  tilts out when you point at it; a click opens the usual DVD case (`DiscoDVD.open`), which flies out of
  the box. When you close it after rating, the wall is restocked (`Your shelf has been restocked`). A hidden
  list of buttons (one per film) lets the keyboard and screen readers reach every film.
- **The bar** over the shelf: the subtitle (`Curated for Carla` / `Popular tonight`), **Filters** (the six moods and
  the genre list, from `js/shelf-logic.js`; a change restocks the wall with a short animation), the active
  filter chip, **Catalogue**, and (for a member with a thin card) the stamps reminder that walks to the corner.
- **The 3D navigation** (in the header, in place of its Your shelf, Catalogue and Your films links, same style, current place marked active; `DiscoStreetLogic.navItems`): **← Street · Counter · Your shelf (Popular shelf for a
  guest) · Catalogue · Your films** (members only). Each button walks the camera there, from wherever you are, along the same
  stops every time (`routeSteps`: through the door and back out, with the doors opening and closing, or through the middle of the
  shop, or down the aisle to the corner). The place you are in is marked (`aria-current`). Reduced motion: every walk is still
  there, 25% shorter. The header links (Your shelf, Catalogue, Your films, Edit your card) do the same walks.
  The header stays **one row**, like the 2D header (class `site-header--3d`, `styles/components.css`): logo on the left, the places in
  the middle, member chip + 2D / 3D switch + sun / moon on the right. Between about 900 and 1200 px the labels get short
  (`Shelf`, `Films`; the full name is the `aria-label` and the `title`) and the logo smaller; below 1050 px a guest's *Sign in* link is
  left out (the Counter is one click away). The room decorations of the header (drips, web, lace) stay behind it as in 2D.
- **Catalogue aisle** (`js/street3d-aisle.js`): two facing shelf units between the door and the desk, a hanging sign like the 2D
  heading (`The whole shop`, `Aisle · Sci-Fi`, `Aisle · Sci-Fi +2`). The 20 films of a page of `GET /movies` stand on them as DVD
  boxes with posters, the TOP and *Seen ★4* stickers of the 2D catalogue. The camera looks at one unit at a time: **Turn around**
  (or ↑ ↓) looks at the other; stroll along it with ← →, the wheel or by dragging. The bar (`js/catalogue-query.js`, the same as
  `catalogue.html`): **Filters** (search, Director, Decade, Genre checkboxes, Sort), `Shelf N of M` with ← →, **← Your shelf**.
  A change of filter restocks the shelves (the old boxes drop out, the new ones grow in) and the sign changes; the next page is
  the other stretch of the aisle, so the camera walks further down (and back with the page after). An empty answer is `This aisle
  is empty` with what was searched. A click opens the DVD case; closing it leaves you in the same spot.
- **Your films** (`js/street3d-corner.js`), at the back, down the aisle: your member card framed on the back wall (the real
  `js/card.js` markup, laid over the scene and scaled to the frame, in your room), the four stats of `js/stats.js` on a chalkboard,
  and your rated films on the right wall (14 at a time, `Shelf N of M`) with the mustard `4.5★` sticker. **Card and stats** /
  **Your films** turns the camera between the two walls. The bar is the one of `films.html` (All / Favourites 4★+ / Genre, Recent /
  Your rating / Title); re-rating in the DVD case reads the ratings again and the stats and the shelf follow.
  The bar is **one row** like the catalogue bar: `Your films` · All / Favourites (4★+) / Genre · sort · `← Shelf 1 of 2 →` · Card
  and stats · **Edit ▾** (a small menu: Edit your card, Edit favourite genres). All the bars over the scene (shelf, aisle, corner)
  never wrap: on windows under 1200 px the labels get short (`4★+`, `1/2`, `⟲ Card`, `← Shelf`; the full name is the
  `aria-label`), and messages (`Rewinding…`, `This aisle is empty…`) appear in a line under the row.
- **Edit your card at the counter** (header menu, Your films, or `films.html#edit-card`): the counter shows **your card big in the
  middle** and the tools as paper on the sides (`js/card-editor.js`): name (up to 20), room, avatar, Save / Cancel, and a second
  paper with **Edit favourite genres**. Picking a room changes the card AND the whole shop around you, live. Save: a toast
  and back to where you came from; Cancel or Esc: back, and the shop returns to the room of your card.
- **Click anywhere or press any key** while the camera moves: it jumps to the end.
- **Day / night is the theme**: the sun/moon button of the header changes it live (`data-mode`).
- The header (logo, member chip and menu, sun/moon) stays over the scene. *Switch member* and
  *Become a member* walk to the counter; *Sign out* reloads the page as a guest on the 3D shelf;
  Every "Your shelf" link brings you back to
  the 3D shelf at the same spot on the wall (`js/shop-redirect.js` sends `shelf.html` to
  `index.html?shop=shelf`; where you stood and the filter are kept in `sessionStorage` "disco.spot").
- The footer shows `3D street made with Three.js`.
- **2D switch** (header, always there in 3D): the 2D counter or the 2D shelf or the 2D sign, and it remembers 2D
  for this browser (see "The 2D / 3D switch" above).

**Cameras of the walls.** The shelf wall camera stands at x -2.35, height 1.74, looking at the wall at height 2.0 (lens 46°). The
aisle camera stands in the middle of the aisle (x 3.46, height 1.76, lens 58°) and the corner camera stands at the same x and
height with the same lens, so the boxes of the aisle and of the corner (both stand 1.54 m from the camera, on the same two
heights) have the same size. The corner camera is in the middle of the films wall; to look at the card and the chalkboard it walks
back from the back wall (`CORNER.zCard`) so that both fit. These numbers are in `js/street-logic.js` and `js/street3d.js` (tested).

**The footer in the 3D shop** is one slim line (about 25 px). The TMDB statement is always there (it is required); the Three.js
credit, the team and the model give way when the window gets narrower.

**One detail for each themed room (Phase 2b).** `DiscoStreetLogic.roomProps(roomId)` says what a room adds
and `js/street3d-props.js` builds it, at the two ends of the shelf boards (where you arrive and where the
stroll ends), on the front lip of the boards or on the desk. Colours come from the room tokens
(`propColors`). Plain rooms add nothing. Live: it changes with the room or the sun/moon button.

| Room | Detail |
|---|---|
| Coquette | a small teddy bear (round body, head, ears, muzzle, arms, legs, a bow on the neck) on the door end of each board, lace on the edge of the desk |
| Noir | the inside in black and white, posters too, done in the shaders of the 3D scene (`js/street3d-gray.js`) while you are inside. There is no CSS filter: the cards, papers, room picker, DVD case, bars and header stay in colour. The box you point at (or focus) shows its poster in colour, like in the 2D Noir room |
| Haunted | cobwebs in two shelf corners (`cobwebPath` of `js/rooms-deco.js`), a spider on a thread (it swings; still with reduced motion) |
| Punk | brushed-steel boards with round slotted screws (instanced) and a cheap reflection: a small studio made into an environment map (PMREM), used only by the steel |
| Cottage | log shelves and a wood plaque for the shelf titles |
| Retro Platformer | brick shelf ends, a green warp pipe, a red mushroom with white spots and a floating coin (it turns; faces you with reduced motion). Generic shapes only |
| Retro Maze | a round yellow character with its mouth open, facing a row of small blue dots, and a power pellet at the end of each board (the pellet swells softly; plain with reduced motion). Generic shapes only |

**The inside follows the room (Phase 2a).** The counter, floor, walls, ceiling, shelves and the warm light take the
colours of the member's room, dark or light, all 12 rooms; guests get Walnut. The colours are read from the
custom properties of `styles/tokens.css` with a probe element (`<div data-room data-mode>`), never copied into the
JavaScript; `DiscoStreetLogic.roomLook(tokens, mode)` (tested for every room) turns them into material colours.
It updates live when the room (*Edit your card*) or the theme changes. The street and the facade stay the same
for everybody.

**Day and night.** Day uses ACES tone mapping at exposure 0.82, a low sky light and one warm, low sun from the side (so the
facade has light and shade) plus soft blob shadows; the shop windows have a slight tint and a faint reflection, the shop
seen through them is darker and warmer than the street, and the "Open" neon is off (crisp pale letters). Inside the shop the sky
light is dimmed. Night is unchanged.

**Reduced motion** keeps the 3D street and **every walk and door animation**, along the same paths, only 25% shorter
(`DiscoStreetLogic.flightSeconds`), and there is no idle sway of the camera. Rain, lamps, neon and the cat stay
(rain sparser and slower, the neon only glows, never more than 3 flashes a second, a test checks it).

**Performance choices.** Pixel ratio capped at 1.5, no shadow maps, static geometry merged into one mesh per material,
8 point lights, the street built from small canvas textures, **one texture atlas for all the posters** (cells of
256 × 384, drawn as the posters arrive and uploaded at most 6 times a second) and one material and one draw call
per DVD box, the loop stops while the tab is hidden, while the DVD case is open and after the fade, and
the renderer is disposed when you leave. The DVD case and the shelf logic load only when the shelf is needed.

**Hooks.** `window.DiscoStreet.onAmbience(trackId, { mode })` is called with `"street"` outside and
`"shop"` inside; the sound itself is `js/music.js` (see **Lo-fi music** below).
`window.DiscoStreet.applyRoomAccent(roomId)` is the single entry point that puts a room on the inside of the
shop (`null` goes back to the member's room); Phase 2b hangs the signature props of the themed rooms on it.

**Counter (`members.html`)**:

- **The team cards**: the 6 demo members (`DiscoStore.demoMembers()`) as member cards,
  fanned out (`DiscoCounter.fanLayout`), each in its own room (rooms that are not ready
  yet show Walnut until PR12). Hover or focus lifts a card; click / Enter / Space signs in
  as that member (no password) and opens the shelf with the toast `Welcome back, <name>`
  (`DiscoShell.flash`, kept in `sessionStorage` `disco.flash` for the next page). Below
  640 px the cards are a row you scroll sideways.
- **Sign in**: username and password; errors under the fields (`Wrong username or
  password.` for a 401).
- **Become a member**: a paper application form in Special Elite: *Name on card*
  (optional, ≤ 20), *Username* (3–20 letters, numbers, `_`), *Password* (8+) and *Repeat
  password*, *Room* (ready rooms only) with a live card preview, *Avatar* (13 images, no
  names; native radio groups, so the arrow keys work, `aria-label="Fox avatar"`). The
  notice `No email, no recovery: keep your password safe.` Errors next to each field: the
  page checks first (`DiscoCounter.validateApplication`, the same rules as the store) and
  then shows the store's `{status, detail, field}` (`That username is taken.` for a 409).
  After sign-up the card prints (`DiscoCard.print`) and **Start your card** goes to
  onboarding (`onboarding.html`).
- Signing in as somebody else signs out the current member first, so a demo session is
  reset by the API.
- Only in mock mode (`?store=mock`): `Demo mode: new accounts are saved in this browser only.`
- `members.html#sign-in` and `members.html#join` put the cursor in the first field. Links
  between the entry, the counter and the shelf keep `?store=` and `?api=`.

**Header.** A guest sees **Sign in** and **Become a member** (also in the mobile Menu
sheet); a member's *Switch member* goes to the counter.

### For Dídac (#189)

The counter replaces the temporary sign-in panel of `index.html` (Guest / Demo users /
Log in / Sign up) and its `app.js`. Your `js/session.js` stays: the store keeps the token
with it (`recsys.session`). The header no longer has the hidden `#session-bar`; the
member chip and the counter replace it (`renderTopbarSession` stays in `session.js`, but
no page calls it since PR09).

| Page action | Store method | Endpoint |
|---|---|---|
| Team cards | `demoMembers()` | `GET /auth/demo-users` (card fields it does not send come from `demo/team_seed.json`) |
| Click a team card | `signInDemo(demo_id)` | `POST /auth/demo` |
| Sign in | `signIn({username, password})` | `POST /auth/login` (401 → `Wrong username or password.`) |
| Become a member | `signUp({username, password, display_name?, card_style, avatar})` | `POST /auth/signup` (409 → `That username is taken.`, 422 → the message next to its field) |
| Switch member, Sign out | `signOut()` | `POST /auth/logout` (a demo member goes back to the seed) |
| Who is here | `current()` | none (the saved session) |

Nice to have from the API: a `taste` field in `GET /auth/demo-users` (the team cards show
`still deciding` because the seed ratings have no genres).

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
*Switch member* (→ the counter, `members.html`) and *Sign out*. *Edit your card* goes to
`films.html#edit-card`. A guest sees **Sign in** and **Become a member**
(both at the counter). Esc or a click outside closes the menu.

**Card preview (dev).** http://127.0.0.1:8000/dev/cards.html shows the six demo cards in
dark and light, the three sizes and the print animation.

### Your shelf (`shelf.html`, US6.10 #248)

The home of the shop, for members and guests (`01_DESIGN.md` §8).

- **Who is here:** `DiscoStore.me()`. A member sees `Curated for <name>` and two shelves,
  **Staff picks for you** (first 10) and **Also worth a look** (next 10; the model is evaluated at k = 10). A guest sees
  `Popular tonight`, one shelf **Popular tonight** and a post-it sign. The words
  "Become a member" in the sign link to the counter (`members.html`).
- **Request:** `DiscoStore.recommend({n: 20, mood | genre})`. The store adds the member's
  saved ratings (Bearer token; in mock mode the ratings go in the body).
- **Filters:** the **Filters** button opens the 6 mood pills (`GET /moods`) and the genre
  dropdown (`GET /genres`). Choosing a mood clears the genre and the other way round;
  clicking the active mood again turns it off. The active filter shows as a chip
  (`Mood: relaxed ×`); × clears it.
- **DVD boxes** (`js/box.js`): real buttons named "Title (Year)"; title and year show on
  hover / focus. The **TOP sticker** (a small label, 30 to 34 px on a box, 44 to 52 px on the open case) shows only with `mean_rating ≥ 4.2` and `n_ratings ≥ 50`;
  `POST /recommend` does not send those fields yet, so no sticker on the shelf for now.
- **Opening a film:** `openMovie(movie, list, index)` opens the DVD case (below): the box
  flies out of its slot and back into it. When it closes after a rating
  (`onClose({ratedSomething})`) the shelf is restocked.
- **Surprise me** (floating, bottom-right; the page ends with empty room under the footer so the button never covers the last box): a light runs over the visible boxes for about 2 s, then a
  random film opens. With *Reduce motion* it opens straight away.
- **Stamps banner (#193):** members below `onboarding_target` ratings (10) see
  `N stamps to go — finish your card or browse the catalogue` (`1 stamp to go` in the
  singular) above the shelf. "finish your card" links to `onboarding.html`, which resumes
  where they left (step 2 and the stamps already filled). The **×** button hides it for
  this session only (`sessionStorage`, key `disco.stampsBannerDismissed`).
- **Below the target nothing is "your pick":** the films are the popular ones, in one shelf
  titled `Popular tonight — your picks will appear as you rate`, and the line under the
  header says `Popular tonight`. The same happens with a full card but 0 liked films
  (no `personal` film in `/recommend`). `Staff picks for you` and `Also worth a look`
  only appear with a full card and personal films (`DiscoShelfLogic.shelfTitles`).
- **Restock:** `DiscoShelfPage.refreshShelf({toast: true})` asks again and shows the toast
  `Your shelf has been restocked` (PR08 calls it after rating). The old shelf stays on
  screen until the new one arrives.
- **States:** `Rewinding…` while loading, `This shelf is empty` when nothing comes back,
  and the closed-shop error with **Try again** when the API cannot be reached.
- **Footer:** `Model: <model_name> v<model_version>` from the answer.
- **Mobile (< 640 px):** 2 columns, no angle, title always under the box.

To try it in the console: `await DiscoStore.signInDemo("carla")` then reload for a member,
`await DiscoStore.signOut()` then reload for a guest.


### Your films (`films.html`, US6.10 #250)

The member's shelf at home (`01_DESIGN.md` §12). A guest is sent to the counter.

- **Card:** the big member card with **Taste** from the ratings of 4★ or more.
- **Four stats:** films rated and average; rating spread (0.5 to 5); tougher or kinder than
  the shop (your rating − `mean_rating`, under 0.1 is "You agree with the shop"); hours of
  cinema (`runtime_min`).
- **Films:** *Shelf* (DVD boxes) or *Grid* (rows), each with a mustard sticker with your
  rating. Filters **All / Favourites (4★+) / Genre**, sort **Recent / Your rating / Title**.
  "Recent" is the order of `GET /me/ratings` (newest first).
- **Re-rate or remove a rating:** open the film (DVD case, `js/stars.js`); the page reads the
  ratings again when the case closes.
- **Edit your card** (also from the header menu, `films.html#edit-card`): name, room with a
  live card preview, avatar. The username cannot be changed. The card, the header chip and
  the room change at once.
- **Edit favourite genres:** the genre cards, 1 to 5.

#### For Dídac (#190)

`profile.html` now only redirects to `films.html`. Everything it did is on the new page:
ratings (list, change, remove), favourite genres, the guest and error states. This page
calls only the store:

| Store method | Endpoint |
|---|---|
| `me()` | `GET /me` |
| `ratings()` | `GET /me/ratings` |
| `movieDetails(id)` | `GET /movies/{id}` (one per rated film, 6 at a time, cached for the page) |
| `similar(id, 3)` (DVD case) | `GET /movies/{id}/similar` |
| `rate` / `unrate` (DVD case) | `PUT` / `DELETE /me/ratings/{id}` |
| `updateCard` | `PUT /me/card` (only the changed fields) |
| `setGenres` | `PUT /me/genres` |

Plus `GET /genres` for the genre cards. The session stays in your `js/session.js`.
No API change is needed.

### DVD case, the movie page (`js/dvd.js`, US6.15 #199)

`DiscoDVD.open(list, index, {onClose, canRate, boxFor, renderStars})` opens `list[index]`.
The shelf, Your films and the catalogue use it.

**One 3D object from start to end** (CSS 3D on real DOM, so the text stays real and
accessible; no Three.js). It is never replaced by a pop-up panel, and it uses the screen:
around it there is only a light dim, a small **×** at the top right and a **Turn over**
pill at the bottom (both float, they take no room from the case).

- **Shape:** always a real DVD case, 135 : 190 (`DiscoCaseLogic.caseSize`: the height is a
  multiple of 38 px, so the size is whole pixels and the ratio exact). The open case
  (two halves of the closed size) fills the window with small margins: 48 px above and
  below, 40 px at the sides (about 684 px high on a 1440 × 800 window).
- **The same box on the shelf and in the hand:** the shelf box is already a 3D case (six
  faces), with the same shape, the same thickness (10 % of the width), the same coloured
  side and the same front (`DiscoBox.frontParts`). The case in the hand takes off exactly
  where and how the box stands (at rest or lifted by the hover, read with
  `poseFromMatrix`), turns to the front while it flies, and lands the same way, so the
  swap between the two cannot be seen. After landing the box lifts again if it has the
  focus or the pointer. Below 640 px the box is flat, with the title under it.
- **Click 1 (grab):** the box flies from its shelf slot to the centre (FLIP), closed;
  its slot stays empty while the case is out. Faces: the poster (or the generated cover) in
  front, the back cover (title, year · runtime · director, first line of the synopsis,
  genres, the Disco Loco strip), the spine with the title, dark plastic edges. A small
  caption `Drag to turn · click to open` fades out after the first touch.
- **Click 2 (open, or Enter):** the case faces front, then the cover swings open on its
  spine hinge while the case slides half a case so the open spread stays centred: one
  motion. The inside of the cover (left) has the film printed on it, rendered from the
  start and scrolling inside itself: title + TOP sticker, year · runtime · director,
  **rating stats**, **your rating**, genres, synopsis with **More**, the post-it `Staff pick
  · because you liked <title>`, **If you like this** (3 similar boxes; a click closes the
  cover, shows that film and opens it again, in the same case). Details that come later
  fill in place (`Rewinding…`). The right half is the tray: the **disc rises** a little
  out of it and starts its slow spin.
- **Close** (a click outside the case, the **×**, or Esc) is the **exact reverse**: the
  disc goes down, the cover swings closed on the same path and the spread slides back,
  then the case flies back into its shelf slot and the box is there again (in the same
  frame: no flicker). Focus goes back to that box. A close during the flight or the
  swing turns them round from where they are.
- **How it moves:** the flight, the swing, the slide and the disc rise are **Web
  Animations** (`element.animate`), with keyframes from `DiscoCaseLogic` (`flightFrames`,
  `swingFrames`, `spreadFrames`). The `Animation` objects are kept and reversed to close;
  the flight back plays the same frames backwards (`reversed`) with the mirrored easing
  (`mirrorEasing`). Timings: flight 500 ms, swing 700 ms, the same backwards. No CSS
  transitions are used for them, so the reduced-motion rules of `base.css` do not cut
  them. `transform-origin` is set once in the CSS and never changes. While an animation
  plays, other clicks and keys wait (`ctx.busy`); Close does not.
- **Turning, rotations only** (`js/physics.js`): drag the closed case (or the tray of the
  open case) to turn it around its own centre (`.dvd-tilt`): Y free, X inside ±25°. On
  release it keeps turning with friction; when it has slowed down it settles on its
  **front or its back, whichever is nearer** (`restAfterCoast`), flat. **Turn over** (or T)
  turns it to the other face. Its centre never moves. One `requestAnimationFrame` loop,
  frame-rate independent, stopped when nothing moves or the tab is hidden.
- **The disc:** the label is the **film poster** cropped in a circle, with a clear ring and
  the hole; without a poster, the printed label (title, year, genre colours, `Disco
  Loco`). The sheen on top stays still. Drag spins it around its centre (no move at all);
  on release it keeps the speed and slows back to the idle spin. A click without drag
  (< 4 px) opens the YouTube search `<title> <year> trailer` in a new tab; a drag never
  does. **Space** stops / starts the idle spin.
- **Rating stats:** the average (`★ 4.2`), the number of ratings in words (`35K ratings`)
  and, when the API gives `rating_histogram`, 10 thin bars (0.5 to 5) in the room's accent
  colour. The API gives it only when it runs on the full ratings; with the precomputed
  files (online, and locally when `artifacts/serving` exists) it is `null` and the case
  shows only the average and the count.
- **Your rating** (`js/stars.js`, `DiscoStars`, the single place that draws stars; a page
  can still pass its own `renderStars`): members get a half-star slider (0.5 to 5; each
  star is a 44 × 44 px target) with their rating from `GET /movies/{id}` (`my_rating`).
  Hover shows the value, a click saves it; keys ← → ↑ ↓ change it, Home / End, **Enter**
  saves. **Remove** deletes it. Saving goes through `DiscoStore.rate` / `unrate`; the toast
  says `Rated ★4 — it leaves your shelf`, and on close `ratedSomething: true` makes the
  shelf restock. Guests see dimmed stars, `Members only` and **Become a member**.
- **Keys:** closed: ← → turn 30°, ↑ ↓ tilt, Enter opens, T turns over, Esc closes. Open:
  T or Enter (when the focus is not on a button or link) turns over, Space stops / starts
  the disc, Esc closes. Tab stays inside.
- **Reduced motion** (macOS "Reduce motion", Rebeca's decision): the same 3D case, the
  same flight, swing and reverse (about 70 % of the time, never 0, never a fade instead).
  Only these change: no idle spin of the disc, a softer disc rise, and inertia that
  stops sooner.
- **Mobile (< 640 px):** a bottom sheet (`DiscoSheet`), in this order: poster + title (+ a
  small poster disc that spins in place), year/runtime/director, rating stats, synopsis,
  post-it, stars, **Watch the trailer**, similar films.
- **Data:** the case shows what the list already has at once. It then asks
  `DiscoStore.movieDetails(id, {title})` (`GET /movies/{id}`; if that answers 404/405,
  `GET /movies?search=<title>` and the same `movie_id`) and `DiscoStore.similar(id, 3)`
  (`GET /movies/{id}/similar?n=3`) in parallel. Missing fields are hidden (never "null").
  If a request fails, the known data stays and a small note shows only where something is
  missing. Answers are kept while the page is open, so a film opened again is not asked twice.

### Personal or popular

Each movie card has a badge, from the `source` field of each recommendation (API task #129):

- 🎯 **Personal**: it comes from the personalized model in use (known users).
- ⭐ **Popular**: it comes from the popularity fallback (guests, new users, or when no personalized model is loaded).

Above the cards the page shows **which model is in use**, e.g. "Model in use: recommender (version 3)",
from the `model_name` and `model_version` fields of the answer.

### Catalogue (`catalogue.html`, the aisles, US6.4 and US6.10 #251)

The **Catalogue** link in the header opens the shop's aisles. It shows the movies of
`GET /movies` (API task #142), 20 per page.

- **Aisle sign** (the heading): `The whole shop`, `Aisle · Sci-Fi` or `Aisle · Sci-Fi +2`
  (`aisleTitle`).
- **Filter bar** (in this order, the same in the 3D aisle): Search · Director · **Genre** · Decade · Sort. Search by title, director, decade, **Genre** (a dropdown with checkboxes:
  movies with **at least one** of the chosen genres; the label `Genre` is above it like the others and the button says `All genres`, `Sci-Fi` or
  `Sci-Fi +2`; "Clear genres" inside; "(no genres listed)" is not offered), **Sort** (*Most
  rated*, *Best rated*, *Newest*, *Oldest*). All work together; changing
  one goes back to the first page. There is only the grid: the shelf view of the catalogue is the 3D aisle.
- **Grid of covers:** 5 columns on desktop, 4 and 3 on a tablet, 2 on a phone. Each tile is
  the DVD box, the title (2 lines at most), year, average and number of ratings.
- **Already seen:** a member's rated movies have the mustard sticker `Seen ★4.5`
  (`DiscoStore.ratings()`, once per page load and again after rating in the case). Guests
  see none.
- **Opening a film:** a click on the tile opens the DVD case with the page as its list; it
  flies out of the box and back.
- **Surprise me** picks a random film of the current page.
- **Pages:** `Shelf 1 of 211` with ← → (`shelfText`).
- **States:** `Rewinding…`, `This aisle is empty` (with what was searched, "No movies found
  for …") and the closed-shop error with **Try again**.
- **Mobile (< 640 px):** the bar is behind a **Filters** button that opens a bottom sheet.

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

The sheet is a reusable component (the DVD overlay uses it on mobile):

```js
const sheet = DiscoSheet.open(contentEl, { label: "Menu", onClose });
sheet.close(); // or DiscoSheet.close()
```

It is a `role="dialog"` with `aria-modal`, focus stays inside (Tab / Shift+Tab go round),
Esc, the × button or a click on the dimmed page close it, and focus goes back to the button
that opened it.

### Stars, "I've seen it" and favourite genres (US6.6 #41)

- **Stars** (`js/stars.js`): the value is written next to them (`4.5★`). Arrows, Home and
  End change it, Enter saves; **Delete** or **Backspace** clears it, like **Remove**.
- **I've seen it** (in the DVD case, members only) saves nothing: it moves to the stars and
  asks `How was it? Rate it so we stop suggesting it.`, because a rating is how the API
  knows a film was seen. For a rated film it reads `Seen ★4`.
- When the case closes after any rating change, the shelf says `Your shelf has been restocked` once.
- **Favourite genres** (`js/genres-picker.js`): 1 to 5 cards, used on Your films and
  saved with `DiscoStore.setGenres` (`PUT /me/genres`). The onboarding (step 1) reuses it:

```js
slot.appendChild(DiscoGenresPicker.render({ genres, selected, min: 1, max: 5, onChange }));
```

## Onboarding (`onboarding.html`, US6.12 #192)

**Finish later** (top right, always visible) goes to `shelf.html`; the shelf then shows
the stamps banner. Coming back resumes: step 2 if the member has favourite genres (step 1
otherwise), with the stamps from `n_ratings` already filled.

A new member comes here from **Start your card** on the counter; the shelf banner
(`N stamps to go — finish your card`) links here too. A guest is sent to `members.html`.

1. **Pick your aisles**: the genres picker (1 to 5) and **Next** → `DiscoStore.setGenres`.
   A member who already has genres starts at step 2 (`DiscoOnboarding.stepFor`).
2. **Rate what you've seen**: 12 posters from `DiscoStore.onboardingMovies({n: 12, exclude})`.
   - Desktop: hover or keyboard focus shows the stars (`DiscoStars`, `compact` and `quiet`
     options: the stars are sliders) and **I haven't seen it**, which replaces that poster with
     the next one (never a repeat: `DiscoOnboarding.nextPoster`).
   - Touch or under 640 px: tap the poster → a bottom sheet with the stars and the same button.
   - **Load more films** adds 12 more. A clicked poster does not open the DVD case.
   - **Search to rate**: the box above the grid (`Search a film you've seen…`) starts at 2
     characters, waits 300 ms and calls `GET /movies?search=` (up to 12). The results replace
     the suggestions until you press **×**, **Back to suggestions** or Esc; the suggestions then
     come back as they were. Films already rated show their sticker and can be re-rated
     without a second stamp (`mergeRated`, `newStamps`). No "I haven't seen it" in results;
     only the latest query draws.
   - **The grid never moves under the pointer**: each tile has a fixed box (poster ratio, two
     lines of title), the overlay is `position: absolute` inside it and appears with CSS only
     (`:hover`, keyboard `:focus-visible`). A rating repaints its own tile and the stamp card,
     never the grid. In the overlay Delete removes a rating (no Remove button).
3. **Stamp card**: sticky on the right on desktop, fixed at the bottom on mobile. Each rating
   stamps the next box (a slight turn from `stampRotation`, the same every time; no animation
   with *Reduce motion*). Low ratings count. The card is the progress bar up to the target
   (`onboarding_target` of `/me`, 10): `role="progressbar"` with `aria-valuenow` and
   `aria-valuemax`, and the text `7 of 10`. Ratings the member already had start as stamps.
4. At the target: **`Card complete!`** (Shrikhand) and **Go to your shelf** → `shelf.html` with
   the toast `Your shelf has been restocked`.

"Finish later" and resuming come with #193.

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

**Themed rooms (PR12).** All seven are ready: Coquette, Noir, Haunted, Punk, Cottage, Retro · Platformer and Retro · Maze (flag `themedRooms` on in `js/config.js`). A themed room's decorations are scoped by `[data-room="<id>"]` in `styles/rooms/<id>.css`; the member card is scoped by `.member-card[data-room="<id>"]` because a card can show another room than the page. To finish a themed room: tokens in `tokens.css`, its CSS file, its id in the `themed` and `rooms` lists of the inline script of every page, `ready: true` in `js/rooms.js`.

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
Links to pages that do not exist yet stay hidden until their
flag in `js/config.js` (`pages.films`, `pages.onboarding`) is turned on. `pages.members`
is on since PR06 (Sign in, Become a member, Switch member). `pages.shelf` is on since PR05: *Your shelf* shows and the logo goes to `shelf.html`. The footer shows the TMDB credit, "Made by Team B1", the GitHub link and,
on the shelf, the model in use (`Model: <name> v<version>`).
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
them with a version, e.g. `shelf.js?v=6.10.44`: **change the `?v=` in every page when you
change a CSS or JS file**, so browsers load the new one. One shared version string for the
whole PR (the current one is `6.10.44`); new pages get the same `?v=`.

**Flags.** `js/config.js` (`window.DiscoConfig`). The accounts store uses the real API by
default; `?store=mock` in the address switches to the mock (plan B). `?street3d=on|off` forces the 3D
shop on or off for a test (the header 2D / 3D switch is the normal way).

## Walking without walls, and the New members corner

**Floor plan.** Every camera walk between two places goes through `routeWalk()` in `js/street3d.js`, which asks
`DiscoStreetLogic.navPath(from, to)` (`js/street-logic.js`) for the shortest way along a small graph of waypoints on the
open floor (`NAV_NODES`, `NAV_EDGES`: street, door, hall, desk, shelf, aisle, end of the aisle, your films, New members).
The walls and furniture are boxes in metres (`WALL_BOXES`, with a 0.15 m clearance; the camera flies over the desk at 2.4 m).
`tests/walking.test.js` checks that every waypoint is on open floor and that every route between every pair of places,
also from the shop window, stays out of every wall box. **When you add furniture, add its box to `WALL_BOXES`**; when you
add a place, add its waypoint and edges: the test then tells you if a walk would go through something.

**New members corner = onboarding in 3D** (`index.html?shop=welcome`, `js/street3d-welcome.js`). Back-left, left of the
desk, 3.8 m from the back wall (the whole board and the shelf fit at 1100, 1280 and 1440 px wide). On the wall the
stamp board shows the real progress (`onboarding_target` boxes, stamped = ratings; each new rating stamps the next box,
shorter with reduced motion). Step 1 (no favourite genres yet) is the "Pick your aisles" paper; step 2 is the tasting shelf
with 12 films: point at or focus a box and the stars and "I haven't seen it" appear over it (HTML, nothing moves), "Load more
films" restocks the shelf, the search field finds a film you remember. At the target the board says "Card complete!",
the desk bell rings (music on) and the camera walks to your shelf, which restocks (toast "Your shelf has been restocked").
"Finish later" walks back to your shelf. Brand-new members from the counter and "finish your card" on the shelf come here.
The camera is measured for the window (`welcomeView()` in `js/street-logic.js`, a real projection): the closest it can
stand with the top of the board below the bar and its note, the lowest boxes above the footer and the unit inside the window;
a short window makes it stand further back (tested for 1440×900, 1280×800, 1100×700 and shorter). After a rating the box keeps the
film for 0.6 s (0.3 s with reduced motion, the stamp is on the board at once), then swaps for the next film in the same slot, never
one already shown or rated (`swapCandidate` in `js/onboarding-logic.js`); this is only the corner, the shelf, aisle and Your
films keep rated films. The data side is `js/onboarding-session.js`, the same code as the 2D page (`onboarding.html`), which stays for mobile,
narrow windows and 2D. The header 2D / 3D switch maps `onboarding.html` ↔ the corner.

**Plaques** only say the short title ("Popular tonight", "Staff picks for you", "Also worth a look") and always fit:
`fitPlaqueText()` shrinks the text and, if needed, ends it with "…". The longer explanation is in the bar, next to "N stamps to go".

## Lo-fi music (`js/music.js`, #254)

Soft lo-fi music made in the browser with Web Audio: **no audio files, no network request for audio, no library**,
everything original. It is **off by default**; the speaker button in the header (and in the mobile Menu) turns it on,
the choice is kept in `sessionStorage` (`disco.music`) so the next page continues. If the browser blocks the sound
on the next page the speaker pulses gently (static with reduced motion) until it is clicked. The tab pauses the
music while it is hidden. One master level (about −18 dB, soft compressor, master low-pass), no slider.

**Room → flavour.** The member's room decides the flavour: tempo, key, chords, voices, one texture layer. Plain rooms
(Walnut, Ebony, Cherry, Linen, Lavender) and guests share `general`. Changing the room (Edit your card, Switch member,
Sign out) crossfades for 2 seconds. Mood and genre filters do **not** change the music.

| Flavour | BPM | Key | Voices | Texture |
|---|---|---|---|---|
| general | 78 | D major | e-piano chords, round bass, boom-bap | vinyl crackle |
| coquette | 74 | F major | music-box plucks, brushed drums | glockenspiel sparkle |
| noir | 70 | C minor | horn-like pad, walking bass, brushes and ride | rain on a window |
| haunted | 68 | A minor | theremin-like lead, half-time drums | wind and a creak |
| punk | 86 | E minor | overdriven chord stabs, tight drums | tape hiss |
| cottage | 72 | G major | plucked arpeggios (Karplus–Strong), shaker | fireplace and crickets |
| retro-platformer | 82 | C major | pulse lead and arpeggio, noise drums | soft bit-crush |
| retro-maze | 80 | A minor | triangle bass, pulse arpeggios, chip drums | soft bit-crush |

The melodies are short motifs generated from the chord tones with a seeded random generator, so each room always
sounds the same. **To change a flavour**, edit its `preset` in `audio/tracks.json` (tempo, `progression` of 4 chords of
2 bars, `chords`, `lead`, `arp`, `bass`, `drums`, `texture`, `seed`); a test checks the file.

**Place → mix.** `DiscoMusic.setPlace(place, seconds)`:

| Place | Mix |
|---|---|
| street | muffled (low-pass about 600 Hz, −8 dB) as if through the glass; light rain (night), traffic hum, a car now and then; birds by day |
| window | a bit clearer (1.2 kHz) |
| doors / walking in | the filter opens while you cross the threshold; the street fades behind you |
| counter | full, −2 dB |
| shelf, aisle | full |
| Your films | −3 dB, more reverb, softer drums |
| DVD case open | −6 dB while open, back in 0.8 s |

Night is a little darker and wetter, day a touch brighter. In 3D the walks tell the place (`opts.place` of `walk()` in
`js/street3d.js`); on 2D pages the page decides (`placeOfPage`).

**Bells** (only with the music on, never more than one a second): the **door bell** (a few quick tinkles) when the doors
open or close in 3D and on "Come in" of the 2D sign; the **counter bell** (one soft ding) when you pick a card, sign in
or print your card. The brass bell on the 3D desk is a button too ("Ring the bell").

**Swap a flavour for a royalty-free file.** Put the file in `web/audio/` (a loopable mp3, ogg, m4a or wav) and replace
the entry of that flavour in `audio/tracks.json`:

```json
"noir": { "type": "file", "src": "audio/noir-loop.mp3", "credit": "Author, licence (CC0), https://link" }
```

The file loops and crossfades like the generated music. `credit` is required: the footer then shows it instead of
"Music generated in your browser". Check the licence first, and never commit a file without one. No code change is needed.

## Flags in this release (`js/config.js`)

| Flag | Value | Meaning |
|---|---|---|
| `store` | `"api"` | Real accounts API through `js/store.js`. `?store=mock` in the address switches to the mock (plan B, Node tests). To go back to the API, remove `?store=mock` (or use `?store=api`): nothing else to change. |
| `street3d` | `true` | The 3D shop is available (desktop width and WebGL only). `?street3d=off` shows exactly the 2D app. |
| `street3dDefault` | `"3d"` | Visitors on desktop start in 3D; the header switch is kept in this browser. |
| `music` | `true` | The lo-fi speaker exists; the music itself is off until the visitor turns it on. |
| `themedRooms` | `true` | The seven themed rooms are offered (each also has `ready: true` in `js/rooms.js`). |
| `pages.shelf`, `pages.members`, `pages.films`, `pages.onboarding` | all `true` | Every page is on. |

## Test pages (`/dev/*`)

`dev/rooms.html`, `dev/cards.html` and `dev/controls.html` are test pages for the team. They are not linked from
the app, but they are served online too and that is on purpose. Rooms: every ready room × mode side by side with
contrast ratios. Cards: the six demo member cards and the print animation. Controls: the stars and the genres picker.

## Tests

Needs [Node.js](https://nodejs.org) 18 or newer (`brew install node` on macOS):

```bash
node --test web/tests/*.test.js
```
