"""Unit tests for the data profile of the analyst dashboard.

Tiny DataFrames where we know the answer, no real data needed.
"""

from pathlib import Path

import pandas as pd
import pytest

from src.data.cleaning import filter_ratings_by_threshold
from src.data.profiling import (
    activity_histogram,
    build_profile,
    filtered_view,
    genre_list,
    movie_ids_with_genres,
    profile_by_threshold,
    load_profile,
    load_profiling_settings,
    load_raw_ratings,
    movie_activity,
    movie_rating_counts,
    rating_value_counts,
    save_profile,
    sparsity_stats,
    threshold_grid,
    user_activity,
)


@pytest.fixture
def ratings() -> pd.DataFrame:
    """User 1 rates 3 movies, user 2 rates 2, user 3 rates 1.

    Movie 10: 3 ratings (5.0, 4.0, 4.0) -> mean 4.333
    Movie 20: 2 ratings (3.0, 5.0)      -> mean 4.0
    Movie 30: 1 rating  (4.0)
    """
    return pd.DataFrame(
        {
            "user_id": [1, 1, 1, 2, 2, 3],
            "movie_id": [10, 20, 30, 10, 20, 10],
            "rating": [5.0, 3.0, 4.0, 4.0, 5.0, 4.0],
        }
    ).astype({"user_id": "int32", "movie_id": "int32", "rating": "float32"})


@pytest.fixture
def movies() -> pd.DataFrame:
    """Catalogue with one movie (40) that nobody rated."""
    return pd.DataFrame(
        {
            "movie_id": [10, 20, 30, 40],
            "title": ["A (1995)", "B (1999)", "C (2001)", "D (2010)"],
            "genres": ["Comedy", "Drama|Romance", "Comedy|Drama", "Horror"],
        }
    )


def test_rating_value_counts_counts_each_value(ratings):
    out = rating_value_counts(movie_rating_counts(ratings))
    assert out["rating"].tolist() == [3.0, 4.0, 5.0]
    assert out["n_ratings"].tolist() == [1, 3, 2]
    assert out["n_ratings"].sum() == len(ratings)
    assert out["pct"].sum() == pytest.approx(100, abs=0.05)


def test_rating_value_counts_only_selected_movies(ratings):
    out = rating_value_counts(movie_rating_counts(ratings), movie_ids=[20])
    assert dict(zip(out["rating"], out["n_ratings"])) == {3.0: 1, 5.0: 1}


def test_user_activity(ratings):
    out = user_activity(ratings).set_index("user_id")["n_ratings"]
    assert out.to_dict() == {1: 3, 2: 2, 3: 1}


def test_movie_activity_mean_title_and_only_rated_movies(ratings, movies):
    out = movie_activity(movie_rating_counts(ratings), movies).set_index("movie_id")
    assert list(out.index) == [10, 20, 30]  # movie 40 has no ratings
    assert out.loc[10, "n_ratings"] == 3
    assert out.loc[10, "mean_rating"] == pytest.approx(13 / 3, abs=1e-3)
    assert out.loc[20, "genres"] == "Drama|Romance"


def test_sparsity_stats():
    # 2 users x 2 movies = 4 possible pairs, 3 observed -> 75% dense
    assert sparsity_stats(3, 2, 2) == {"density_pct": 75.0, "sparsity_pct": 25.0}
    empty = sparsity_stats(0, 0, 0)
    assert pd.isna(empty["density_pct"]) and pd.isna(empty["sparsity_pct"])


def test_threshold_grid_k1_is_the_data_before_the_threshold(ratings):
    grid = threshold_grid(ratings, [1, 2]).set_index("k")
    assert grid.loc[1, "n_ratings"] == 6
    assert grid.loc[1, "n_users"] == 3
    assert grid.loc[1, "n_movies"] == 3
    assert grid.loc[1, "pct_ratings_kept"] == 100.0
    # 6 ratings / (3 users x 3 movies)
    assert grid.loc[1, "density_pct"] == pytest.approx(66.6667, abs=1e-3)


