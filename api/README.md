# Recommendation API (US6.1 + US6.2, Sprint 1)

Small FastAPI service: you send a user, a genre or a mood, and it answers with the top movies
ordered from most to least recommended. It uses the team's popularity baseline
(`src/models/baseline.py`, `compute_movie_stats`).

## Start it

From the root of the repository (Python 3.10 or newer):

```bash
pip install -r api/requirements.txt
dvc pull                       # downloads the versioned data into data/raw/ml-32m/
uvicorn api.main:app --reload
```

Open http://127.0.0.1:8000/docs to see and try every endpoint.

By default, the service reads the versioned MovieLens 32M paths from `params.yaml`
(`data/raw/ml-32m/movies.csv` and `data/raw/ml-32m/ratings.csv`). If a data file is
missing, the service stops with a clear error telling you to run `dvc pull` (see
the root `README.md` for DVC credentials setup).
To use other files (for example the Parquet files of the pipeline), override them with:

| Variable | Default (in `params.yaml`) | Meaning |
|---|---|---|
| `RATINGS_PATH` | `data/raw/ml-32m/ratings.csv` | Ratings (`.dat`, `.csv` or `.parquet`) |
| `MOVIES_PATH` | `data/raw/ml-32m/movies.csv` | Movies with title and genres |

## Settings (`params.yaml`)

The service reads its settings from the `serving` section of `params.yaml`, at the
root of the repository. Change them there, not in the code:

```yaml
serving:
  movies_path: "data/raw/ml-32m/movies.csv"
  ratings_path: "data/raw/ml-32m/ratings.csv"
  movie_details_path: "data/movie_details/movie_details.parquet"  # posters, directors... (TMDB)
  min_ratings: 50   # a movie needs at least 50 ratings to be recommended
```

Only movies with at least `min_ratings` ratings are recommended, to all users, so
that a movie with a single 5-star rating doesn't top the list. New users (no
`user_id`) get the best-rated of those movies. For a quick test you can override it
with an environment variable: `MIN_RATINGS=20 uvicorn api.main:app`.
Set `PARAMS_PATH` to use another settings file.

## Which model is used

The model is chosen with environment variables when the service starts. To use a
different model, change the variables (or promote another model in MLflow) and
**restart the service**: no code changes are needed.

| Variable | Default | Meaning |
|---|---|---|
| `MODEL_SOURCE` | `baseline` | `baseline` = popularity baseline computed at startup. `mlflow` = model from the MLflow registry |
| `MODEL_NAME` | `registry.model_name` in params.yaml (`recommender`) | Registered model name (only with `MODEL_SOURCE=mlflow`) |
| `MODEL_ALIAS` | `registry.champion_alias` in params.yaml (`champion`) | Alias of the version to load, e.g. `champion` or `challenger` |
| `MLFLOW_TRACKING_URI` | `tracking.uri` in params.yaml (team DagsHub server) | Only to use another MLflow server, e.g. `http://localhost:5000` |

`GET /health` shows the model that is loaded, for example:

```json
{"status": "ok", "model": {"source": "mlflow", "name": "recommender", "alias": "champion", "version": "3"}}
```

Example with the team champion (mlflow is in `api/requirements.txt`). The server address comes from
`params.yaml` and the DagsHub login from `.dvc/config.local` or `MLFLOW_TRACKING_USERNAME` /
`MLFLOW_TRACKING_PASSWORD`, so only the model source has to be set:

```bash
MODEL_SOURCE=mlflow uvicorn api.main:app
```

## Model contract

> **Agreed name:** `recommender@champion` (registered model `recommender`, alias `champion`).
> Used by US2.2 (training), US4.1/US4.2 (UI) and this task (E6 serving).

The MLflow model must satisfy this interface:

| | Specification |
|---|---|
| **Input** | `pandas.DataFrame` with columns **`user_id`** (int) and **`movie_id`** (int), one row per candidate pair |
| **Output** | One numeric score per input row — a `list`, `numpy.ndarray`, `pd.Series`, or `pd.DataFrame` with a `"score"` column. Higher = more recommended. |

### How the service uses the model

```
POST /recommend  user_id=42, genre="Comedy"
       │
       ▼
  candidate movies
  (≥ min_ratings ratings, Comedy genre, NOT already rated by user 42)
       │
       ▼  for a *known* user + MLflow model
  model.predict(DataFrame([user_id=42, movie_id=…], …))
       │
       ▼
  scored + sorted → top-n returned
```

