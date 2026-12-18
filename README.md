# Movie Recommendation System (`team-B1-recsys`)

ML-based movie recommendation system built on the MovieLens 1M dataset, developed following Agile Data Science practices.

---

## Sprint 1 Overview & Architecture

In Sprint 1, the end-to-end recommendation pipeline and user interface were established across multiple epics:

```
┌────────────────────────────────────────────────────────┐
│     JavaScript Web App (web/, served by the API)       │
│          • User ID / Guest Mode                        │
│          • Genre or Mood Selector (Mutually Exclusive) │
│          • Ranked Movie Results & Friendly Feedback    │
└───────────────────────────┬────────────────────────────┘
                            │ HTTP (POST /recommend)
                            ▼
┌────────────────────────────────────────────────────────┐
│            FastAPI Recommendation API (Epic 6)         │
│          • Endpoints: /recommend, /genres, /moods      │
│          • Config: params.yaml (moods, min_ratings)    │
└───────────────────────────┬────────────────────────────┘
                            │ Scores & Filters
                            ▼
┌────────────────────────────────────────────────────────┐
│        Baseline Recommender Engine (Epic 2)            │
│          • Popularity-based ranking with min ratings   │
│          • Excludes already rated movies for users     │
└───────────────────────────┬────────────────────────────┘
                            │ Reads raw data
                            ▼
┌────────────────────────────────────────────────────────┐
│          Data Layer (DVC + DagsHub) (Epic 3)           │
│          • MovieLens 1M tracked via pointer files      │
└────────────────────────────────────────────────────────┘
```

---

## Web Application

The user web app is written in plain **HTML + CSS + JavaScript** (folder `web/`) and is served by the
recommendation API at the same address: start the API and open `http://127.0.0.1:8000/`.
It asks for recommendations as a known user or as a guest, by genre or mood, shows the catalogue,
and explains errors (unknown user, service not available, service too slow). See
[web/README.md](web/README.md) for its pages and tests.

### Web app: Videoclub Disco Loco

Since US6.10 the web app is a neighbourhood video store. You walk in through an entry (a 3D street on
desktop, a 2D entry everywhere else; the header switch changes between them), sign in at the counter
with one of the six team cards or as a new member, and then browse your shelf of DVD boxes, open a
movie to rate it and see similar films, wander the catalogue aisles, and keep track of your own films.
New members get a short onboarding with a 10-stamp card. There are twelve rooms (colour themes, dark
and light, following the system) and optional lo-fi music, made in the browser.

![Videoclub Disco Loco](reports/figures/disco-loco.png)

*(Screenshot placeholder: `reports/figures/disco-loco.png`, to be added by the team.)*

It is plain HTML, CSS and JavaScript (no build step, no CDN: fonts and Three.js are served from `web/`).
Open it at `http://127.0.0.1:8000/` with the API running. Web tests: `node --test web/tests/*.test.js`.
After changing any CSS or JS file, bump the `?v=` version in every HTML page (see *Browser cache* in
[web/README.md](web/README.md)).

It replaces the first Streamlit app of Sprint 1 (US 7.2, removed in v1.0; it is still in the git
history and in the Sprint 2 release on `main`). The **analyst dashboard** (`dashboard/`) still uses
Streamlit, see *Analyst Dashboard* below.

---

## Run with Docker (one command)

