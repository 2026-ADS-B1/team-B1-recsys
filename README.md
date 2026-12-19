<picture>
  <source media="(prefers-color-scheme: dark)" srcset="reports/figures/banner-dark.svg">
  <img src="reports/figures/banner-light.svg" alt="Videoclub Disco Loco: what to watch tonight">
</picture>

**An online video store that tells you what to watch tonight.**
Walk in, pick your member card, and get movies chosen for your taste, or tell the clerk the genre
or mood you feel like. Behind the counter: a recommender trained on 32 million ratings.

---

## Try it

**👉 https://team-b1-recsys.onrender.com**

| How to come in | What you get |
|---|---|
| Pick one of the **member cards** at the counter | Personal picks from that member's rated movies, leaving out what they have seen |
| **New member** | Rate a few movies you know when you sign up, and get real picks from the start |
| **Guest** | Choose a genre or a mood: suggestions with no history at all |

Then browse the shelves: the catalogue with posters, search by title, filters by genre, director
and decade, and a page for every movie with similar films.

*The free server sleeps after a while without visits, so the first load can take a minute.*

---

## Quick start (Docker)

Run the whole app on your computer with [Git](https://git-scm.com/),
[Docker Desktop](https://www.docker.com/products/docker-desktop/) and [DVC](https://dvc.org/doc/install):

```bash
git clone https://github.com/2026-ADS-B1/team-B1-recsys.git && cd team-B1-recsys
dvc pull data/processed.dvc        # the clean MovieLens 32M (~210 MB), needs DagsHub access (see below)
cp .env.example .env               # optional: your own settings
docker compose up --build
```

| Open | Address |
|---|---|
| Web app | http://localhost:8000 |
| API documentation | http://localhost:8000/docs |
| Health check (shows the model in use) | http://localhost:8000/health |

Stop it with `Ctrl+C`. More options (memory, settings, publishing online) in
[src/serving/README.md](src/serving/README.md).

---

## Architecture

What runs when someone opens the web app:

```mermaid
flowchart LR
  user(["Visitor<br/>browser"])
  subgraph service["FastAPI service · Docker / Render"]
    web["Web app<br/>HTML · CSS · JS"]
    api["API<br/>recommendations · catalogue · accounts"]
  end
  files[("Serving files<br/>champion model + catalogue")]
  db[("Database<br/>members and ratings")]
  bucket[("Shared bucket<br/>DagsHub")]
  user --> web --> api
  api -- loads at start-up --> files
  api <--> db
  bucket -- version in use --> files
  classDef app fill:#2a211b,stroke:#d9a441,color:#efe5d3
  classDef store fill:#f3ece0,stroke:#8a5f14,color:#2a1f17
  classDef person fill:#d9a441,stroke:#8a5f14,color:#1b1512
  class web,api app
  class files,db,bucket store
  class user person
```

- **One service, one address**: FastAPI serves both the web app and the API, in one Docker container
  (on Render online, on your computer with `docker compose`).
- **Light model files**: the service does not train nor read the 32M ratings. At start-up it loads
  the files of the model in use (the `@champion`) and the catalogue, downloaded from the shared
  bucket, so it starts in seconds and fits in a small server.
- **Members and ratings** are kept in a database: Postgres online, a SQLite file on your computer.

---

## Project structure

| Folder | What it does | Details |
|---|---|---|
| `web/` | The Videoclub Disco Loco web app (plain HTML, CSS and JS, no build step) | [web/README.md](web/README.md) |
| `api/` | FastAPI service: recommendations, catalogue, accounts and ratings; serves the web app | [api/README.md](api/README.md) |
| `src/data/` | Data checks and cleaning, data profile, movie details from TMDB | [src/data/README.md](src/data/README.md) |
| `src/models/` | Recommendation models (popularity, EASE, BPR-MF, SVD), training and evaluation | [src/models/README.md](src/models/README.md) |
| `src/tracking/` | Shared experiment tracking with MLflow | [src/tracking/README.md](src/tracking/README.md) |
| `src/registry/` | Model versions and the champion: register, compare, promote, go back | [src/registry/README.md](src/registry/README.md) |
| `src/serving/` | Light files of the champion for the online service, shared bucket, Docker and Render | [src/serving/README.md](src/serving/README.md) |
| `src/monitoring/` | Quality over time and one-command retraining | [src/monitoring/README.md](src/monitoring/README.md) |
| `dashboard/` | Analyst dashboard of the data and its quality (Streamlit) | [dashboard/README.md](dashboard/README.md) |
| `data/` | DVC pointers to the raw, clean and profile data and the movie details (the data is not in Git) | |
| `notebooks/` | Data exploration and the choice of the demo users | |
| `reports/` | Model results and monitoring reports | |
| `tests/` | Python tests, one folder per part (web tests are in `web/tests/`) | |
| `params.yaml` | Every setting in one place: data, models, serving, registry, monitoring | |

---

## For developers

### 1. Set up

**Python 3.12** (the version the champion model was saved with):

```bash
python -m venv .venv && source .venv/bin/activate     # Windows: .venv\Scripts\activate
pip install -r api/requirements.txt
pip install -r src/tracking/requirements.txt          # MLflow, to train and log models
```

### 2. Get the data (DVC + DagsHub)

The data is not in Git: it lives in the shared [DagsHub](https://dagshub.com/e26-kairi/team-B1-recsys)
storage. Ask `e26-kairi` to add you as a collaborator, create a token in DagsHub
(*Your settings → Tokens*) and save it once per clone:

```bash
dvc remote modify origin --local user <your-dagshub-username>
dvc remote modify origin --local password <your-dagshub-token>
dvc pull                       # everything, or one dataset, e.g. dvc pull data/processed.dvc
```

| Dataset | Pointer | Size |
|---|---|---|
| Raw MovieLens 32M | `data/raw/ml-32m.dvc` | ~955 MB |
| Clean ratings and movies | `data/processed.dvc` | ~210 MB |
| Movie details from TMDB | `data/movie_details.dvc` | ~20 MB |
| Data profile (dashboard) | `data/profile.dvc` | a few MB |

### 3. Run the service

```bash
uvicorn api.main:app --reload      # web app and API at http://127.0.0.1:8000
```

### 4. Run the tests

```bash
pytest                             # every Python test (or one part: pytest tests/api)
node --test web/tests/*.test.js    # web app tests (Node 22)
```

GitHub Actions runs the linter (`ruff`), the Python tests and the web tests on every pull request.

### 5. Settings

- **`params.yaml`**: every setting of the project in one place (data thresholds, models, serving,
  registry, monitoring, retraining), so nothing is hard-coded.
- **`.env`** (copy [.env.example](.env.example)): settings of your own computer or server, such as
  data paths, the database and access tokens. It is ignored by Git: never commit real passwords or
  tokens.

---

## ML pipeline

How the model in use is built and kept up to date:

```mermaid
flowchart LR
  raw[("MovieLens 32M<br/>raw data · DVC")] --> clean["Cleaning<br/>checks · k ≥ 10"]
  clean --> data[("Clean data<br/>DVC")]
  data --> train["Training<br/>EASE · BPR · popularity"]
  train -. every run .-> mlflow[("MLflow<br/>experiments")]
  train --> registry["Model Registry<br/>versions"]
  registry -- only if better --> champ{{"@champion"}}
  champ --> export["Serving files<br/>shared bucket"]
  champ -.-> monitor["Monitoring<br/>quality per period"]
  monitor -. quality drops .-> retrain["Retraining<br/>one command"]
  retrain -.-> train
  classDef step fill:#2a211b,stroke:#d9a441,color:#efe5d3
  classDef store fill:#f3ece0,stroke:#8a5f14,color:#2a1f17
  classDef star fill:#d9a441,stroke:#8a5f14,color:#1b1512
  class clean,train,registry,export,monitor,retrain step
  class raw,data,mlflow store
  class champ star
```

1. **Data**: MovieLens 32M is checked and cleaned (users and movies with at least 10 ratings) and
   versioned with DVC on DagsHub, together with the posters and details from TMDB.
2. **Training**: several models are trained and compared with the same protocol. Every run is
   logged in MLflow with its code version, data version and scores.
3. **Registry**: every model is saved as a version; the one in use carries the `@champion` label
   and only moves if a new model is strictly better.
4. **Serving**: the champion is exported to light files and published in the shared bucket, where
   the online service picks it up.
5. **Over time**: monitoring measures the quality period by period and warns when it drops;
   retraining rebuilds the model with one command.

One command per step, in order:

```bash
python -m src.data.cleaning --dvc                       # 1. check and clean the raw data, version it with DVC
python -m src.models.train_ranking                      # 2. train and compare the models, log them in MLflow
python -m src.registry.register --run-id <run_id>       # 3. save a trained model as a new version
python -m src.registry.champion --version <n>           # 4. make it champion, only if it is better
python -m src.registry.promote --version <n>            #    or promote / go back by hand
python -m src.serving.build_artifacts                   # 5. export the champion for the online service...
python -m src.serving.bucket upload                     #    ...and publish it in the shared bucket
python -m src.monitoring.quality                        # 6. measure the quality period by period
python -m src.monitoring.retrain                        # 7. retrain with one command up to a chosen date
```

**Results** on the clean MovieLens 32M (200,947 test users, temporal split):

| Model | NDCG@10 | Precision@10 | Recall@10 |
|---|---|---|---|
| **EASE** (in use) | **0.1055** | **0.0656** | **0.1203** |
| BPR-MF | 0.0875 | 0.0557 | 0.1004 |
| Popularity (baseline) | 0.0121 | 0.0101 | 0.0165 |

EASE is 8.7 times better than popularity on NDCG@10. Protocol and full results in
[src/models/README.md](src/models/README.md).

---

## Tools

| Tool | What for | Command |
|---|---|---|
| **Analyst dashboard** | Understand the ratings and the data quality without notebooks | `pip install -r dashboard/requirements.txt` then `streamlit run dashboard/main.py` |
| **MLflow** | Find, compare and repeat any training | `python -m src.tracking.ui` |
| **TMDB details** | Posters, directors and overviews of the catalogue (asked once, versioned with DVC) | `dvc pull data/movie_details.dvc` |

Details in [dashboard/README.md](dashboard/README.md), [src/tracking/README.md](src/tracking/README.md)
and [src/data/README.md](src/data/README.md).

---

## Data and credits

- Ratings: [MovieLens 32M](https://grouplens.org/datasets/movielens/32m/) by GroupLens Research.
- Posters and movie details: [TMDB](https://www.themoviedb.org). This product uses the TMDB API but
  is not endorsed or certified by TMDB.