| Situation | Scoring |
|---|---|
| Model with a movie-to-movie matrix (the champion, EASE) + rated movies | **Personal, from the list of ratings (US2.3)**: see below. No user id seen in training is needed |
| Known user (`user_id` in the data) + MLflow model without a matrix | Candidates scored at request time by calling `model.predict(pairs_df)` |
| Guest, or nothing liked yet | Popularity fallback: pre-computed `ranked_movies` list |
| Baseline source (`MODEL_SOURCE=baseline`) | Popularity fallback for every request (no personalization) |

### Personal recommendations from rated movies (US2.3)

The champion is a movie-to-movie matrix `B`, so a person is just the movies they liked:
`score(movie j) = sum of B[i, j] over the liked movies i` (`src/models/item_scoring.py`).
The matrix comes from the precomputed files (`ease_B.npz`) or from the champion loaded
from MLflow: the same model, with no retraining for new users or new ratings.

| Who asks | Ratings used |
|---|---|
| **Signed-in user** | The ratings saved in the app (database of US6.11 / US6.6) |
| **Demo user** (`user_id` = a MovieLens id of `serving.demo_user_ids`) | MovieLens history **plus** the ratings saved in the app; a saved rating replaces the MovieLens one for the same movie |
| **Ratings in the request** (`ratings`) | Those ratings, added to the ones above (e.g. the onboarding, US6.12) |
| **Guest** | None: popular list by genre or mood, as before |

- Only ratings **at or above the "liked" threshold** count: `models.ease.implicit_min_rating`
  in `params.yaml` (4.0, the same as in training; online it is read from `manifest.json`).
- Movies already rated, liked or not, are **never recommended**.
- With no liked movie the answer is the popular list (without the rated movies), `source: "popular"`.
- The same ratings and the same model version give the same movies in the same order.

**Connecting the database (US6.11).** The service asks one function for the saved ratings of
whoever sent the request (`api/saved_ratings.py`). Pass it to `create_app`:

```python
from api.saved_ratings import SavedProfile

def saved_profile(request):                      # request: starlette Request
    account = account_of(request)                # e.g. from the signed session token
    if account is None:
        return None                              # guest
    return SavedProfile(
        ratings=[(r.movie_id, r.rating) for r in account.ratings],
        movielens_user_id=account.movielens_user_id,   # demo users only, else None
    )

app = create_app(saved_profile=saved_profile)
```

Until it is connected nobody is signed in, and the app can send the ratings in the request.

The popularity fallback (`ranked_movies`) is always pre-computed at startup from
`compute_movie_stats`, so a guest always gets a valid answer regardless of which
model is loaded.

### Registering a compatible model

The model must be a **pyfunc** logged with an input example that includes both
`user_id` and `movie_id`:

```python
mlflow.pyfunc.log_model(
    "model",
    python_model=my_model,
    input_example=pd.DataFrame({"user_id": [1, 1], "movie_id": [100, 200]}),
)
mlflow.register_model("runs:/<run_id>/model", "recommender")
# then make it the champion (US4.3, see README -> Model Registry):
#   python -m src.registry.promote --version <version>
# and restart the service: GET /health shows the new version.
```

## Endpoints

| Method | Path | What it does |
|---|---|---|
| GET | `/health` | Says if the service is running and which model is loaded |
| GET | `/genres` | Lists the genres you can ask for |
| GET | `/moods` | Lists the moods you can ask for and their genres |
| POST | `/recommend` | Returns the recommended movies |
| GET | `/movies` | One page of the movie catalogue, most rated first (for the web app) |
| GET | `/movies/{movie_id}` | One movie's details, how many ratings of each value it got, and the signed-in user's rating (for the movie page) |
| GET | `/movies/{movie_id}/similar` | The movies most similar to a movie in the model, best first (for the movie page) |
| POST | `/auth/signup` | Create a new account (returns user + signed Bearer token) |
| POST | `/auth/login` | Sign in with username and password (returns user + signed Bearer token) |
| POST | `/auth/logout` | Sign out and revoke the current Bearer token |
| GET | `/auth/demo-users` | List the demo members (the team) with their cards |
| POST | `/auth/demo` | Sign in as a demo user without a password |
| GET | `/me` | Signed-in user profile, favourite genres, and rating progress |
| GET | `/me/ratings` | All ratings saved by the signed-in user |
| PUT | `/me/ratings/{movie_id}` | Save or replace the signed-in user's rating (0.5 to 5.0 in 0.5 steps) |
| DELETE | `/me/ratings/{movie_id}` | Remove the signed-in user's rating for a movie |
| PUT | `/me/genres` | Save the signed-in user's favourite genres |
| PUT | `/me/card` | Change the member card (display name, room, avatar) |
| GET | `/onboarding/movies` | Popular movies of the chosen genres not yet rated by the user |
| GET | `/` | The JavaScript web app (folder `web/`) |

