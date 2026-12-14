"""Read the MovieLens files (same formats as the batch job: .dat with '::', .csv or .parquet)."""

import logging
from pathlib import Path

import pandas as pd

logger = logging.getLogger(__name__)


COLUMN_ALIASES = {"movieId": "movie_id", "userId": "user_id"}


def _read_table(path: str | Path, dat_columns: list[str]) -> pd.DataFrame:
    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(
            f"Data file not found: {path}. Run 'dvc pull' (see README.md) or set the path with an environment variable."
        )
    if path.suffix == ".parquet":
        df = pd.read_parquet(path)
    else:
        with open(path, "r", encoding="latin-1") as f:
            first_line = f.readline()
        if "::" in first_line:
            df = pd.read_csv(
                path, sep="::", engine="python", names=dat_columns, encoding="latin-1"
            )
        else:
            df = pd.read_csv(path)
    return df.rename(columns=COLUMN_ALIASES)


def load_ratings(path: str | Path) -> pd.DataFrame:
    return _read_table(path, ["user_id", "movie_id", "rating", "timestamp"])


def load_movies(path: str | Path) -> pd.DataFrame:
    return _read_table(path, ["movie_id", "title", "genres"])


DETAIL_COLUMNS = ["movie_id", "poster_url", "director", "overview", "runtime_min"]


def load_movie_details(path: str | Path) -> pd.DataFrame:
    """Poster, director, overview and runtime of each movie (made by src/data/tmdb.py).

    If the file is missing the service still starts: the details are just empty.
    """
    path = Path(path)
    if not path.exists():
        logger.warning("Movie details not found: %s. Run 'dvc pull' to get posters and directors.", path)
        return pd.DataFrame(columns=DETAIL_COLUMNS)
    return pd.read_parquet(path, columns=DETAIL_COLUMNS)
