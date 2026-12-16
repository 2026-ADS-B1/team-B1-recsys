"""GET /movies/{movie_id} gives how many ratings of each value a movie got (US6.15 #199)."""

import pandas as pd
from fastapi.testclient import TestClient

from api.main import create_app
from api.service import RecommenderService
from src.serving.build_artifacts import build_serving_artifacts
from tests.api.test_precomputed import FakeEASEModel, _sample_movies_and_ratings, _write_minimal_params

VALUES = ["0.5", "1.0", "1.5", "2.0", "2.5", "3.0", "3.5", "4.0", "4.5", "5.0"]


def get_movie(service, movie_id):
    with TestClient(create_app(service, web_dir=None)) as client:
        return client.get(f"/movies/{movie_id}")


def test_movie_details_count_the_ratings_of_each_value(service, ratings):
    answer = get_movie(service, 1).json()
    histogram = answer["rating_histogram"]

    assert list(histogram) == VALUES
    expected = ratings[ratings.movie_id == 1]["rating"].value_counts()
    assert histogram["5.0"] == int(expected[5])
    assert sum(histogram.values()) == answer["n_ratings"]


def test_half_stars_go_to_their_own_value_and_off_grid_values_are_left_out(movies):
    ratings = pd.DataFrame(
        {
            "user_id": [1, 2, 3, 4, 5],
            "movie_id": [1, 1, 1, 1, 2],
            "rating": [0.5, 3.5, 3.5, 7.0, 4.0],
            "timestamp": [1, 2, 3, 4, 5],
        }
    )
    service = RecommenderService(ratings, movies, min_ratings=1)
    histogram = get_movie(service, 1).json()["rating_histogram"]

    assert histogram["0.5"] == 1
    assert histogram["3.5"] == 2
    assert sum(histogram.values()) == 3


def test_a_movie_without_ratings_has_every_value_at_zero(service):
    # An id no rating mentions
    histogram = service.rating_histogram(12345)
    assert histogram == {value: 0 for value in VALUES}


def test_the_histogram_is_null_when_the_service_runs_from_precomputed_files(tmp_path):
    movies, ratings = _sample_movies_and_ratings()
    out_dir = tmp_path / "serving"
    params = _write_minimal_params(tmp_path, out_dir)
    build_serving_artifacts(
        out_dir,
        config_path=params,
        movies_df=movies,
        ratings_df=ratings,
        model=FakeEASEModel(ratings),
        model_meta={"model_name": "recommender", "model_version": "5", "alias": "champion"},
        min_ratings=2,
    )
    service = RecommenderService.from_artifacts(out_dir)
    movie_id = int(movies.movie_id.iloc[0])

    answer = get_movie(service, movie_id).json()

    assert answer["rating_histogram"] is None
    assert "mean_rating" in answer and "n_ratings" in answer
