"""Choose and load the model the service uses (US6.1 task 2 / E6 contract, issue #26).

Which model to use is read from environment variables, so a different model is
picked up just by restarting the service, without changing any code:

- MODEL_SOURCE=baseline (default): the team's popularity baseline
  (src/models/baseline.py), computed from the ratings at startup.
- MODEL_SOURCE=mlflow: the model registered in MLflow as MODEL_NAME with the
  alias MODEL_ALIAS (default: params.yaml -> registry, "recommender@champion"),
  on the MLflow server of params.yaml -> tracking.uri (issue #206). MLflow is only
  imported in this case, so it is not needed to run the baseline or the tests.

Model contract (agreed with US2.2 / US4.2):
  Input  – DataFrame with columns [user_id, movie_id], one row per candidate pair.
  Output – one numeric score per row (list, array, Series, or DataFrame with a
           "score" column). Higher score = more recommended.

For a *known* user the service builds (user_id, movie_id) pairs for every
candidate movie (≥ min_ratings ratings, genre/mood filter applied first, rated
movies excluded) and calls model.predict(pairs_df) at request time.

For a *guest or new* user (user_id is None or not in the data) the service falls
back to the pre-computed popularity ranking stored in LoadedModel.ranked_movies.
The baseline always uses this fallback path (predict=None).
"""

import os
from dataclasses import dataclass, field
from typing import Callable

import pandas as pd

from src.models.baseline import compute_movie_stats

DEFAULT_SOURCE = "baseline"
DEFAULT_MODEL_NAME = "recommender"
DEFAULT_MODEL_ALIAS = "champion"


class ModelLoadError(Exception):
    """The model could not be loaded (wrong settings or registry not reachable)."""


@dataclass
class LoadedModel:
    """A model ready to use, with both a popularity fallback and an optional scorer.

    Attributes
    ----------
    ranked_movies:
        Popularity-ranked movie table (movie_id, title, genres, score) used as
        the fallback for guest / new users.  Always populated.
    predict:
        Callable that accepts a DataFrame with columns [user_id, movie_id] and
        returns one numeric score per row.  None for the baseline (the fallback
        list is used for every user in that case).
    info:
        Metadata dict sent back by /health (source, name, alias, version).
    """

    ranked_movies: pd.DataFrame  # movie_id, title, genres, score (best first)
    predict: Callable[[pd.DataFrame], "pd.Series | list"] | None = None
    info: dict = field(default_factory=dict)  # source, name, alias, version
    # Movie-to-movie matrix of the model (src.models.item_scoring.ItemMatrix), when it has
    # one (EASE). With it the service recommends from any list of ratings (US2.3).
    item_matrix: object | None = None

    @property
    def label(self) -> str:
        """Short name sent back in every answer as "source"."""
        if self.info.get("source") == "baseline":
            return "popularity-baseline"
        return f"{self.info.get('name')}@{self.info.get('alias')} v{self.info.get('version')}"


def _attach_titles(scores: pd.DataFrame, movies_df: pd.DataFrame) -> pd.DataFrame:
    """Add title and genres to a (movie_id, score) table and sort it, best first."""
    ranked = scores.merge(
        movies_df[["movie_id", "title", "genres"]], on="movie_id", how="left"
    )
    return ranked.sort_values("score", ascending=False).reset_index(drop=True)


def _load_baseline(ratings_df, movies_df, min_ratings) -> LoadedModel:
    ranked = compute_movie_stats(
        ratings_df, min_ratings=min_ratings, movies_df=movies_df
    )
    info = {
        "source": "baseline",
        "name": "popularity-baseline",
        "alias": None,
        "version": "local",
    }
    # predict=None → service uses the popularity fallback for every user
    return LoadedModel(ranked_movies=ranked, predict=None, info=info)


def _mlflow_predict(mlflow_model) -> Callable[[pd.DataFrame], pd.Series]:
    """Wrap an MLflow pyfunc model into a predict(df) → Series callable."""

    def _predict(df: pd.DataFrame) -> pd.Series:
        """df must have columns [user_id, movie_id]."""
        raw = mlflow_model.predict(df)
        if isinstance(raw, pd.DataFrame):
            raw = raw["score"]
        return pd.Series(list(raw), index=df.index, dtype=float)

    return _predict