### Web app

The API also serves the web app of the folder `web/`. With the API running, open
http://127.0.0.1:8000/ (recommendations) or http://127.0.0.1:8000/catalogue.html.
The page and the API share the same address, so no CORS settings are needed.

### GET /movies

```
GET /movies?search=toy&genre=Comedy&genre=Drama&director=lasseter&decade=1990&order=best_rated&page=1&page_size=20
```

All parameters are optional and work together:

- `search`: part of the title, upper or lower case (`toy` finds "Toy Story (1995)").
- `genre`: keep movies of that genre; repeat it to keep movies of **any** of them. A genre that doesn't exist answers 422.
- `director`: part of the director's name, upper or lower case (`nolan` finds Christopher Nolan).
- `decade`: `1990` keeps movies from 1990 to 1999. It must end in 0 (otherwise 422). Movies without a year are left out.
- `order`:
  - `most_rated` (default): most ratings first.
  - `best_rated`: highest average rating first, but movies with fewer than `serving.min_ratings` ratings go last
    (so a movie with a single 5-star rating does not top the list).
  - `newest` / `oldest`: by year; movies without a year go last.
- `page` (from 1, default 1) and `page_size` (1 to 100, default 20).

Answer:

```json
{"total": 2, "page": 1, "page_size": 20,
 "movies": [{"movie_id": 1, "title": "Toy Story (1995)", "year": 1995,
             "genres": ["Adventure", "Animation", "Children", "Comedy", "Fantasy"],
             "n_ratings": 68469, "mean_rating": 3.9,
             "poster_url": "https://image.tmdb.org/t/p/w342/uXDfjJbdP4ijW5hWSBrPrlKpxab.jpg",
             "director": "John Lasseter", "overview": "Led by Woody, Andy's toys...", "runtime_min": 81}]}
```

`mean_rating` is `null` for a movie without ratings, and `year` when the title has no year.
`poster_url`, `director`, `overview` and `runtime_min` come from TMDB (`serving.movie_details_path`,
downloaded with `dvc pull`, see the main README) and are `null` when unknown. If the file is missing the
service still starts, without them. A page after the last one has an empty `movies` list.

### GET /movies/{movie_id}

