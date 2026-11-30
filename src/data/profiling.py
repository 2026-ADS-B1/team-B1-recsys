"""Data profiling for the analyst dashboard (US1.5 - Task 1).

The dashboard cannot load 32 million ratings every time somebody opens it, so
this module does the heavy work once and saves small summary tables that the
dashboard reads in a second:

    data/raw/ratings.csv (32M rows)
            |
            v   python -m src.data.profiling
    data/profile/
        movie_rating_counts.parquet  -> how many ratings of each value per movie
        user_activity.parquet        -> how many ratings each user gave
        movie_activity.parquet       -> how many ratings each movie got (+ title, genres)
        threshold_grid.parquet       -> size and sparsity after each threshold k
        quality.parquet              -> missing, duplicated and invalid values per table
        summary.json                 -> totals and when the profile was made

AC1 (US1.5): ratings per value, per user and per movie, and the sparsity
before and after the chosen threshold.
AC2 (US1.5): missing values, duplicates and invalid values of each table,
counted with the same rules as the pipeline checks (US1.3,
`count_quality_issues`).

The threshold filter is the same function the cleaning pipeline uses
(US1.3, `filter_ratings_by_threshold`), so the numbers in the dashboard match
the clean data exactly.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import time
from typing import Any, Dict, Iterable, List, Optional, Tuple

import numpy as np
import pandas as pd
import yaml

from src.data.cleaning import filter_ratings_by_threshold
from src.data.validation import count_quality_issues

DEFAULT_PARAMS_PATH = "params.yaml"
DEFAULT_RAW_DIR = "data/raw"
DEFAULT_PROFILE_DIR = "data/profile"
DEFAULT_MIN_RATINGS = 10
DEFAULT_THRESHOLDS: Tuple[int, ...] = (1, 5, 10, 20, 50, 100)

# Names of the tables saved in the profile folder.
TABLES = ("movie_rating_counts", "user_activity", "movie_activity", "threshold_grid", "quality")
SUMMARY_FILE = "summary.json"


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class ProfilingSettings:
    """Where to read the raw data, where to save the profile and which thresholds to try."""

    raw_dir: Path
    profile_dir: Path
    min_ratings: int
    thresholds: Tuple[int, ...]


def load_profiling_settings(path: str | Path | None = None) -> ProfilingSettings:
    """Read the profiling settings from the `data` section of params.yaml.

    Uses `data.raw_dir`, `data.min_ratings` (the chosen threshold, US1.3),
    `data.profile_dir` and `data.profile_thresholds`. Missing values fall back
    to the defaults above. The chosen threshold is always added to the list of
    thresholds, so the dashboard can show "before" (k=1) and "after" (chosen k).
    """
    params_path = Path(path or DEFAULT_PARAMS_PATH)
    data_cfg: Dict[str, Any] = {}
    if params_path.exists():
        with open(params_path, "r", encoding="utf-8") as f:
            data_cfg = (yaml.safe_load(f) or {}).get("data") or {}

    min_ratings = int(data_cfg.get("min_ratings", DEFAULT_MIN_RATINGS))
    thresholds = data_cfg.get("profile_thresholds") or list(DEFAULT_THRESHOLDS)
    all_k = sorted({1, min_ratings, *(int(k) for k in thresholds)})
    if any(k < 1 for k in all_k):
        raise ValueError(f"Thresholds must be 1 or more, got {all_k}.")

    return ProfilingSettings(
        raw_dir=Path(data_cfg.get("raw_dir", DEFAULT_RAW_DIR)),
        profile_dir=Path(data_cfg.get("profile_dir", DEFAULT_PROFILE_DIR)),
        min_ratings=min_ratings,
        thresholds=tuple(all_k),
    )


# ---------------------------------------------------------------------------
# Loading the raw data
# ---------------------------------------------------------------------------
# Small types (32M rows in ~650 MB instead of >1 GB). They are "nullable"
# (capital letter): a missing value is kept as <NA> instead of crashing the
# load, so the quality panel can count it (AC2).
RATINGS_DTYPES = {"userId": "Int32", "movieId": "Int32", "rating": "Float32", "timestamp": "Int64"}


def load_raw_ratings(raw_dir: str | Path) -> pd.DataFrame:
    """Load `ratings.csv` with small, nullable types.

    Returns the columns `user_id`, `movie_id`, `rating` (and `timestamp` if
    the file has it). There is no silent fallback to another dataset: if the
    file is missing, it stops with a clear message, so we always know which
    data the dashboard shows.
    """
    path = Path(raw_dir) / "ratings.csv"
    if not path.exists():
        raise FileNotFoundError(
            f"'{path}' not found. Get the raw data with `dvc pull` or set data.raw_dir in params.yaml."
        )
    df = pd.read_csv(path, usecols=lambda c: c in RATINGS_DTYPES, dtype=RATINGS_DTYPES)
    return df.rename(columns={"userId": "user_id", "movieId": "movie_id"})


def load_raw_movies(raw_dir: str | Path) -> pd.DataFrame:
    """Load `movies.csv` with the columns `movie_id`, `title`, `genres`."""
    path = Path(raw_dir) / "movies.csv"
    if not path.exists():
        raise FileNotFoundError(f"'{path}' not found. Get the raw data with `dvc pull`.")
    df = pd.read_csv(path, dtype={"movieId": "Int32"})
    return df.rename(columns={"movieId": "movie_id"})[["movie_id", "title", "genres"]]


# ---------------------------------------------------------------------------
# Summary tables (AC1)
# ---------------------------------------------------------------------------
def movie_rating_counts(ratings: pd.DataFrame) -> pd.DataFrame:
    """Count how many ratings of each value each movie got.

    One row per (movie_id, rating). It is small (at most 10 values per movie)
    and keeps enough detail to rebuild the rating distribution for any group of
    movies later, for example one genre (AC3).
    """
    counts = (
        ratings.groupby(["movie_id", "rating"], observed=True)
        .size()
        .reset_index(name="n_ratings")
    )
    counts["rating"] = counts["rating"].astype("float32")
    counts["n_ratings"] = counts["n_ratings"].astype("int64")
    return counts


def rating_value_counts(
    movie_rating_counts_df: pd.DataFrame,
    movie_ids: Optional[Iterable[int]] = None,
) -> pd.DataFrame:
    """How many ratings there are for each value (0.5, 1.0, ... 5.0) and their share in %.

    If `movie_ids` is given, only those movies are counted.
    """
    df = movie_rating_counts_df
    if movie_ids is not None:
        df = df[df["movie_id"].isin(set(movie_ids))]
    out = df.groupby("rating", observed=True)["n_ratings"].sum().reset_index()
    total = out["n_ratings"].sum()
    out["pct"] = (out["n_ratings"] / total * 100).round(2) if total else 0.0
    return out.sort_values("rating").reset_index(drop=True)


def user_activity(ratings: pd.DataFrame) -> pd.DataFrame:
    """Number of ratings given by each user."""
    out = ratings.groupby("user_id").size().reset_index(name="n_ratings")
    out["n_ratings"] = out["n_ratings"].astype("int64")
    return out


def movie_activity(movie_rating_counts_df: pd.DataFrame, movies: pd.DataFrame) -> pd.DataFrame:
    """Number of ratings and mean rating of each rated movie, with its title and genres.

    Built from `movie_rating_counts` (no second pass over the 32M rows):
    mean = sum(rating x count) / sum(count).
    """
    df = movie_rating_counts_df.assign(
        weighted=movie_rating_counts_df["rating"].astype("float64") * movie_rating_counts_df["n_ratings"]
    )
    agg = df.groupby("movie_id").agg(n_ratings=("n_ratings", "sum"), weighted=("weighted", "sum"))
    agg["mean_rating"] = (agg["weighted"] / agg["n_ratings"]).round(3)
    agg = agg.drop(columns="weighted").reset_index()
    return agg.merge(movies, on="movie_id", how="left")[
        ["movie_id", "title", "genres", "n_ratings", "mean_rating"]
    ]


def sparsity_stats(n_ratings: int, n_users: int, n_movies: int) -> Dict[str, float]:
    """Density and sparsity of the user x movie matrix, in %.

    density = ratings / (users x movies);  sparsity = 100 - density.
    """
    possible = n_users * n_movies
    if possible == 0:  # the threshold removed everything: there is no matrix
        return {"density_pct": float("nan"), "sparsity_pct": float("nan")}
    density = n_ratings / possible * 100
    return {"density_pct": round(density, 4), "sparsity_pct": round(100 - density, 4)}


def threshold_grid(ratings: pd.DataFrame, thresholds: Iterable[int]) -> pd.DataFrame:
    """Size and sparsity of the data after each minimum-ratings threshold k.

    Uses the same k-core filter as the cleaning pipeline (US1.3): users and
    movies with fewer than k ratings are removed until none is left. k = 1
    means "no filter", that is, the data before the threshold.
    """
    rows: List[Dict[str, Any]] = []
    for k in sorted(set(int(k) for k in thresholds)):
        _, stats = filter_ratings_by_threshold(
            ratings, min_ratings=k, user_col="user_id", movie_col="movie_id", iterative=True
        )
        n_r, n_u, n_m = stats["clean_ratings"], stats["clean_users"], stats["clean_movies"]
        rows.append(
            {
                "k": k,
                "n_ratings": n_r,
                "n_users": n_u,
                "n_movies": n_m,
                "pct_ratings_kept": round(100 - stats["pct_ratings_removed"], 2),
                "pct_users_kept": round(100 - stats["pct_users_removed"], 2),
                "pct_movies_kept": round(100 - stats["pct_movies_removed"], 2),
                **sparsity_stats(n_r, n_u, n_m),
            }
        )
    return pd.DataFrame(rows)


def activity_histogram(counts: pd.Series, n_bins: int = 25) -> pd.DataFrame:
    """Group "ratings per user" (or per movie) into bins that grow exponentially.

    Activity has a long tail (most users rate a few movies, a few rate
    thousands), so equal-width bins would put almost everything in the first
    bar. Bins like 1-2, 2-3, ... 100-140, 140-200 ... show the whole shape.

    Returns one row per bin: `bin_start`, `bin_end` (not included), `label`
    and `n_entities` (how many users or movies fall in it).
    """
    values = counts.to_numpy()
    if len(values) == 0:
        return pd.DataFrame(columns=["bin_start", "bin_end", "label", "n_entities"])
    low, top = max(1, int(values.min())), int(values.max()) + 1
    edges = np.unique(np.round(np.geomspace(low, top, n_bins + 1)).astype(int))
    if edges[-1] < top:
        edges = np.append(edges, top)
    if len(edges) < 2:
        edges = np.array([low, top + 1])
    binned = pd.cut(values, bins=edges, right=False)
    n_entities = pd.Series(binned).value_counts(sort=False).to_numpy()
    starts, ends = edges[:-1], edges[1:]
    labels = [f"{s}" if e - s == 1 else f"{s}-{e - 1}" for s, e in zip(starts, ends)]
    return pd.DataFrame(
        {"bin_start": starts, "bin_end": ends, "label": labels, "n_entities": n_entities}
    )


# ---------------------------------------------------------------------------
# Build, save and load the whole profile
# ---------------------------------------------------------------------------
def build_profile(
    ratings: pd.DataFrame,
    movies: pd.DataFrame,
    thresholds: Iterable[int] = DEFAULT_THRESHOLDS,
    min_ratings: int = DEFAULT_MIN_RATINGS,
    source: str = "",
) -> Tuple[Dict[str, pd.DataFrame], Dict[str, Any]]:
    """Compute every summary table plus a small `summary` dict with the totals."""
    mrc = movie_rating_counts(ratings)
    tables = {
        "movie_rating_counts": mrc,
        "user_activity": user_activity(ratings),
        "movie_activity": movie_activity(mrc, movies),
        "threshold_grid": threshold_grid(ratings, set(thresholds) | {1, int(min_ratings)}),
        "quality": count_quality_issues(ratings, movies),
    }
    quality = tables["quality"]
    n_blocking = int(quality.loc[quality["blocking"], "n_problems"].sum())
    n_ratings = int(len(ratings))
    n_users = int(ratings["user_id"].nunique())
    n_movies = int(ratings["movie_id"].nunique())
    summary = {
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": source,
        "n_ratings": n_ratings,
        "n_users": n_users,
        "n_movies_rated": n_movies,
        "n_movies_catalog": int(movies["movie_id"].nunique()),
        "mean_rating": round(float(ratings["rating"].mean()), 3),
        "min_ratings": int(min_ratings),
        "thresholds": sorted(int(k) for k in tables["threshold_grid"]["k"]),
        # Same verdict as the pipeline: FAILED if any blocking check finds a problem
        "quality_status": "PASSED" if n_blocking == 0 else "FAILED",
        "quality_problems": int(quality["n_problems"].sum()),
        "quality_blocking_problems": n_blocking,
        **sparsity_stats(n_ratings, n_users, n_movies),
    }
    return tables, summary


def save_profile(
    tables: Dict[str, pd.DataFrame], summary: Dict[str, Any], profile_dir: str | Path
) -> Path:
    """Save each table as Parquet and the summary as JSON in `profile_dir`."""
    out = Path(profile_dir)
    out.mkdir(parents=True, exist_ok=True)
    for name in TABLES:
        tables[name].to_parquet(out / f"{name}.parquet", index=False)
    with open(out / SUMMARY_FILE, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    return out


def load_profile(profile_dir: str | Path) -> Tuple[Dict[str, pd.DataFrame], Dict[str, Any]]:
    """Read the profile saved by `save_profile` (this is what the dashboard calls)."""
    folder = Path(profile_dir)
    summary_path = folder / SUMMARY_FILE
    if not summary_path.exists():
        raise FileNotFoundError(
            f"No profile in '{folder}'. Create it with: python -m src.data.profiling"
        )
    missing = [name for name in TABLES if not (folder / f"{name}.parquet").exists()]
    if missing:
        raise FileNotFoundError(
            f"The profile in '{folder}' is out of date (missing {missing}). "
            "Create it again with: python -m src.data.profiling"
        )
    tables = {name: pd.read_parquet(folder / f"{name}.parquet") for name in TABLES}
    with open(summary_path, "r", encoding="utf-8") as f:
        summary = json.load(f)
    return tables, summary


# ---------------------------------------------------------------------------
# Command line
# ---------------------------------------------------------------------------
def main(argv: Optional[List[str]] = None) -> None:
    parser = argparse.ArgumentParser(
        description="Build the summary tables the analyst dashboard reads (US1.5)."
    )
    parser.add_argument("--params-path", default=DEFAULT_PARAMS_PATH, help="Path to params.yaml")
    parser.add_argument("--data-dir", default=None, help="Raw data folder (default: data.raw_dir)")
    parser.add_argument("--output-dir", default=None, help="Profile folder (default: data.profile_dir)")
    args = parser.parse_args(argv)

    settings = load_profiling_settings(args.params_path)
    raw_dir = Path(args.data_dir) if args.data_dir else settings.raw_dir
    profile_dir = Path(args.output_dir) if args.output_dir else settings.profile_dir

    start = time.perf_counter()
    try:
        print(f"Loading ratings from {raw_dir / 'ratings.csv'} ...")
        ratings = load_raw_ratings(raw_dir)
        movies = load_raw_movies(raw_dir)
    except FileNotFoundError as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)
    print(f"Loaded {len(ratings):,} ratings. Building profile (thresholds {list(settings.thresholds)}) ...")

    tables, summary = build_profile(
        ratings,
        movies,
        thresholds=settings.thresholds,
        min_ratings=settings.min_ratings,
        source=str(raw_dir / "ratings.csv"),
    )
    save_profile(tables, summary, profile_dir)

    grid = tables["threshold_grid"].set_index("k")
    before, after = grid.loc[1], grid.loc[settings.min_ratings]
    print("\n================ DATA PROFILE (US1.5) ================")
    print(
        f"Ratings / users / movies : {summary['n_ratings']:,} / "
        f"{summary['n_users']:,} / {summary['n_movies_rated']:,}"
    )
    print(f"Sparsity before (k=1)    : {before['sparsity_pct']:.4f}%")
    print(f"Sparsity after  (k={settings.min_ratings:<3})  : {after['sparsity_pct']:.4f}%")
    print(
        f"Data quality             : {summary['quality_status']} "
        f"({summary['quality_problems']:,} problems, {summary['quality_blocking_problems']:,} blocking)"
    )
    print(f"Profile saved to         : {profile_dir}")
    print(f"Time                     : {time.perf_counter() - start:.0f} s")
    print("======================================================")


if __name__ == "__main__":
    main()
