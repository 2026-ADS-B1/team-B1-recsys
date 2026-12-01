# Web app (JavaScript)

The user web app of the recommender, written in plain **HTML + CSS + JavaScript**
(no framework, nothing to build). It replaces the Streamlit app (`app/`), which stays
until this page does everything it did.

The page only talks to the recommendation API:

| Call | Used for |
|---|---|
| `GET /genres` | Genre selector |
| `GET /moods` | Mood selector |
| `POST /recommend` | Recommended movies |

## Files

| File | What it is |
|---|---|
| `index.html` | Recommendations page: user ID or guest, genre or mood, results as cards |
| `styles.css` | Look of the app |
| `app.js` | Page behaviour: reads the form, calls the API, shows cards and messages |
| `js/logic.js` | Page logic without HTML (payload, cards, messages), tested with Node |
| `tests/logic.test.js` | Tests of `js/logic.js` |

## Open the page

The API serves this folder, so the page and the API share the same address
(no CORS settings needed). With the API running:

```bash
uvicorn api.main:app --reload
```

open http://127.0.0.1:8000/ in the browser.

> Serving the folder from the API is done in the backend task
> "API: serve the JavaScript web app and catalogue endpoint GET /movies".

### Personal or popular

Each movie card has a badge, from the `source` field of each recommendation (API task #129):

- 🎯 **Personal**: it comes from the personalized model in use (known users).
- ⭐ **Popular**: it comes from the popularity fallback (guests, new users, or when no personalized model is loaded).

Above the cards the page shows **which model is in use**, e.g. "Model in use: recommender (version 3)",
from the `model_name` and `model_version` fields of the answer.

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
