"""Settings of the recommendation service, read from params.yaml (issues #28 and #30).

The values live in the `serving` section of params.yaml, at the root of the
repository, so they can be changed without touching the code. An environment
variable with the same name in capitals (for example MIN_RATINGS) overrides the
file, which is handy for a quick test. PARAMS_PATH points to another file.
"""

import os
from dataclasses import dataclass, field
from pathlib import Path

import yaml

DEFAULT_PARAMS_PATH = "params.yaml"
DEFAULT_MOVIES_PATH = "data/raw/ml-32m/movies.csv"
DEFAULT_RATINGS_PATH = "data/raw/ml-32m/ratings.csv"
DEFAULT_MOVIE_DETAILS_PATH = "data/movie_details/movie_details.parquet"
DEFAULT_ONBOARDING_TARGET = 10


class ConfigError(Exception):
    """params.yaml is missing a value or has a wrong one."""


@dataclass(frozen=True)
class ServingSettings:
    min_ratings: int
    moods: dict[str, list[str]] = field(default_factory=dict)  # mood -> genres
    movies_path: str = DEFAULT_MOVIES_PATH
    ratings_path: str = DEFAULT_RATINGS_PATH
    artifacts_dir: str | None = None
    movie_details_path: str = DEFAULT_MOVIE_DETAILS_PATH
    onboarding_target: int = DEFAULT_ONBOARDING_TARGET


def load_settings(path: str | Path | None = None) -> ServingSettings:
    """Read the `serving` section of params.yaml (environment variables win)."""
    path = Path(path or os.getenv("PARAMS_PATH", DEFAULT_PARAMS_PATH))
    if not path.exists():
        raise ConfigError(
            f"Settings file not found: {path}. Run the service from the repository root."
        )

    with open(path, encoding="utf-8") as f:
        serving = (yaml.safe_load(f) or {}).get("serving") or {}

    raw = os.getenv("MIN_RATINGS", serving.get("min_ratings"))
    if raw is None:
        raise ConfigError(f"Missing 'serving.min_ratings' in {path}.")
    try:
        min_ratings = int(raw)
    except (TypeError, ValueError) as exc:
        raise ConfigError(
            f"'min_ratings' must be a whole number, got {raw!r}."
        ) from exc
    if min_ratings < 1:
        raise ConfigError(f"'min_ratings' must be 1 or more, got {min_ratings}.")
    movies_path = os.getenv(
        "MOVIES_PATH", serving.get("movies_path") or DEFAULT_MOVIES_PATH
    )
    ratings_path = os.getenv(
        "RATINGS_PATH", serving.get("ratings_path") or DEFAULT_RATINGS_PATH
    )
    raw_artifacts = os.getenv("SERVING_ARTIFACTS_DIR", serving.get("artifacts_dir"))
    artifacts_dir = str(raw_artifacts).strip() if raw_artifacts else None
    movie_details_path = os.getenv(
        "MOVIE_DETAILS_PATH", serving.get("movie_details_path") or DEFAULT_MOVIE_DETAILS_PATH
    )
    onboarding_target = _read_onboarding_target(serving, path)
    return ServingSettings(
        min_ratings=min_ratings,
        moods=_read_moods(serving, path),
        movies_path=str(movies_path),
        ratings_path=str(ratings_path),
        artifacts_dir=artifacts_dir,
        movie_details_path=str(movie_details_path),
        onboarding_target=onboarding_target,
    )


def _read_onboarding_target(serving: dict, path: Path) -> int:
    raw = os.getenv(
        "ONBOARDING_TARGET",
        serving.get("onboarding_target", DEFAULT_ONBOARDING_TARGET),
    )
    try:
        target = int(raw)
    except (TypeError, ValueError) as exc:
        raise ConfigError(
            f"'onboarding_target' must be a whole number, got {raw!r}."
        ) from exc
    if target < 1:
        raise ConfigError(
            f"'onboarding_target' must be 1 or more, got {target}."
        )
    return target


def onboarding_target_from_params(path: str | Path | None = None) -> int:
    """Read serving.onboarding_target from params.yaml (or ONBOARDING_TARGET env var)."""
    env_val = os.getenv("ONBOARDING_TARGET")
    if env_val is not None and env_val.strip():
        return _read_onboarding_target({}, Path(DEFAULT_PARAMS_PATH))
    params_path = Path(path or os.getenv("PARAMS_PATH", DEFAULT_PARAMS_PATH))
    if not params_path.exists():
        return DEFAULT_ONBOARDING_TARGET
    with open(params_path, encoding="utf-8") as f:
        serving = (yaml.safe_load(f) or {}).get("serving") or {}
    return _read_onboarding_target(serving, params_path)


def _read_moods(serving: dict, path: Path) -> dict[str, list[str]]:
    """Check the `moods` section: each mood needs a non-empty list of genre names."""
    moods = serving.get("moods") or {}
    if not isinstance(moods, dict):
        raise ConfigError(
            f"'serving.moods' in {path} must map each mood to a list of genres."
        )
    checked = {}
    for mood, genres in moods.items():
        if (
            not isinstance(genres, list)
            or not genres
            or not all(isinstance(g, str) for g in genres)
        ):
            raise ConfigError(f"Mood '{mood}' in {path} needs a list of genre names.")
        checked[str(mood)] = genres
    return checked