One movie of the catalogue for the movie page (#198, US6.15 #199): the same fields as a row
of `GET /movies`, plus `rating_histogram` and `my_rating`. 404 if the movie is not in the
catalogue.

```json
{
  "movie_id": 1,
  "title": "Toy Story (1995)",
  "year": 1995,
  "genres": ["Adventure", "Animation", "Children", "Comedy", "Fantasy"],
  "n_ratings": 68469,
  "mean_rating": 3.9,
  "poster_url": "https://image.tmdb.org/t/p/w342/...jpg",
  "director": "John Lasseter",
  "overview": "...",
  "runtime_min": 81,
  "rating_histogram": {"0.5": 410, "1.0": 1060, "1.5": 380, "2.0": 2900, "2.5": 1900,
                       "3.0": 12000, "3.5": 9000, "4.0": 20000, "4.5": 8000, "5.0": 12819},
  "my_rating": 4.5
}
```

- `rating_histogram`: how many ratings of each value (0.5 to 5.0) the movie got. It is
  computed once at start-up from the full ratings. **It is `null` when the service runs
  from the precomputed files** (`artifacts/serving`, online and whenever
  `manifest.json` is there), because those files keep only the averages; the web app
  then shows only the average and the count. A movie with no ratings gets every value at 0.
- `my_rating`: the signed-in user's saved rating (needs `Authorization: Bearer <token>`),
  or `null`.

### GET /movies/{movie_id}/similar

The movies closest to a movie in the model, best first, for the movie page (US2.3 / US6.15).

```
GET /movies/1/similar?n=5
```

- `n`: how many movies (1 to 50, default 10).

```json
{
  "movie_id": 1,
  "title": "Toy Story (1995)",
  "source": "model",
  "model_name": "recommender",
  "model_version": "2",
  "similar": [
    {
      "rank": 1,
      "movie_id": 3114,
      "title": "Toy Story 2 (1999)",
      "year": 1999,
      "genres": ["Adventure", "Animation", "Children", "Comedy", "Fantasy"],
      "poster_url": "https://image.tmdb.org/t/p/w342/....jpg",
      "mean_rating": 3.81,
      "score": 0.41
    }
  ]
}
```

- `source: "model"`: the movies come from the movie-to-movie matrix `B` of the model in use
  (`src/models/item_scoring.py`). `B` is not symmetric, so the similarity of two movies is the
  weight in both directions, `B[a, b] + B[b, a]`; only movies with a positive similarity are
  returned, so there can be fewer than `n`.
- `source: "popular"`: the model has no matrix (baseline) or does not know the movie (too few
  ratings). The most popular movies that share a genre are returned, so the page is never empty.
- The same movie and the same model version always give the same list.

Errors: `404` movie not in the catalogue; `422` `n` out of range.

### POST /recommend

Every field is optional:

```json
{"user_id": 1, "genre": "Comedy", "n": 5}
{"mood": "relaxed"}
{"ratings": [{"movie_id": 318, "rating": 5}, {"movie_id": 1, "rating": 2}], "n": 5}
```

- `user_id` given: a demo user (MovieLens id). The user must exist; they get personal movies
  from their MovieLens history, and movies they already rated are left out.
- `ratings` given: movies the person has rated (`rating` from 0.5 to 5). Those with 4 stars or
  more give personal recommendations without a known `user_id`; rated movies are left out.
  With `user_id`, they are added to the MovieLens history (US2.3).
- neither: a guest, who gets the best-rated movies.
- `genre` given: only movies of that genre (upper or lower case both work).
- `mood` given: only movies that fit that mood (see the list below). Send a genre **or** a mood, not both.
- `n`: how many movies (1 to 50, default 5).

Answer:

```json
{
  "user_id": 1,
  "genre": "Comedy",
  "mood": null,
  "source": "recommender@champion v3",
  "model_name": "recommender",
  "model_version": "3",
  "recommendations": [
    {
      "rank": 1,
      "movie_id": 1,
      "title": "Toy Story (1995)",
      "genres": ["Animation", "Children's", "Comedy"],
      "score": 4.12,
      "source": "personal",
      "because": {"movie_id": 3114, "title": "Toy Story 2 (1999)"}
    }
  ]
}
```

- `model_name` and `model_version`: name and version of the model currently loaded (from `model_info`).
- `recommendations[i].source`: `"personal"` when ranked by the model from the rated movies (or for a known user), or `"popular"` when served from the popularity fallback (guest, nothing liked yet, or baseline model).

- `recommendations[i].because`: for a personal recommendation, the movie the person liked that
  **added most to its score** (the largest weight in the movie-to-movie matrix), so the app can
  show *"Because you liked X"* (US2.3). `null` for popular recommendations, and in the rare case
  that no liked movie adds to the score.

Errors: `404` user not in the system; `422` genre or mood that doesn't exist (the message
lists the valid ones), a genre and a mood sent together, a rating outside 0.5-5, or an invalid request.

### Moods

Moods are defined in `params.yaml` (`serving.moods`). A movie fits a mood if it has
at least one of the mood's genres. To add or change a mood, edit `params.yaml` and
restart the service (genre names must be written as in `GET /genres`).

| Mood | Genres |
|---|---|
| `relaxed` | Comedy, Animation, Children, Musical |
| `adventurous` | Action, Adventure, Sci-Fi, Fantasy, Western |
| `romantic` | Romance |
| `thrilling` | Thriller, Crime, Mystery, Film-Noir |
| `scary` | Horror |
| `thoughtful` | Drama, Documentary, War |

### Accounts and sessions (`/auth`, US6.11 / #187)

Passwords are stored only as salted `hashlib.scrypt` hashes, and sessions use HMAC-SHA256
signed tokens sent in `Authorization: Bearer <token>` (set `SESSION_SECRET` in production).