def _item_matrix_of(mlflow_model):
    """The movie-to-movie matrix of the loaded champion, or None if it has none (US2.3).

    Read from the stored model: no retraining, and it works with the versions that were
    registered before US2.3.
    """
    from src.models.item_scoring import ItemMatrix

    try:
        return ItemMatrix.from_pyfunc(mlflow_model)
    except (ValueError, AttributeError):
        return None


def _point_mlflow_at_team_server(mlflow) -> None:
    """Use the MLflow server of params.yaml -> tracking.uri (issue #206).

    Same settings as training and the registry (src/tracking/config.py):
    MLFLOW_TRACKING_URI wins over the file. For a remote server the credentials
    come from MLFLOW_TRACKING_USERNAME / MLFLOW_TRACKING_PASSWORD or, on local,
    from the DVC login in .dvc/config.local. Nothing is typed by hand.
    """
    from src.tracking.config import TrackingError, load_settings, resolve_credentials

    try:
        settings = load_settings()
    except TrackingError as exc:
        raise ModelLoadError(str(exc)) from exc
    if settings.is_remote:
        creds = resolve_credentials()
        if creds is not None:
            os.environ["MLFLOW_TRACKING_USERNAME"] = creds[0]
            os.environ["MLFLOW_TRACKING_PASSWORD"] = creds[1]
    mlflow.set_tracking_uri(settings.uri)


def _registry_defaults() -> tuple[str, str]:
    """Model name and champion alias from params.yaml -> registry (Epic 4)."""
    from src.registry.connection import registry_settings

    cfg = registry_settings(os.getenv("PARAMS_PATH", "params.yaml"))
    return str(cfg["model_name"]), str(cfg["champion_alias"])


def _load_from_mlflow(ratings_df, movies_df, min_ratings, name, alias) -> LoadedModel:
    """Load models:/<name>@<alias> from the MLflow registry.

    Model contract (US2.2 / US4.2 / E6):
      • Input  – DataFrame with columns [user_id, movie_id].
      • Output – one numeric score per row.

    The popularity fallback (ranked_movies) is computed from the baseline so
    that guest / new users always get a valid answer even when the MLflow model
    is not designed to handle cold-start users.
    """
    try:
        import mlflow
    except ImportError as exc:
        raise ModelLoadError(
            "MODEL_SOURCE=mlflow needs the mlflow package: pip install -r api/requirements.txt"
        ) from exc

    _point_mlflow_at_team_server(mlflow)
    try:
        version = mlflow.MlflowClient().get_model_version_by_alias(name, alias).version
        mlflow_model = mlflow.pyfunc.load_model(f"models:/{name}@{alias}")
    except Exception as exc:  # registry down, unknown name or alias...
        raise ModelLoadError(
            f"Could not load models:/{name}@{alias} from MLflow: {exc}"
        ) from exc

    # Build the popularity fallback for guest / new users by scoring every
    # candidate movie against a dummy user_id=0 (or we just use the baseline).
    ranked = compute_movie_stats(ratings_df, min_ratings=min_ratings, movies_df=movies_df)

    info = {"source": "mlflow", "name": name, "alias": alias, "version": str(version)}
    return LoadedModel(
        ranked_movies=ranked,
        predict=_mlflow_predict(mlflow_model),
        info=info,
        item_matrix=_item_matrix_of(mlflow_model),
    )


def load_model(
    ratings_df: pd.DataFrame, movies_df: pd.DataFrame, min_ratings: int
) -> LoadedModel:
    """Load the model chosen with the environment variables (see the module docstring)."""
    source = os.getenv("MODEL_SOURCE", DEFAULT_SOURCE).strip().lower()
    if source == "baseline":
        return _load_baseline(ratings_df, movies_df, min_ratings)
    if source == "mlflow":
        default_name, default_alias = _registry_defaults()
        name = os.getenv("MODEL_NAME", default_name)
        alias = os.getenv("MODEL_ALIAS", default_alias)
        return _load_from_mlflow(ratings_df, movies_df, min_ratings, name, alias)
    raise ModelLoadError(
        f"Unknown MODEL_SOURCE '{source}'. Use 'baseline' or 'mlflow'."
    )