def test_threshold_grid_matches_the_cleaning_pipeline(ratings):
    """The dashboard must show the same numbers as the clean data."""
    _, stats = filter_ratings_by_threshold(ratings, min_ratings=2)
    row = threshold_grid(ratings, [2]).iloc[0]
    assert row["n_ratings"] == stats["clean_ratings"]
    assert row["n_users"] == stats["clean_users"]
    assert row["n_movies"] == stats["clean_movies"]


def test_threshold_grid_never_grows_with_k(ratings):
    grid = threshold_grid(ratings, [1, 2, 3, 5])
    assert grid["n_ratings"].is_monotonic_decreasing


def test_activity_histogram_keeps_everybody_and_reaches_the_maximum():
    counts = pd.Series([1, 1, 2, 3, 10, 50, 1000])
    hist = activity_histogram(counts, n_bins=10)
    assert hist["n_entities"].sum() == len(counts)
    assert hist["bin_start"].is_monotonic_increasing
    assert hist["bin_start"].iloc[0] == 1  # starts at the smallest value
    assert hist["bin_end"].iloc[-1] > counts.max()


def test_activity_histogram_starts_at_the_minimum():
    """MovieLens users have at least 20 ratings: no empty bars for 1..19."""
    hist = activity_histogram(pd.Series([20, 25, 300]), n_bins=5)
    assert hist["bin_start"].iloc[0] == 20
    assert (hist["n_entities"] > 0).iloc[0]


def test_activity_histogram_empty():
    assert activity_histogram(pd.Series([], dtype="int64")).empty


def test_build_profile(ratings, movies):
    tables, summary = build_profile(ratings, movies, thresholds=[2], min_ratings=2)
    assert set(tables) == {
        "movie_rating_counts", "user_activity", "movie_activity", "movies", "threshold_grid", "quality"
    }
    assert summary["n_ratings"] == 6
    assert summary["quality_status"] == "PASSED"
    assert summary["n_movies_catalog"] == 4
    assert summary["thresholds"] == [1, 2]  # k=1 (before) is always included


def test_settings_from_params(tmp_path: Path):
    params = tmp_path / "params.yaml"
    params.write_text(
        "data:\n  min_ratings: 10\n  raw_dir: my/raw\n  profile_dir: my/profile\n"
        "  profile_thresholds: [5, 20]\n"
    )
    s = load_profiling_settings(params)
    assert s.raw_dir == Path("my/raw")
    assert s.profile_dir == Path("my/profile")
    assert s.thresholds == (1, 5, 10, 20)  # adds k=1 and the chosen k=10


def test_settings_defaults_when_params_missing(tmp_path: Path):
    s = load_profiling_settings(tmp_path / "missing.yaml")
    assert s.min_ratings == 10
    assert 1 in s.thresholds and 10 in s.thresholds


def test_missing_raw_data_stops_with_a_clear_message(tmp_path: Path):
    """No silent fallback to another dataset."""
    with pytest.raises(FileNotFoundError, match="dvc pull"):
        load_raw_ratings(tmp_path)


def test_load_raw_ratings_renames_and_uses_small_types(tmp_path: Path):
    (tmp_path / "ratings.csv").write_text("userId,movieId,rating,timestamp\n1,10,4.5,100\n")
    df = load_raw_ratings(tmp_path)
    assert list(df.columns) == ["user_id", "movie_id", "rating", "timestamp"]
    assert str(df["user_id"].dtype) == "Int32"
    assert str(df["rating"].dtype) == "Float32"


def test_load_raw_ratings_keeps_missing_values_instead_of_crashing(tmp_path: Path):
    """The quality panel must be able to show missing values."""
    (tmp_path / "ratings.csv").write_text("userId,movieId,rating,timestamp\n1,10,,100\n2,10,4.0,101\n")
    df = load_raw_ratings(tmp_path)
    assert df["rating"].isna().sum() == 1


def test_save_and_load_profile(ratings, movies, tmp_path: Path):
    pytest.importorskip("pyarrow")
    tables, summary = build_profile(ratings, movies, min_ratings=2)
    save_profile(tables, summary, tmp_path)
    loaded_tables, loaded_summary = load_profile(tmp_path)
    assert loaded_summary == summary
    pd.testing.assert_frame_equal(loaded_tables["user_activity"], tables["user_activity"])