The quickest way to start the recommendation service **and** the web app on any computer (US6.7, issue #43). You only need [Git](https://git-scm.com/), [Docker Desktop](https://www.docker.com/products/docker-desktop/) and [DVC](https://dvc.org/doc/install) (`pip install dvc`); no Python setup.

```bash
# 1. Get the code
git clone https://github.com/2026-ADS-B1/team-B1-recsys.git
cd team-B1-recsys

# 2. Get the clean MovieLens 32M data (~210 MB). Needs your DagsHub access once,
#    see "Data Management & DVC" below for the two credential commands.
dvc pull data/processed.dvc

# 3. (Optional) your own settings: copy the example and edit it. Without .env the defaults are used.
cp .env.example .env

# 4. Start everything
docker compose up --build
```

Then open:

* Web app: `http://localhost:8000`
* API documentation: `http://localhost:8000/docs`
* Health check (shows the model in use): `http://localhost:8000/health`

Stop it with `Ctrl+C` (or `docker compose down` if you started it with `-d`).

**What runs:** one container (`Dockerfile`, Python 3.12) where FastAPI serves the API and the web app at the same address. `data/` is mounted read only, so the image does not contain the data. Accounts and ratings are kept in a SQLite file in the Docker volume `recsys-db`, so they survive a restart; online, `DATABASE_URL` points to Postgres instead. `docker compose down -v` deletes that volume (and the local accounts).

**Settings:** every option is listed with an explanation in [.env.example](.env.example) (data paths, `DATABASE_URL`, `MODEL_SOURCE`, MLflow access). `.env` is ignored by git: never commit real passwords or tokens.

### Publish on Render (US6.7, issue #45)

[render.yaml](render.yaml) describes the online service: one free Docker web service (API + web app, same public address) with `/health` as health check.

**Public address:** https://team-b1-recsys.onrender.com

1. Upload the files of the model in use: `python -m src.serving.build_artifacts` and `python -m src.serving.bucket upload`.
2. In [Render](https://render.com) sign in with GitHub, *New → Blueprint*, and choose this repository (the Render GitHub app must be installed on the `2026-ADS-B1` organisation).
3. Fill in the secrets Render asks for: `BUCKET_ACCESS_KEY_ID` and `BUCKET_SECRET_ACCESS_KEY` (both a DagsHub token). `SESSION_SECRET` is generated by Render.
4. Accounts and ratings: create a Postgres in Render (*New → Postgres*, same region, Frankfurt) and paste its *Internal Database URL* in the `DATABASE_URL` setting of the service. The tables and the demo members are created at start-up. Without it the service uses a SQLite file inside the container, which is lost on every deploy. Render's free Postgres expires 30 days after it is created.

A push to the deploy branch publishes it again when the GitHub checks pass. The free plan sleeps after a while without visits, so the first load is slow.

**Memory:** with the full 32M ratings the service needs about 4.5 GB of RAM. In Docker Desktop check *Settings → Resources → Memory*. With the precomputed serving artifacts below, the service starts in seconds and fits inside 512 MB RAM (Render free tier).

### Precomputed Serving Artifacts (US6.7 / #82)

Online (Render / Docker), reading the 32M ratings or loading `mlflow` / `torch` at startup is too
slow and exceeds 512 MB RAM. Instead, `src/serving/build_artifacts.py` exports everything the API
needs from the clean data and the champion model into lightweight files (`artifacts/serving/`) that
the service loads with only `numpy`, `scipy` and `pandas`:

| File | Content |
|---|---|
| `manifest.json` | `model_name`, `model_version`, `alias`, `run_id`, `created_at`, `data_version`, `liked_threshold`, `n_movies`, and MD5 of every file (`/health` reads model version from here). |
| `catalogue.parquet` | `movie_id`, `title`, `year`, `genres`, `n_ratings`, `mean_rating` (ordered most-rated first; TMDB metadata joins on `movie_id`). |
| `popular.parquet` | `movie_id`, `score` ordered best-first, already filtered by `serving.min_ratings` (guest / new-user fallback). |
| `ease_B.npz` | Pruned EASE item–item matrix `B` (`scipy.sparse.csr_matrix`, `float32`, `scores = x @ B`). |
| `item_index.parquet` | `idx`, `movie_id` mapping matrix rows/columns to MovieLens IDs. |
| `liked_movies.parquet` | `user_id`, `movie_id`, `rating` (`int32`/`int32`/`float32`), only ratings `>= liked_threshold` (restricted to `serving.demo_user_ids` / `--user-ids`). |

**Build the files locally:**

```bash
python -m src.serving.build_artifacts                      # champion from MLflow + data/processed/
python -m src.serving.build_artifacts --user-ids 1,2,3     # keep liked movies only for demo users
python -m src.serving.build_artifacts --model-source baseline  # popularity-only (no MLflow needed)
```

**When to rebuild them:**
1. After **every champion promotion or rollback** (US4.3) so `ease_B.npz`, `item_index.parquet`, and `manifest.json` reflect the new champion version.
2. Whenever the clean dataset (`data/processed.dvc`), `serving.min_ratings`, or `serving.demo_user_ids` changes.

Once rebuilt, upload them to the shared bucket with `python -m src.serving.bucket upload` (see
the next section). At startup, if `SERVING_ARTIFACTS_DIR` contains
`manifest.json` (or `MODEL_SOURCE=precomputed`), FastAPI loads these files automatically in seconds.

### How the online model is updated (shared bucket)

The online service does not train nor read MLflow: it uses the **precomputed files of the model in use** (catalogue, popular ranking, EASE matrix, liked movies, with a `manifest.json`; built by the command of task #82 into `artifacts/serving/`). They are shared through the team bucket, **DagsHub Storage** of our DagsHub repo (S3 compatible, free, no credit card; settings in `params.yaml -> bucket`).

```text
serving/<model_version>/manifest.json, catalogue.parquet, ease_B.npz, ...   one folder per promoted version
serving/champion.json                                                         says which version is in use
```

The promotion and rollback command (`python -m src.registry.promote`, US4.3) does it by itself: after moving the champion it builds the files and uploads them. It needs the data (`dvc pull`), your DagsHub token and `pip install -r api/requirements.txt`; `--no-publish` skips it. If the copy fails, run it again with `--version <champion>`.

The automatic check after a training (`python -m src.registry.champion`, US4.2) does not upload, so after it (or to redo the files by hand):

```bash
# 1. build the files of the new champion into artifacts/serving/ (task #82)
python -m src.serving.build_artifacts
# 2. copy them to the bucket and mark them as the version in use
python -m src.serving.bucket upload
# check which version the bucket points to
python -m src.serving.bucket status
```

Then restart the online service (Render: *Manual Deploy → Restart*, or any new deploy). On start-up, with `SERVING_FILES_SOURCE=bucket`, it reads `champion.json`, downloads that version (only if it does not have it yet), checks every file with its md5 and starts; `GET /health` shows it in `serving_files.model_version`. `upload` writes the pointer last, so a half-copied version is never used, and old versions stay in the bucket.

On local (`SERVING_FILES_SOURCE=local`, the default) the service uses `artifacts/serving/` as it is; `python -m src.serving.bucket download` gets the files of the version in use from the bucket.

Access: your DagsHub token is used (the same as DVC and MLflow, from `MLFLOW_TRACKING_PASSWORD` or `.dvc/config.local`). Online, set `BUCKET_ACCESS_KEY_ID` and `BUCKET_SECRET_ACCESS_KEY` (both = a DagsHub token) in Render, never in the repository.

---

## How to Run the Project

Running the application only needs the **FastAPI recommendation service**, which also serves the web app (`web/`). The quickest way is Docker (see above).

### 1. Environment Setup

From the root of the repository (**Python 3.12**, the version the champion model was saved with):

```bash
# Create and activate virtual environment
python -m venv .venv
# Windows:      .venv\Scripts\activate
# macOS/Linux:  source .venv/bin/activate

# Install dependencies
pip install -r api/requirements.txt
pip install -r dashboard/requirements.txt     # only for the analyst dashboard (Streamlit)
pip install -r src/tracking/requirements.txt   # MLflow, to log trainings (see Experiment Tracking)
```

### 2. Download the Dataset

The project requires the MovieLens 1M dataset in `data/raw/ml-1m/`. If you have DagsHub access:

```bash
dvc pull
```
*(Alternatively, extract MovieLens 1M directly into `data/raw/ml-1m/` with `movies.dat` and `ratings.dat`).*

### 3. Validate and Clean Data

Before training models, execute data quality checks and apply the EDA threshold ($k \ge 10$) to filter out infrequent users and movies:

```bash
# Run validation and cleaning (reads data.min_ratings from params.yaml)
python -m src.data.cleaning

# Run cleaning and automatically track clean data with DVC:
python -m src.data.cleaning --dvc

# Or run only the basic validation checks:
python -m src.data.validation
```

* **Quality Checks:** Verifies no missing values, ratings strictly within [0.5, 5.0], no repeated ratings, and referential integrity (no orphan IDs). Halts pipeline immediately with a detailed error message if bad data is found.
* **EDA Filtering:** Removes movies and users with fewer ratings than `data.min_ratings` (set to 10 in `params.yaml`, separate from `serving.min_ratings`).
* **Clean Data Storage:** Processed tables saved as Parquet only: `data/processed/ratings.parquet` and `data/processed/movies.parquet` (no CSV copy, 4x smaller).
* **DVC Tracking:** Processed files are versioned via DVC (`data/processed.dvc`).
* **Execution Report:** Short report saved to `data/processed/cleaning_report.json` logging problems found by each check and ratings removed.

### 4. Start the Backend API (Terminal 1)

```bash
uvicorn api.main:app --reload
```
* The API will be available at: `http://127.0.0.1:8000`
* Interactive API documentation: `http://127.0.0.1:8000/docs`
* Health check: `http://127.0.0.1:8000/health`

### 5. Open the Web Application

The API serves the web app, so there is nothing else to start: open `http://127.0.0.1:8000/`
(catalogue at `http://127.0.0.1:8000/catalogue.html`).

---

## Analyst Dashboard

Visual dashboard of the ratings and the data quality, so the team can understand the data without running
notebooks. Internal tool for the team, not for end users. It never loads the 32M raw ratings:
it reads small summary tables (the **data profile**, `data/profile/`), versioned with DVC.

### Open the dashboard (one command)

Once per clone: environment set up (step 1 above) and DagsHub credentials saved (see *Data Management & DVC*). Then:

```bash
dvc pull                          # once, and again after someone updates the data
streamlit run dashboard/main.py   # the dashboard: http://localhost:8501
```

`dvc pull` downloads the versioned profile (a few MB), so you do **not** need the raw dataset to open the dashboard.

### What you see

| Page | What it shows |
|---|---|
| **Overview** | Ratings, users, movies, mean rating and key findings |
| **Ratings** | How many ratings for each value (0.5 to 5.0) |
| **Activity** | Ratings per user and per movie (long tail), most rated movies |
| **Sparsity** | Size and sparsity before (k = 1) and after the threshold |
| **Quality** | Missing values, duplicates and invalid values per table, same rules as the cleaning checks; last cleaning run |

**Filters** (sidebar): minimum ratings per user and movie **k** and **genres** (movies with at least one of the
chosen genres; a movie like `Comedy|Drama` counts in both). The genre filter applies to ratings and movies, not to
the users chart or the sparsity page (the profile does not keep ratings per user and genre).
The sidebar shows the DVC version of the data on screen.

### Update the profile (only when the data or the thresholds change)

Needs the raw MovieLens 32M in `data/raw/ml-32m/`: get it with `dvc pull data/raw/ml-32m.dvc` (or download
<https://files.grouplens.org/datasets/movielens/ml-32m.zip> and unzip; checksums in `data/raw/ml-32m/checksums.txt`).

```bash
python -m src.data.profiling --dvc        # builds data/profile/ (~1 min) and runs `dvc add data/profile`
git add data/profile.dvc && git commit -m "Update data profile"
dvc push && git push
```

Settings in `params.yaml` → `data`: `profile_dir` (where the profile is saved) and `profile_thresholds`
(the values of k offered in the filter; k = 1 and `min_ratings` are always added).

---

## Movie Details from TMDB (posters, directors, overviews)

The web shows the poster, director, overview and runtime of each movie. They come from
[TMDB](https://www.themoviedb.org), asked **once** by a script and saved in a file versioned with DVC,
so the web and the API never call TMDB.

```bash
dvc pull   # downloads data/movie_details/movie_details.parquet
```

Columns: `movie_id`, `poster_url` (empty if there is no poster: show a generated cover), `director`,
`overview`, `runtime_min` and `found` (False if TMDB does not know the movie).

### Rebuild it (only one person, when needed)

1. Put a TMDB API key (themoviedb.org → Settings → API) in a `.env` file at the repository root.
   `.env` is ignored by Git: **never commit the key**.
   ```
   TMDB_API_KEY=your_key
   ```
2. Run the script (needs `data/raw/links.csv` from the raw MovieLens data):
   ```bash
   python -m src.data.tmdb --limit 100   # quick test with the first 100 movies
   python -m src.data.tmdb --dvc         # every movie (~45 min) and `dvc add`
   git add data/movie_details.dvc data/.gitignore && git commit -m "Update movie details"
   dvc push && git push
   ```

The web must credit TMDB as the source of the images and details (TMDB terms of use).

---

## Configuration (`params.yaml`)

Application, serving, and data settings are defined in `params.yaml` at the root of the repository so they can be modified without altering source code:

```yaml
data:
  min_ratings: 10   # Minimum ratings per user and per movie for data cleaning / training (EDA recommendation)
  raw_dir: "data/raw/ml-32m"
  processed_dir: "data/processed"
  report_path: "data/processed/cleaning_report.json"

serving:
  min_ratings: 50   # Minimum ratings a movie needs to be recommended


  moods:            # Mood definitions mapping to MovieLens genres
    relaxed: [Comedy, Animation, Children's, Musical]
    adventurous: [Action, Adventure, Sci-Fi, Fantasy, Western]
    romantic: [Romance]
    thrilling: [Thriller, Crime, Mystery, Film-Noir]
    scary: [Horror]
    thoughtful: [Drama, Documentary, War]

tracking:                                # Shared MLflow server (see Experiment Tracking)
  uri: "https://dagshub.com/e26-kairi/team-B1-recsys.mlflow"  # or MLFLOW_TRACKING_URI env var
  experiment: "recommender"                                    # or MLFLOW_EXPERIMENT_NAME env var

app:
  service_url: "http://127.0.0.1:8000"  # API service address (can be overridden with SERVICE_URL env var)
```

---

## Testing

Run all unit and integration tests across the API, recommendation models, and web application:

```bash
# Run all tests
pytest

# Run only Web App tests
pytest tests/app

# Run only API tests
pytest tests/api

# Run only Model baseline tests
pytest tests/models

# Run only Experiment tracking tests (no network: they use a temporary local MLflow store)
pytest tests/tracking
```

---

## Data Management & DVC (Epic 3)

The raw data is **not stored in Git**. It lives in shared DagsHub storage and is versioned with [DVC](https://dvc.org). Git only tracks the small pointer file (`data/raw/ml-1m.dvc`).

| | |
|---|---|
| Shared storage | DagsHub repository [`e26-kairi/team-B1-recsys`](https://dagshub.com/e26-kairi/team-B1-recsys) |
| DVC remote | `origin` → `https://dagshub.com/e26-kairi/team-B1-recsys.dvc` |
| Local folder | `data/raw/ml-1m/` (git-ignored) |

### 1. Get Access (Once)

1. Sign in to [dagshub.com](https://dagshub.com) with your GitHub account.
2. Ask the owner of the DagsHub repository (`e26-kairi`) to add you as a collaborator with **Write** permission, and accept the invitation.
3. Generate your personal token: DagsHub → your avatar → **Your settings** → **Tokens**.

### 2. Save Credentials (Once per clone)

```bash
dvc remote modify origin --local user <your-dagshub-username>
dvc remote modify origin --local password <your-dagshub-token>
```
*The `--local` flag stores credentials in `.dvc/config.local`, which is git-ignored.*

### 3. Check Dataset Integrity

```bash
dvc status        # Must print: Data and pipelines are up to date.
```

Expected MD5 checksums:

| File | MD5 |
|---|---|
| `movies.dat` | `ef9fd9ff8d1b33faf73e2122c371e910` |
| `ratings.dat` | `a89aa3591bc97d6d4e0c89459ff39362` |
| `users.dat` | `681c0711d0d4548cd3d4718a49c2dcd8` |
| `README` | `6a3f626147ec67b732a69beccae0aaa8` |

### 4. Updating & Recovering Data Versions

```bash
# Push new version
dvc add data/raw/ml-1m
git add data/raw/ml-1m.dvc
git commit -m "Update raw data"
dvc push
git push

# Recover previous version
git checkout <commit> -- data/raw/ml-1m.dvc
dvc checkout
```

---

## Experiment Tracking with MLflow (Epic 3 / US 3.2)

Every training is recorded in the team's **shared MLflow server on DagsHub**, so any run can be found, understood and repeated later. Everybody uses the same server and experiment, defined in `params.yaml` → `tracking`.

| | |
|---|---|
| MLflow server | [`https://dagshub.com/e26-kairi/team-B1-recsys.mlflow`](https://dagshub.com/e26-kairi/team-B1-recsys.mlflow) |
| Experiment | `recommender` |
| Access | Your own DagsHub user and token (the same ones as for DVC) |
| Code | `src/tracking/` (`ui.py`, `runs.py`, `versions.py`, `check_run.py`) |

### 1. Set Up (Once)

1. Install MLflow: `pip install -r src/tracking/requirements.txt`
2. Credentials: **nothing extra to do** if you already saved your DagsHub user and token for DVC (Data Management → step 2). They are read from `.dvc/config.local`.
   To use other credentials, set them as environment variables instead (they win over the DVC ones):
   ```bash
   # macOS/Linux
   export MLFLOW_TRACKING_USERNAME=<your-dagshub-username>
   export MLFLOW_TRACKING_PASSWORD=<your-dagshub-token>
   # Windows PowerShell
   $env:MLFLOW_TRACKING_USERNAME="<your-dagshub-username>"
   $env:MLFLOW_TRACKING_PASSWORD="<your-dagshub-token>"
   ```
   *Never write the token in `params.yaml` or in the code.*

### 2. Open the Experiment Tool (One Command)

```bash
python -m src.tracking.ui               # checks your access and opens MLflow in the browser
python -m src.tracking.ui --no-browser  # only checks access and prints the address
```

To check that logging works end to end, log a small run of the popularity baseline (tagged `purpose=tracking-check`; descriptive numbers only, the evaluation scores come from the US 2.2 training):

```bash
python -m src.tracking.check_run        # prints the run id and its address
```

| Message | Fix |
|---|---|
| `The server rejected your credentials` | Wrong user or token: repeat Data Management → step 2, or fix the environment variables. |
| `You don't have access to the team's DagsHub repository` | Ask `e26-kairi` to add you as a collaborator and accept the invitation. |
| `Can't reach ...` | Check your internet connection. |
| `No DagsHub credentials found` | Do step 1.2 above. |

### 3. Log a Training (Model Code)

Training code calls `log_training()` once per training:

```python
from src.tracking.runs import log_training, set_seed

set_seed(42)                                   # fixes the Python and NumPy random generators
model = MyModel(**settings).fit(train_df)      # needs predict_batch(df) or predict(user_id, movie_id)
run_id = log_training(
    model,
    model_name="svd",
    params=settings,                           # nested dicts are fine: {"split": {"test_size": 0.2}}
    seed=42,
    metrics={"precision_at_10": p10, "ndcg_at_10": ndcg10},
    example=test_df[["user_id", "movie_id"]],  # documents the model input in MLflow
    data_paths=["data/raw/ml-1m/ratings.dat"], # data read by the training (default: all DVC data)
)
```

What every run stores, under its own unique **run id**:

| Recorded | Where in MLflow |
|---|---|
| Settings and **random seed** | *Parameters* (`seed`, plus every setting passed in `params`) |
| Scores | *Metrics* |
| Trained model | *Logged models*; its exact address is in the tag `model_uri` (`models:/m-...`) |
| **Code version** | Tags `code.git_commit`, `code.commit_url`, `code.git_branch`; the commit is also shown in the runs table (*Version*) |
| Uncommitted code changes | Tag `code.git_dirty` (`true` means the commit alone can't repeat the run) |
| **Data version** | Tag `data.version.<path>` = DVC hash of each dataset used (e.g. `data.version.data/raw/ml-1m`) |
| Local data different from DVC | Tag `data.modified_locally` |

**Before a training you want to keep:** commit your code and run `dvc pull`. Otherwise the run is still logged, with a `WARNING` and `code.git_dirty=true` or `data.modified_locally=true`.

### 4. Find, Compare and Reproduce Runs

**Find a run by its id**
* In the browser: `https://dagshub.com/e26-kairi/team-B1-recsys.mlflow/#/experiments/0/runs/<run-id>`
* In Python:
  ```python
  from src.tracking.config import configure
  import mlflow
  configure()                                    # same server and credentials as above
  run = mlflow.get_run("<run-id>")
  print(run.data.params, run.data.metrics, run.data.tags["code.git_commit"])
  ```

**Compare runs** (e.g. baseline vs SVD)
1. Open the experiment (`python -m src.tracking.ui`).
2. Filter the table if needed, e.g. `tags.model_name = 'svd'` or `params.seed = '42'`.
3. Tick the runs → **Compare**: parameters and metrics side by side, plus charts.

**Load the model of a run**
```python
import pandas as pd
from src.tracking.runs import load_run_model
model = load_run_model("<run-id>")
model.predict(pd.DataFrame({"user_id": [1, 1], "movie_id": [1193, 661]}))   # one score per row
```
*Models are saved with cloudpickle, so loading one runs its code: only load models from the team's server.*

**Repeat a run**
1. Open the run and note `code.git_commit`, `data.version.*`, the parameters and the `seed`.
2. Get that code and its data:
   ```bash
   git checkout <code.git_commit>
   dvc checkout        # or dvc pull: restores the data versioned in that commit
   ```
3. Check that `data/raw/ml-1m.dvc` (or the dataset's `.dvc` / `dvc.lock`) shows the same hash as the run's `data.version.*` tag.
4. Train again with the same parameters and seed: the new run is logged next to the old one, ready to compare.

---

## Ranking Models & Fair Comparison (Epic 2 / US 2.2)

Besides the popularity baseline and the SVD (rating prediction), two **top-N ranking models** are trained on the team's **clean MovieLens 32M** (US1.3, `data/processed.dvc`: 31,842,696 ratings, 200,947 users, 31,961 movies):

| Model | File | Idea |
|---|---|---|
| EASE | `src/models/ease.py` | Linear item-item model with a closed-form solution (Steck 2019). One hyperparameter (`l2_reg`). Pruned to the 200 strongest neighbours per movie for storage (`topk_neighbors`). |
| BPR-MF | `src/models/bpr.py` | Matrix factorisation trained to rank seen movies above unseen ones (Rendle 2009), in PyTorch. **Reproducible**: seeded generator + deterministic mode give bit-for-bit the same model on the same device. |
| Popularity | `src/models/popularity_ranking.py` | The US2.2 popularity baseline (same Bayesian score and ranking as `PopularityReferenceModel`), vectorised for 32M ratings. |

Both ranking models can learn from every rating or only from liked movies (`implicit_min_rating: 4.0`, which works better). EASE and BPR train and score on the **GPU** (`models.compute.device: auto`).

### Run the comparison

```bash
dvc pull data/processed.dvc                              # the clean 32M data (once)
mkdir -p logs/slurm
sbatch -p ialab-high --gres=gpu:a40:1 scripts/slurm/train_ranking.sbatch   # GPU job on the cluster
python -m src.models.train_ranking --no-tracking         # or locally, without MLflow
python -m src.models.train_ranking --models popularity,ease
```

The SLURM job first runs the GPU tests (GPU scores = CPU scores, BPR bit-for-bit reproducible) and stops if they fail. Do not edit or switch branches in the folder while it runs: every run records the Git commit.

**Protocol** (identical for every model, `src/models/train_ranking.py`, `src/models/ranking_eval.py`):
1. Per-user **temporal split** (`models.split`): each user's most recent 10 % of ratings → test, previous 10 % → validation, rest → train.
2. **Tuning**: every configuration of `models.ranking_tuning` is trained on train and scored on **validation** (NDCG@10).
3. **Retraining with the best**: the best configuration is retrained on train + validation and scored once on **test**, for **all 200,947 users** (`models.evaluation.sample_users: null`), excluding movies already rated.
4. Metrics: Precision@10, Recall@10, NDCG@10 (relevant = rating ≥ 4.0, formulas of `metrics.py`) and catalogue coverage.
5. **Casual users vs superusers** (`models.segments`, `src/models/segments.py`): users grouped by number of ratings before the test period (casual = 25 % least active, superusers = 10 % most active, as in the EDA) and each model compared with popularity per segment, with a paired-bootstrap 95 % CI.

Output: `reports/ranking_metrics.json` and one MLflow run per final model (tags: Git commit, dataset, GPU, MD5 of the clean parquet and `data.matches_dvc_remote`).

### Results (MovieLens 32M clean data, 200,947 test users, NVIDIA A40, SLURM job 42778)

| Model | Precision@10 | Recall@10 | NDCG@10 | Coverage@10 | MLflow run |
|---|---|---|---|---|---|
| **EASE** (l2 = 1000, liked only, K = 200) | **0.0656** | **0.1203** | **0.1055** | 0.108 | `005a0efa…` |
| BPR-MF (128 factors, reg 1e-5, 60 epochs, liked only) | 0.0557 | 0.1004 | 0.0875 | 0.261 | `e9474c1b…` |
| Popularity (baseline) | 0.0101 | 0.0165 | 0.0121 | 0.003 | `f3378572…` |

NDCG@10 by segment:

| Segment | Users | EASE | BPR-MF | Popularity |
|---|---|---|---|---|
| Casual (≤ 32 ratings) | 50,416 | 0.1050 | 0.0842 | 0.0117 |
| Regular | 130,408 | 0.0992 | 0.0828 | 0.0102 |
| Superusers (≥ 327 ratings) | 20,123 | 0.1481 | 0.1262 | 0.0258 |

- EASE and BPR-MF beat popularity in **every** segment (95 % CI of the difference above 0). EASE is the best model overall (NDCG@10 ×8.7 vs popularity).
- Popularity recommends the same 0.3 % of the catalogue to everybody; BPR-MF has the widest coverage (26 %).
- The SVD of US2.2 is not in this comparison: its pure-Python SGD needs ~8 h on CPU with 32M ratings (add `svd` to `models.comparison.models` to run it).

**Known limitations of this run** (kept as is, see `reports/ranking_metrics.json` → `tuning`):
- EASE: the best `l2_reg` (1000) is the smallest value of the grid and validation NDCG still rises as it decreases; smaller values (100–500) were not tried.
- BPR-MF: every configuration reached the 60-epoch limit with validation NDCG still improving (early stopping never triggered); more epochs would likely help.
- EASE pruning to K = 200 neighbours costs 3.6 % of validation NDCG (0.1084 dense → 0.1045 pruned) in exchange for a ~300 MB model instead of ~4 GB.
- `data/processed.dvc` lists a `.DS_Store` file that `.dvcignore` excludes, so `dvc status` (and the `data.modified_locally` tag) reports a change although the parquet files are identical to the DVC version (`data.matches_dvc_remote = true`).
- The 1M runs of the first version (`9931acf2…`, `738b908d…`, `538b4dde…`, `9369bc78…`) are tagged `superseded` in MLflow.

---

## Model Registry & Champion (Epic 4 / US4.1 – US4.3)

Every trained model is a **version** of the registered model `recommender` in the team's MLflow
Model Registry (DagsHub). The **champion** is the version with the alias `champion`: it is the one
the API serves (`MODEL_SOURCE=mlflow`, `models:/recommender@champion`, see `api/README.md`).
Settings in `params.yaml → registry`.

```
training run (US2.2 / US3.2) ──register (US4.1)──▶ recommender vN ──champion check (US4.2)──▶ @champion?
                                                                  └─ promote / go back by hand (US4.3) ─▶ @champion
```

In short (details below):

```bash
python -m src.registry.register --run-id <run_id> --note "why"   # 1. register a model (US4.1)
python -m src.registry.champion --version 5                      # 2. champion only if it is better (US4.2)
python -m src.registry.promote --challenger 5                    # 3. or propose it as challenger...
python -m src.registry.promote                                   #    ...and promote it (US4.3)
python -m src.registry.promote --version 2                       # 4. go back to a previous version (US4.3)
```

### 1. Register a version (US4.1)

```bash
python -m src.registry.register --run-id <run_id> --note "why this version"
```

Each version stores its code version (Git commit), data version (DVC hashes), scores (`metric.*`)
and the note. Details and rules in [`src/registry/README.md`](src/registry/README.md).

### 2. Promote only if it is better (US4.2)

```bash
python -m src.registry.champion --version 5 --dry-run   # what would happen
python -m src.registry.champion --version 5             # compare with the champion and decide
python -m src.registry.champion --version 3 4 5         # several, in order
```

A version becomes champion **only if**:

| Check | Setting | Otherwise |
|---|---|---|
| Its training run has NDCG@10 | `metric: ndcg_at_10` | not promoted ("has no ndcg_at_10") |
| It was evaluated like the champion (same dataset and evaluation protocol) | `comparable_tags: [dataset, evaluation]` | not promoted ("not comparable"); a 1M score never replaces a 32M champion |
| Its NDCG@10 is **strictly** higher than the champion's (by more than `min_improvement`) | `higher_is_better: true`, `min_improvement: 0.0` | not promoted ("not better"); a tie keeps the champion |

With no champion yet, the first version with the metric is promoted. Nothing else ever moves the
alias, so **a model worse than the champion is never promoted**.

**Audit**: every decision is written on the candidate version as tags (`champion.decision` =
promoted/rejected, `champion.reason`, `champion.compared_with`, `champion.candidate_value`,
`champion.champion_value`, `champion.checked_at`). In the MLflow UI: Models → recommender → version → Tags.

**Roll back**: the replaced champion keeps the alias `previous-champion`; go back to it (or to
any version) with the command of the next section.

### 3. Change the model in use: promote and go back (US4.3)

The service loads `models:/recommender@champion`, so the model in use is changed by **moving a
label**, with no code change. `src/registry/promote.py` moves it by hand:

```bash
# Promote: propose a version as challenger, then make it the champion
python -m src.registry.promote --challenger 3     # version 3 gets the alias `challenger`
python -m src.registry.promote --dry-run          # what would happen, nothing changes
python -m src.registry.promote                    # the challenger becomes champion and loses `challenger`

# Go back to a previous model: move the champion alias to that version
python -m src.registry.promote --version 2
```

The command prints the champion before, the champion now and the link to its page in MLflow:

```
Promoted the challenger of 'recommender'.
  Champion before: version 2 (ndcg_at_10 0.1055)
  Champion now:    version 3 (ndcg_at_10 0.1100)
  MLflow:          https://dagshub.com/e26-kairi/team-B1-recsys.mlflow/#/models/recommender/versions/3
  To serve it: restart the service with MODEL_SOURCE=mlflow and check GET /health,
  or rebuild the online files with `python -m src.serving.build_artifacts`.
  To go back:  python -m src.registry.promote --version 2
```

| Case | What happens |
|---|---|
| A version has the alias `challenger` and you run the command | It gets `champion` and loses `challenger`; the old champion keeps `previous-champion` |
| `--version N` | The alias `champion` moves to version N (used to go back). A lower NDCG@10 prints a warning but is allowed: it is your decision |
| The version does not exist (or is not a number) | The command stops (exit code 2) with a message that names it and lists the existing versions. **The champion alias does not change** |
| No version has `challenger` and no `--version` | The command stops and says how to mark a challenger. Nothing changes |
| That version is already the champion | Nothing to move |

Every move is written on the new champion as tags: `champion.decision = manual`,
`champion.moved_by`, `champion.checked_at`, `champion.compared_with`.

**This command or the automatic check?** `src.registry.champion` (section 2) is the automatic
gate after a training: it never lets a worse model in. `src.registry.promote` is a person's
decision: promoting a challenger after looking at it, or going back when the new model misbehaves.

**See the new version in the service.** A running service keeps the model it loaded at start-up.
After moving the alias, restart it and check `/health`:

```bash
MODEL_SOURCE=mlflow uvicorn api.main:app          # loads models:/recommender@champion at start-up
curl http://127.0.0.1:8000/health
# {"status": "ok", "model": {"source": "mlflow", "name": "recommender", "alias": "champion", "version": "3"}}
```

The online service does not load MLflow: it reads the precomputed files (US6.7). After a promotion
or a rollback rebuild them from the new champion and upload them; `/health` then shows that
version under `model` and `serving_files`:

```bash
python -m src.serving.build_artifacts             # champion from MLflow -> artifacts/serving/
```

### Tests

`pytest tests/registry` runs against a real local MLflow server + registry (SQLite in a temporary
folder, no DagsHub). `tests/registry/test_promote.py` checks the promotion and rollback command
(US4.3), and `tests/registry/test_health_after_promotion.py` checks, with the real API and
`MODEL_SOURCE=mlflow`, that `/health` shows the new version after moving the alias and restarting,
and the previous one after going back. `tests/registry/test_never_promote_worse.py` checks the pipeline with the
US2.2 results (popularity 0.0121 → EASE 0.1055 → BPR 0.0875 ⇒ EASE is champion, BPR rejected), that
the champion's NDCG@10 never decreases over a random sequence of versions, ties, incomparable
datasets/protocols, missing metrics, dry runs, `min_improvement` and lower-is-better metrics.

---

## One-Command Retraining (Epic 5 / US5.2)

When monitoring detects a drop in quality (or new ratings are ready), `src/monitoring/retrain.py`
reruns the full pipeline — from the clean ratings up to a configurable date, through temporal split,
training, test scoring, MLflow logging, Model Registry registration (US4.1), and the champion
comparison gate (US4.2) — with a single command.

### Settings (`params.yaml → retraining`)

| Setting | Default | Meaning |
|---|---|---|
| `cutoff_date` | `"2023-10-13"` | Only ratings on or before this UTC date (`YYYY-MM-DD`) are used (`null` = all ratings). |
| `model` | `"ease"` | Model to retrain (`"ease"`, `"bpr"`, `"popularity"`, or `"svd"`). |
| `tune` | `false` | If `true`, reruns validation hyperparameter tuning; if `false`, uses `models.<model>` defaults. |
| `report_path` | `"reports/retraining_report.json"` | Local JSON report with data counts, scores, comparison vs previous champion, and registry decision. |

### Run retraining

```bash
python -m src.monitoring.retrain                           # uses cutoff_date and model from params.yaml
python -m src.monitoring.retrain --cutoff-date 2022-12-31  # override cutoff date from CLI
python -m src.monitoring.retrain --tune                    # include validation hyperparameter tuning
python -m src.monitoring.retrain --dry-run                 # register and compare, without moving @champion
python -m src.monitoring.retrain --no-tracking             # local train + score report only
```

### What is recorded in MLflow (AC4)

Every retraining run stores the date used and the exact comparison against the previous champion
directly on the MLflow run (and in `reports/retraining_report.json`):
* **Parameters**: `retraining.cutoff_date`, `retraining.effective_max_date`, `retraining.previous_champion_version`, `retraining.tune`, plus all model and split settings.
* **Tags**: `purpose=retraining`, `user_story=US5.2`, `retraining.cutoff_date`, `retraining.previous_champion_version`, `retraining.comparison_decision` (`promoted` / `rejected`), `retraining.comparison_reason`, `retraining.beats_previous_champion`.
* **Metrics**: the new test scores (`ndcg_at_10`, `precision_at_10`, `recall_at_10`) alongside `prev_champion_<metric>`, `delta_<metric>` (`candidate - previous_champion`), and `retraining_promoted` (`1` or `0`).
* **Artifact**: `retraining/retraining_report.json` with the full comparison breakdown.

As in US4.2, `@champion` only moves if the retrained model strictly beats the previous champion on
`NDCG@10` under the same evaluation protocol.

## Quality Monitoring Over Time (Epic 5 / US5.1)

To detect drops in recommendation quality over time, `src/monitoring/quality.py` splits the US2.2
temporal test ratings into consecutive time periods, evaluates the model currently in use
(`models:/recommender@champion` by default) with `NDCG@10` on every period, checks reliability and
minimum score thresholds, and logs the evolution to MLflow / DagsHub.

### Settings (`params.yaml → monitoring`)

| Setting | Default | Meaning |
|---|---|---|
| `period_freq` | `"Y"` | Consecutive period width: `"Y"` (year), `"Q"` (quarter), `"M"` (month), or fixed windows like `"90D"` / `"180D"`. |
| `min_ratings_per_period` | `500` | Minimum number of test ratings for a period to be judged. Periods with fewer ratings are flagged as `insufficient_ratings` and excluded from quality judgement. |
| `min_ndcg_at_10` | `0.08` | Minimum acceptable `NDCG@10` on reliable periods. Any reliable period below this threshold raises a `WARNING` in the logs and is recorded under `warnings` in the report. |
| `report_path` | `"reports/monitoring_quality.json"` | Local JSON report containing per-period scores, dates, reliability flags, and warnings. |

### Run monitoring

```bash
python -m src.monitoring.quality                          # champion from MLflow, logs chart to DagsHub
python -m src.monitoring.quality --period-freq Q          # quarterly periods
python -m src.monitoring.quality --no-tracking            # local JSON report only
python -m src.monitoring.quality --model-source baseline  # quick check against popularity baseline
```

### Viewing results in MLflow / DagsHub

Each monitoring run is logged to the team's shared MLflow server (`python -m src.tracking.ui`) with
tag `purpose=quality-monitoring` and `user_story=US5.1`:
* **Chart over time**: `period_ndcg_at_10` (plus `period_precision_at_10`, `period_recall_at_10`, `period_n_ratings`, `period_reliable`) are logged per period step so MLflow plots how quality changes across consecutive periods.
* **Period dates & full table**: saved in the run tag `monitoring.period_dates` and as artifacts (`monitoring/monitoring_periods.csv` and `monitoring/monitoring_quality.json`).
* **Drop detection**: tags `monitoring.quality_drop_detected` (`true`/`false`) and `monitoring.warnings_count`, plus `WARNING` log messages and entries in `reports/monitoring_quality.json → warnings`.

### Tests

```bash
pytest tests/monitoring/test_retrain.py
```

Runs end-to-end against a real local SQLite MLflow server + Model Registry (no DagsHub network
calls), checking cutoff-date filtering, CLI execution, registration, champion promotion/rejection,
and that the date and score comparison are saved on the MLflow run.

pytest tests/monitoring
```

Runs against a local SQLite MLflow tracking + registry store (no DagsHub network access) and verifies
consecutive period splitting, NDCG@10 calculation per period, MLflow time-series logging, unreliable
period flagging (AC2), and quality-drop warnings in logs and reports (AC4).

