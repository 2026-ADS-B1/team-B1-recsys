"""Load the CLEAN ratings produced by the data pipeline of US1.3 (US2.2 t1).

The models of US2.2 t1 must be trained on clean data, not on the raw MovieLens files.
The clean data is produced by `src/data/cleaning.py` (US1.3) and versioned with DVC
(`data/processed.dvc`):

    dvc pull                       # downloads data/processed/ from DagsHub
    -> data/processed/ratings.parquet   (user_id, movie_id, rating, timestamp)

If `data/processed/ratings.parquet` is missing but the raw MovieLens 1M files are in
`data/raw/ml-1m/`, the US1.3 cleaning is run here with the threshold from params.yaml
(`data.min_ratings`) so that training never silently falls back to raw data.
"""
from __future__ import annotations

import logging
from pathlib import Path
from typing import Optional, Union

import pandas as pd

logger = logging.getLogger(__name__)

RATING_COLUMNS = ["user_id", "movie_id", "rating", "timestamp"]


def _read_raw_ml1m(raw_dir: Path) -> tuple[pd.DataFrame, pd.DataFrame, Optional[pd.DataFrame]]:
    ratings = pd.read_csv(raw_dir / "ratings.dat", sep="::", engine="python",
                          names=RATING_COLUMNS, encoding="latin-1")
    movies = pd.read_csv(raw_dir / "movies.dat", sep="::", engine="python",
                         names=["movie_id", "title", "genres"], encoding="latin-1")
    users_path = raw_dir / "users.dat"
    users = None
    if users_path.exists():
        users = pd.read_csv(users_path, sep="::", engine="python",
                            names=["user_id", "gender", "age", "occupation", "zip"],
                            encoding="latin-1")
    return ratings, movies, users


def load_clean_ratings(
    params_path: Union[str, Path] = "params.yaml",
    processed_dir: Optional[Union[str, Path]] = None,
    raw_dir: Union[str, Path] = "data/raw/ml-1m",
    build_if_missing: bool = True,
) -> pd.DataFrame:
    """Return the clean ratings table (user_id, movie_id, rating, timestamp).

    Args:
        params_path: params.yaml with the `data` section of US1.3.
        processed_dir: folder with ratings.parquet (default: data.processed_dir).
        raw_dir: raw MovieLens 1M folder, used only to rebuild missing clean data.
        build_if_missing: run the US1.3 cleaning when the clean file is missing.
    """
    from src.data.cleaning import clean_and_save_data, load_data_settings

    settings = load_data_settings(params_path)
    out_dir = Path(processed_dir or settings.processed_dir)
    ratings_file = out_dir / "ratings.parquet"

    if not ratings_file.exists():
        raw = Path(raw_dir)
        if not build_if_missing or not (raw / "ratings.dat").exists():
            raise FileNotFoundError(
                f"Clean data not found at {ratings_file}. Run `dvc pull` (US3.1/US1.3) "
                f"or put MovieLens 1M in {raw} so it can be cleaned."
            )
        logger.info("Clean data missing: running US1.3 cleaning on %s (k=%d)", raw, settings.min_ratings)
        ratings, movies, users = _read_raw_ml1m(raw)
        clean_and_save_data(
            ratings, movies, users_df=users, min_ratings=settings.min_ratings,
            output_dir=out_dir, report_path=Path(settings.report_path),
        )

    df = pd.read_parquet(ratings_file)
    missing = set(RATING_COLUMNS) - set(df.columns)
    if missing:
        raise ValueError(f"{ratings_file} is missing columns {sorted(missing)}")
    logger.info("Loaded %s clean ratings (%d users, %d movies) from %s",
                f"{len(df):,}", df["user_id"].nunique(), df["movie_id"].nunique(), ratings_file)
    return df[RATING_COLUMNS]