def test_load_profile_without_profile_explains_how_to_create_it(tmp_path: Path):
    with pytest.raises(FileNotFoundError, match="python -m src.data.profiling"):
        load_profile(tmp_path)


def test_build_profile_reports_quality_problems(ratings, movies):
    """A rating outside 0.5-5.0 makes the profile FAILED, like the pipeline."""
    bad = ratings.copy()
    bad.loc[0, "rating"] = 9.0
    tables, summary = build_profile(bad, movies, min_ratings=2)
    assert summary["quality_status"] == "FAILED"
    assert summary["quality_blocking_problems"] == 1
    assert tables["quality"]["n_problems"].sum() == 1


def test_load_profile_made_before_a_new_table_asks_to_rebuild_it(tmp_path: Path):
    """A profile from an older version (e.g. without quality.parquet) gives a clear message."""
    (tmp_path / "summary.json").write_text("{}")
    with pytest.raises(FileNotFoundError, match="out of date"):
        load_profile(tmp_path)


# ---------------------------------------------------------------------------
# Filters by threshold k and genre
# ---------------------------------------------------------------------------
def test_profile_by_threshold_keeps_one_copy_per_k(ratings, movies):
    tables = profile_by_threshold(ratings, movies, [1, 2])
    assert sorted(tables["user_activity"]["k"].unique()) == [1, 2]
    assert list(tables["threshold_grid"]["k"]) == [1, 2]


def test_profile_by_threshold_matches_the_cleaning_pipeline(ratings, movies):
    """The data for k=2 is exactly what the cleaning filter keeps."""
    clean, _ = filter_ratings_by_threshold(ratings, min_ratings=2)
    tables = profile_by_threshold(ratings, movies, [2])
    users_k2 = tables["user_activity"].set_index("user_id")["n_ratings"].to_dict()
    assert users_k2 == clean.groupby("user_id").size().to_dict()
    assert tables["movie_rating_counts"]["n_ratings"].sum() == len(clean)


def test_genre_list_splits_the_pipes(movies):
    assert genre_list(movies) == ["Comedy", "Drama", "Horror", "Romance"]


def test_movie_ids_with_genres_any_of_the_chosen(movies):
    assert movie_ids_with_genres(movies, ["Drama"]) == {20, 30}       # "Drama|Romance", "Comedy|Drama"
    assert movie_ids_with_genres(movies, ["Romance", "Horror"]) == {20, 40}
    assert movie_ids_with_genres(movies, ["Western"]) == set()


def test_filtered_view_all_data(ratings, movies):
    tables, _ = build_profile(ratings, movies, thresholds=[2], min_ratings=2)
    view = filtered_view(tables, k=1)
    assert (view["n_ratings"], view["n_users"], view["n_movies"]) == (6, 3, 3)
    assert view["mean_rating"] == pytest.approx(25 / 6, abs=1e-3)
    assert "title" in view["movie_activity"].columns


def test_filtered_view_by_genre_filters_ratings_and_movies_but_not_users(ratings, movies):
    tables, _ = build_profile(ratings, movies, min_ratings=2)
    view = filtered_view(tables, k=1, genres=["Drama"])
    assert set(view["movie_activity"]["movie_id"]) == {20, 30}
    assert view["n_ratings"] == 3               # movie 20: 2 ratings, movie 30: 1 rating
    assert view["n_users"] is None              # no ratings per user and genre in the profile
    assert len(view["user_activity"]) == 3      # users stay for all genres


def test_filtered_view_changes_with_k(ratings, movies):
    tables, _ = build_profile(ratings, movies, thresholds=[1, 2], min_ratings=2)
    assert filtered_view(tables, k=2)["n_ratings"] < filtered_view(tables, k=1)["n_ratings"]


def test_filtered_view_unknown_k(ratings, movies):
    tables, _ = build_profile(ratings, movies, min_ratings=2)
    with pytest.raises(ValueError, match="not in the profile"):
        filtered_view(tables, k=7)