- `POST /auth/signup` with `{username, password, display_name?, card_style?, avatar?}`:
  - `username`: 3–20 characters (`A-Z`, `a-z`, `0-9`, `_`).
  - `password`: at least 8 characters.
  - `display_name`: optional, up to 20 characters (defaults to `username`).
  - `card_style` (the room of the member card): one of `walnut, ebony, cherry, linen, lavender,
    coquette, noir, haunted, punk, cottage, retro-platformer, retro-maze` (default `walnut`).
  - `avatar`: one of `clapperboard, popcorn, vhs, 3d-glasses, cat, fox, owl, frog, mushroom,
    moon, sunflower, tulip, rain-cloud` (default `clapperboard`).
  - Every new member gets the next member number (`member_no`, e.g. `"0007"`) and `since` (the month, `"2026-12"`).
  - Returns `201` `{user: {id, username, display_name, card_style, avatar, member_no, since}, token}`.
  - Errors: `409` username already taken; `422` invalid username, display name, short password,
    unknown card style or unknown avatar.
- `POST /auth/login` with `{username, password}`:
  - Returns `200` `{user, token}`, or `401` on wrong username/password.
- `POST /auth/logout` with `Authorization: Bearer <token>`:
  - Revokes the session token and returns `204`. For a demo member it also puts their card,
    favourite genres and ratings back as the seed says (see below).

### Demo members (`python -m api.seed`, US6.11 / #188)

The demo members shown on the web app's counter are the **6 team members** of
`web/demo/team_seed.json` (the same file the web app reads): `rebeca`, `carla`, `didac`,
`kairi`, `tiziano`, `jose`, each with their member card (room, avatar, member number, since)
and their rated movies (saved as ratings of the app). They have no password.

- The service **seeds them at startup** (idempotent). You can also run it by hand:
  `python -m api.seed` (options `--database-url`, `--seed`; `DEMO_SEED_PATH` changes the file).
  Demo members that are not in the file any more are removed.
- **Demo sessions reset on log out:** a visitor can rate, change genres and change the card
  during the session, and `POST /auth/logout` puts that member back as the seed says.
- To change a demo member for good, edit `web/demo/team_seed.json` and restart the service.
- `GET /auth/demo-users`: returns `{demo_users: [{demo_id, name, tagline, card_style, avatar, member_no, since}]}`
  in member-number order.
- `POST /auth/demo` with `{"demo_id": "carla"}`: returns `200` `{user, token}` (`404` if not found).

### Profile, ratings and favourite genres (`/me`, US6.6 / #40)

All `/me` endpoints require a signed-in user (`Authorization: Bearer <token>`). Without a valid
token, they answer `401` asking the guest to create an account or sign in.

- `GET /me`: returns `{id, username, display_name, card_style, avatar, favourite_genres, n_ratings, onboarding_target, member_no, since}`.
- `PUT /me/card` with any of `{display_name, card_style, avatar}`: changes the member card (only the fields sent; the username never changes) and returns the same as `GET /me` (`422` for an unknown room or avatar, or a name over 20 characters).
- `GET /me/ratings`: returns `{ratings: [{movie_id, rating, title, year, genres, poster_url}]}`.
- `PUT /me/ratings/{movie_id}` with `{"rating": 4.5}`: saves or replaces the rating for that movie
  (one per user and movie; `0.5` to `5.0` in `0.5` steps, otherwise `422`; `404` if the movie is not in the catalogue).
- `DELETE /me/ratings/{movie_id}`: removes the rating and answers `204`.
- `PUT /me/genres` with `{"genres": ["Comedy", "Drama"]}`: saves the user's favourite genres (`422` if a genre doesn't exist).

Ratings and favourite genres are stored in the database of `api/db.py` (`DATABASE_URL`, defaulting to
SQLite in `data/recsys.db`; see `api/profile_store.py`) and automatically feed `POST /recommend` for signed-in users.

### Onboarding (`/onboarding/movies`, US6.12 / #191)

- `GET /onboarding/movies?n=12&exclude=1,2,3`: returns `{movies: [...]}` (same format as `GET /movies`)
  ordered most-rated first, filtered to the signed-in user's `favourite_genres` (or `genre` query
  parameter), excluding movies already rated by the user and any IDs in `exclude`.
- Progress (`n_ratings` / `onboarding_target`) is returned by `GET /me`; `onboarding_target` is
  configured in `params.yaml` under `serving.onboarding_target` (default `10`, overridable via `ONBOARDING_TARGET`).

## Tests

```bash
pytest tests/api
```

They use small fake data, so they don't need the real files.
