"""Tests for loading versioned MovieLens 32M data and configuration (US6.4)."""

import pytest

from api.config import load_settings
from api.data import load_movies, load_ratings
from api.service import RecommenderService


def test_movies_and_ratings_paths_are_read_from_params_yaml(tmp_path, monkeypatch):
    monkeypatch.delenv("MOVIES_PATH", raising=False)
    monkeypatch.delenv("RATINGS_PATH", raising=False)
    params = tmp_path / "params.yaml"
    params.write_text(
        "serving:\n"
        "  min_ratings: 10\n"
        '  movies_path: "data/raw/ml-32m/movies.csv"\n'
        '  ratings_path: "data/raw/ml-32m/ratings.csv"\n'
    )
    settings = load_settings(params)
    assert settings.movies_path == "data/raw/ml-32m/movies.csv"
    assert settings.ratings_path == "data/raw/ml-32m/ratings.csv"


def test_project_params_yaml_points_to_ml_32m(monkeypatch):
    monkeypatch.delenv("MOVIES_PATH", raising=False)
    monkeypatch.delenv("RATINGS_PATH", raising=False)
    settings = load_settings("params.yaml")
    assert settings.movies_path == "data/raw/ml-32m/movies.csv"
    assert settings.ratings_path == "data/raw/ml-32m/ratings.csv"


def test_ml_32m_csv_columns_are_renamed(tmp_path):
    movies_csv = tmp_path / "movies.csv"
    movies_csv.write_text(
        "movieId,title,genres\n1,Toy Story (1995),Animation|Children|Comedy\n",
        encoding="utf-8",
    )
    ratings_csv = tmp_path / "ratings.csv"
    ratings_csv.write_text(
        "userId,movieId,rating,timestamp\n1,1,4.5,978300000\n",
        encoding="utf-8",
    )

    movies = load_movies(movies_csv)
    ratings = load_ratings(ratings_csv)

    assert list(movies.columns) == ["movie_id", "title", "genres"]
    assert list(ratings.columns) == ["user_id", "movie_id", "rating", "timestamp"]


def test_missing_data_file_shows_dvc_pull_message(tmp_path):
    missing = tmp_path / "movies.csv"
    with pytest.raises(FileNotFoundError, match="dvc pull"):
        load_movies(missing)


def test_from_env_uses_configured_paths_and_fails_clearly_if_missing(
    tmp_path, monkeypatch
):
    params = tmp_path / "params.yaml"
    params.write_text(
        "serving:\n"
        "  min_ratings: 1\n"
        f'  movies_path: "{(tmp_path / "missing_movies.csv").as_posix()}"\n'
        f'  ratings_path: "{(tmp_path / "missing_ratings.csv").as_posix()}"\n'
    )
    monkeypatch.setenv("PARAMS_PATH", str(params))
    monkeypatch.delenv("MOVIES_PATH", raising=False)
    monkeypatch.delenv("RATINGS_PATH", raising=False)

    with pytest.raises(FileNotFoundError, match="dvc pull"):
        RecommenderService.from_env()
