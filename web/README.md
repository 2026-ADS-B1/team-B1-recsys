# Web app (JavaScript)

The user web app of the recommender, written in plain **HTML + CSS + JavaScript**
(no framework, nothing to build). It replaced the first Streamlit app (`app/`, US 7.2),
removed in v1.0 (#208) once this page did everything it did.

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

## Files

| File | What it is |
|---|---|
| `index.html` | Start & recommendations page: guest, demo users, log in or sign up, genre or mood, results as cards |
| `catalogue.html` | Catalogue page: the movies of the catalogue, most rated first |
| `profile.html` | My profile page: signed-in user's rated movies and favourite genres |
| `styles.css` | Look of the app |
| `app.js` | Start & recommendations page behaviour: handles entry modes, calls the API, shows cards and messages |
| `catalogue.js` | Catalogue page behaviour: calls `GET /movies` and shows the list |
| `profile.js` | My profile page behaviour: loads `/me` and `/me/ratings`, updates ratings and genres |
| `js/logic.js` | Page logic without HTML (payload, cards, messages), tested with Node |
| `js/session.js` | Session persistence (`localStorage`), auth validation, top-bar session & log out, tested with Node |
| `tests/logic.test.js` | Tests of `js/logic.js` |
| `tests/session.test.js` | Tests of `js/session.js` |
| `js/profile.js` | My profile page logic without HTML, tested with Node |
| `tests/logic.test.js` | Tests of `js/logic.js` |
| `tests/profile.test.js` | Tests of `js/profile.js` |

## Open the page

The API serves this folder, so the page and the API share the same address
(no CORS settings needed). With the API running:

```bash
uvicorn api.main:app --reload
```

open http://127.0.0.1:8000/ in the browser.

The catalogue page is at http://127.0.0.1:8000/catalogue.html. Serving this folder and
`GET /movies` are done in the API (task #142, see `api/README.md`).

### Start page & sessions (US6.11 / #189)

The start page (`index.html`) offers four ways to enter:

1. **Guest**: continue with no account and pick a genre or mood for popular recommendations.
2. **Demo users**: one button per seeded MovieLens demo user (from `GET /auth/demo-users`) showing their name and what they like; clicking signs in with no password.
3. **Log in**: sign in with username and password (`POST /auth/login`); wrong credentials show a clear inline message.
4. **Sign up**: create an account with optional display name, username (3–20 letters, numbers or `_`), and password (at least 8 characters); taken usernames show a clear inline message.

The signed session (`{token, user}` in `localStorage`) is kept when moving between `index.html` and `catalogue.html`, shown in the top bar, and cleared on **Log out** (`POST /auth/logout`).

### Personal or popular

Each movie card has a badge, from the `source` field of each recommendation (API task #129):

- 🎯 **Personal**: it comes from the personalized model in use (known users).
- ⭐ **Popular**: it comes from the popularity fallback (guests, new users, or when no personalized model is loaded).

Above the cards the page shows **which model is in use**, e.g. "Model in use: recommender (version 3)",
from the `model_name` and `model_version` fields of the answer.

### Catalogue

The **Catalogue** link in the top bar opens `catalogue.html`. It shows the movies of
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

## Tests

Needs [Node.js](https://nodejs.org) 18 or newer (`brew install node` on macOS):

```bash
node --test web/tests/*.test.js
```
