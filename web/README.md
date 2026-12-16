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
| `POST /recommend` | Recommended movies |
| `GET /movies` | Catalogue page (one page of movies, filtered by title, genre, director and decade, in the chosen order) |

## Files

| File | What it is |
|---|---|
| `index.html` | Recommendations page: user ID or guest, genre or mood, results as cards |
| `catalogue.html` | Catalogue page: the movies of the catalogue, most rated first |
| `app.js` | Recommendations page behaviour: reads the form, calls the API, shows cards and messages |
| `catalogue.js` | Catalogue page behaviour: calls `GET /movies` and shows the list |
| `styles/tokens.css` | Colours and fonts of each room and mode (CSS custom properties) |
| `styles/fonts.css` | `@font-face` of the self-hosted fonts |
| `styles/base.css` | Reset, page, typography, links, buttons, form fields, focus ring, reduced motion |
| `styles/components.css` | Header, footer, panels, chips, badges, post-it, TOP sticker, toast, posters, cards, catalogue rows |
| `fonts/` | Self-hosted fonts (`.woff2`) with their licences, see `fonts/README.md` |
| `js/config.js` | `DiscoConfig`: flags (`store`, `street3d`, `music`, `themedRooms`, `pages.*`), tested with Node |
| `js/shell.js` | `DiscoShell`: shared header, footer and toasts |
| `js/logic.js` | Page logic without HTML (payload, cards, messages), tested with Node |
| `js/poster.js` | Poster of a movie, or a generated cover when there is none |
| `img/avatars/*.svg` | The 13 member avatars (used from PR05 on) |
| `demo/team_seed.json` | Demo team members for the counter page (used from PR06 on) |
| `tests/*.test.js` | Tests of `js/logic.js`, `js/config.js` and `js/shell.js` |

## Open the page

The API serves this folder, so the page and the API share the same address
(no CORS settings needed). With the API running:

```bash
uvicorn api.main:app --reload
```

open http://127.0.0.1:8000/ in the browser.

The catalogue page is at http://127.0.0.1:8000/catalogue.html. Serving this folder and
`GET /movies` are done in the API (task #142, see `api/README.md`).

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
- **Service not available**: says how to start it (`uvicorn api.main:app`).
- **Service too slow** (more than 5 seconds): asks to try again in a few moments.

## Look: rooms, modes and fonts

**Room and mode.** The colours come from attributes on `<html>`:

```html
<html lang="en" data-room="walnut" data-mode="dark">
```

- `data-room`: the colour theme ("room"). Only `walnut` exists now; more rooms come later.
- `data-mode`: `dark` or `light`. Both pages start in dark for now; the theme button
  (system setting, then the user's choice) comes in the next task.

`styles/tokens.css` has one block of CSS custom properties per room and mode
(`--bg`, `--surface`, `--header`, `--text`, `--muted`, `--logo`, `--accent`, `--stripe`,
`--sticker`, `--border`, …). The rest of the CSS only uses these variables, so a new room
is just a new block. Walnut dark is also the default (`:root`).

Text contrast (WCAG AA, 4.5:1 or more) in Walnut:

| Mode | `--text` on `--bg` / `--surface` | `--muted` on `--bg` / `--surface` |
|---|---|---|
| Dark | 14.5 / 12.6 | 6.2 / 5.5 |
| Light | 13.7 / 14.9 | 4.7 / 5.1 |

The light Walnut accent (`#a8741c`) is too light for text (3.5:1), so text and buttons use
`--accent-text` / `--button-bg` (`#8a5f14`, 4.8:1).

**Fonts.** Self-hosted in `fonts/` (`.woff2`, latin) with their licence files; see
`fonts/README.md`. Logo: Shrikhand. Titles: DM Serif Display. Post-it notes: Covered By Your
Grace. Technical data (year, rank, score, pages): Special Elite. Body text: the system font.

**Header and footer.** Each page has empty `<header id="site-header" data-active="catalogue">`
and `<footer id="site-footer">` placeholders and loads `js/shell.js` after them; the script
builds both by itself, so they never depend on the page script. `data-active` (`shelf`,
`catalogue`, `films`, or nothing) marks the link of the current page.
Links to pages that do not exist yet (*Your shelf*, *Your films*, *Become a member*) stay
hidden until their flag in `js/config.js` (`pages.shelf`, `pages.films`, `pages.members`)
is turned on. The footer shows the TMDB credit, "Made by Team B1", the GitHub link and,
on the recommendations page, the model in use (`Model: <name> v<version>`).
`DiscoShell.toast(text)` shows a short message at the bottom for 3 seconds.

**Browser cache.** The API serves these files without a `Cache-Control` header, so
Safari can keep using an old copy of a CSS or JS file after it changes. The pages link
them with a version, e.g. `app.js?v=6.10.1`: **change the `?v=` in both pages when you
change a CSS or JS file**, so browsers load the new one.

**Flags.** `js/config.js` (`window.DiscoConfig`). For testing, `?store=api` in the address
switches the accounts store to the real API (default `mock`).

## Tests

Needs [Node.js](https://nodejs.org) 18 or newer (`brew install node` on macOS):

```bash
node --test web/tests/*.test.js
```
