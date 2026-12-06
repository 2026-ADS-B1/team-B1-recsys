"""Load the CLEAN ratings produced by the data pipeline (US1.3) — US2.2 Task4.

The ranking models are trained on the team's official clean data: MovieLens 32M
filtered with k >= 10 by `src/data/cleaning.py` and versioned with DVC
(`data/processed.dvc`, 31,842,696 ratings, 200,947 users, 31,961 movies):

    dvc pull data/processed.dvc     # downloads data/processed/ from DagsHub
    -> data/processed/ratings.parquet   (user_id, movie_id, rating, timestamp)

There is NO silent fallback: if the clean file is missing the loader stops and says
how to get it, so a model can never be trained on other data by accident.
"""
from __future__ import annotations

import hashlib
import json
import logging
from pathlib import Path
from typing import Any, Dict, Optional, Union

import pandas as pd

logger = logging.getLogger(__name__)

RATING_COLUMNS = ["user_id", "movie_id", "rating", "timestamp"]


def file_md5(path: Union[str, Path], chunk: int = 1 << 20) -> str:
    """MD5 of a file (the same hash DVC uses for each file it versions)."""
    h = hashlib.md5()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(chunk), b""):
            h.update(block)
    return h.hexdigest()


def clean_data_dir(params_path: Union[str, Path] = "params.yaml",
                   processed_dir: Optional[Union[str, Path]] = None) -> Path:
    from src.data.cleaning import load_data_settings

    return Path(processed_dir or load_data_settings(params_path).processed_dir)


def load_clean_ratings(
    params_path: Union[str, Path] = "params.yaml",
    processed_dir: Optional[Union[str, Path]] = None,
) -> pd.DataFrame:
    """Return the clean ratings table (user_id, movie_id, rating, timestamp)."""
    ratings_file = clean_data_dir(params_path, processed_dir) / "ratings.parquet"
    if not ratings_file.exists():
        raise FileNotFoundError(
            f"Clean data not found at {ratings_file}. Get the team's version with "
            "`dvc pull data/processed.dvc` (or regenerate it from the raw MovieLens 32M "
            "with `python -m src.data.cleaning`, see README)."
        )
    df = pd.read_parquet(ratings_file)
    missing = set(RATING_COLUMNS) - set(df.columns)
    if missing:
        raise ValueError(f"{ratings_file} is missing columns {sorted(missing)}")
    logger.info("Loaded %s clean ratings (%d users, %d movies) from %s",
                f"{len(df):,}", df["user_id"].nunique(), df["movie_id"].nunique(), ratings_file)
    return df[RATING_COLUMNS]


def clean_data_info(params_path: Union[str, Path] = "params.yaml",
                    processed_dir: Optional[Union[str, Path]] = None) -> Dict[str, Any]:
    """MD5 of the clean files and the counts of the cleaning report (for run tags)."""
    folder = clean_data_dir(params_path, processed_dir)
    info: Dict[str, Any] = {}
    for name in ("ratings.parquet", "movies.parquet"):
        path = folder / name
        if path.exists():
            info[f"{name.split('.')[0]}_parquet_md5"] = file_md5(path)
    report = folder / "cleaning_report.json"
    if report.exists():
        summary = json.loads(report.read_text()).get("filtering_summary", {})
        info.update({k: summary.get(k) for k in ("clean_ratings", "clean_users", "clean_movies")})
    return info
