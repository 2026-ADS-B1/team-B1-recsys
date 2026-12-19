# Data

Where the data comes from, how it is checked and cleaned, how it is versioned with DVC, and how
the movie details from TMDB are made.

## Data versions with DVC

The raw data is **not stored in Git**. It lives in shared DagsHub storage and is versioned with [DVC](https://dvc.org). Git only tracks small pointer files (`.dvc`).

| | |
|---|---|
| Shared storage | DagsHub repository [`e26-kairi/team-B1-recsys`](https://dagshub.com/e26-kairi/team-B1-recsys) |
| DVC remote | `origin` → `https://dagshub.com/e26-kairi/team-B1-recsys.dvc` |
| Local folders | `data/raw/ml-32m/`, `data/processed/`, `data/movie_details/`, `data/profile/` (git-ignored) |

| Dataset | Pointer | Size |
|---|---|---|
| Raw MovieLens 32M | `data/raw/ml-32m.dvc` | ~955 MB |
| Clean ratings and movies | `data/processed.dvc` | ~210 MB |
| Movie details from TMDB | `data/movie_details.dvc` | ~20 MB |
| Data profile (dashboard) | `data/profile.dvc` | a few MB |

The older MovieLens 1M is still available in `data/raw/ml-1m.dvc`.

### 1. Get access (once)

1. Sign in to [dagshub.com](https://dagshub.com) with your GitHub account.
2. Ask the owner of the DagsHub repository (`e26-kairi`) to add you as a collaborator with **Write** permission, and accept the invitation.
3. Generate your personal token: DagsHub → your avatar → **Your settings** → **Tokens**.

### 2. Save your credentials (once per clone)

```bash
dvc remote modify origin --local user <your-dagshub-username>
dvc remote modify origin --local password <your-dagshub-token>
```
*The `--local` flag stores credentials in `.dvc/config.local`, which is git-ignored.*

### 3. Check the data

```bash
dvc status        # Must print: Data and pipelines are up to date.
```

The raw MovieLens 32M comes with its own checksums:

```bash
cd data/raw/ml-32m && md5sum -c checksums.txt   # every file must say OK
```

| File | MD5 |
|---|---|
| `links.csv` | `8f033867bcb4e6be8792b21468b4fa6e` |
| `movies.csv` | `0df90835c19151f9d819d0822e190797` |
| `ratings.csv` | `cf12b74f9ad4b94a011f079e26d4270a` |
| `tags.csv` | `963bf4fa4de6b8901868fddd3eb54567` |

### 4. Update or recover a data version

```bash
# Push new version
dvc add data/raw/ml-32m
git add data/raw/ml-32m.dvc
git commit -m "Update raw data"
dvc push
git push

# Recover previous version
git checkout <commit> -- data/raw/ml-32m.dvc
dvc checkout
```

---

## Validate and clean the data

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

---

## Movie details from TMDB (posters, directors, overviews)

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
2. Run the script (needs `data/raw/ml-32m/links.csv` from the raw MovieLens data):
   ```bash
   python -m src.data.tmdb --limit 100   # quick test with the first 100 movies
   python -m src.data.tmdb --dvc         # every movie (~45 min) and `dvc add`
   git add data/movie_details.dvc data/.gitignore && git commit -m "Update movie details"
   dvc push && git push
   ```

The web must credit TMDB as the source of the images and details (TMDB terms of use).
