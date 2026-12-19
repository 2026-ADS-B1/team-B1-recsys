# Analyst dashboard

Visual dashboard of the ratings and the data quality, so the team can understand the data without running
notebooks. Internal tool for the team, not for end users. It never loads the 32M raw ratings:
it reads small summary tables (the **data profile**, `data/profile/`), versioned with DVC.

## Open the dashboard (one command)

Once per clone: environment set up (see the main README, *For developers*) and DagsHub credentials saved (see [src/data/README.md](../src/data/README.md)). Then:

```bash
dvc pull                          # once, and again after someone updates the data
streamlit run dashboard/main.py   # the dashboard: http://localhost:8501
```

`dvc pull` downloads the versioned profile (a few MB), so you do **not** need the raw dataset to open the dashboard.

## What you see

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

## Update the profile (only when the data or the thresholds change)

Needs the raw MovieLens 32M in `data/raw/ml-32m/`: get it with `dvc pull data/raw/ml-32m.dvc` (or download
<https://files.grouplens.org/datasets/movielens/ml-32m.zip> and unzip; checksums in `data/raw/ml-32m/checksums.txt`).

```bash
python -m src.data.profiling --dvc        # builds data/profile/ (~1 min) and runs `dvc add data/profile`
git add data/profile.dvc && git commit -m "Update data profile"
dvc push && git push
```

Settings in `params.yaml` → `data`: `profile_dir` (where the profile is saved) and `profile_thresholds`
(the values of k offered in the filter; k = 1 and `min_ratings` are always added).
