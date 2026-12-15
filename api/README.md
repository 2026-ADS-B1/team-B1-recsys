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
| Known user (`user_id` in the data) + MLflow model | Candidates scored at request time by calling `model.predict(pairs_df)` |
| Guest / new user (no `user_id` or not in data) | Popularity fallback: pre-computed `ranked_movies` list |
| Baseline source (`MODEL_SOURCE=baseline`) | Popularity fallback for every request (no personalization) |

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

### POST /recommend

Every field is optional:

```json
{"user_id": 1, "genre": "Comedy", "n": 5}
{"mood": "relaxed"}
```

- `user_id` given: the user must exist; movies they already rated are left out.
- `user_id` missing: a new user, who gets the best-rated movies.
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
      "source": "personal"
    }
  ]
}
```

- `model_name` and `model_version`: name and version of the model currently loaded (from `model_info`).
- `recommendations[i].source`: `"personal"` when ranked by the personalized MLflow model for a known user, or `"popular"` when served from the popularity fallback (guest/new user or baseline model).

Errors: `404` user not in the system; `422` genre or mood that doesn't exist (the message
lists the valid ones), a genre and a mood sent together, or an invalid request.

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

## Tests

```bash
pytest tests/api
```

They use small fake data, so they don't need the real files.
