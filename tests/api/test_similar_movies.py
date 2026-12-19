"""US2.3 Task4 (#185): GET /movies/{movie_id}/similar, the movies closest in the model."""
import pytest
from fastapi.testclient import TestClient

from api.main import create_app


@pytest.fixture
def client(ease_service):
    with TestClient(create_app(ease_service, web_dir=None)) as test_client:
        yield test_client


@pytest.fixture
def baseline_client(service):
    with TestClient(create_app(service, web_dir=None)) as test_client:
        yield test_client


def test_similar_movies_come_from_the_model_best_first(client, matrix):
    answer = client.get("/movies/1/similar", params={"n": 5}).json()
    assert answer["movie_id"] == 1 and answer["title"] == "Movie 1"
    assert answer["source"] == "model" and answer["model_name"] == "recommender" and answer["model_version"] == "2"
    expected = matrix.similar_movies(1, n=5)
    assert [m["movie_id"] for m in answer["similar"]] == [m for m, _ in expected]
    scores = [m["score"] for m in answer["similar"]]
    assert scores == pytest.approx([s for _, s in expected]) and scores == sorted(scores, reverse=True)
    assert [m["rank"] for m in answer["similar"]] == list(range(1, len(scores) + 1))
    assert 1 not in [m["movie_id"] for m in answer["similar"]]


def test_each_similar_movie_has_the_details_for_the_movie_page(client):
    movie = client.get("/movies/2/similar").json()["similar"][0]
    assert set(movie) == {"rank", "movie_id", "title", "year", "genres", "poster_url", "mean_rating", "score"}
    assert movie["title"].startswith("Movie ") and isinstance(movie["genres"], list)


def test_default_is_ten_and_n_is_checked(client):
    assert len(client.get("/movies/1/similar").json()["similar"]) <= 10
    assert len(client.get("/movies/1/similar", params={"n": 3}).json()["similar"]) <= 3
    assert client.get("/movies/1/similar", params={"n": 0}).status_code == 422
    assert client.get("/movies/1/similar", params={"n": 51}).status_code == 422


def test_same_movie_same_answer(client):
    assert client.get("/movies/5/similar").json() == client.get("/movies/5/similar").json()


def test_unknown_movie_is_404(client):
    response = client.get("/movies/99999/similar")
    assert response.status_code == 404 and "99999" in response.json()["detail"]


def test_baseline_model_falls_back_to_popular_movies_of_the_same_genres(baseline_client, movies, service):
    answer = baseline_client.get("/movies/1/similar", params={"n": 4}).json()
    assert answer["source"] == "popular" and len(answer["similar"]) == 4
    genres_of_1 = set(movies.loc[movies.movie_id == 1, "genres"].iloc[0].split("|"))
    assert all(genres_of_1 & set(m["genres"]) for m in answer["similar"])
    assert 1 not in [m["movie_id"] for m in answer["similar"]]
    same_genre = [m["movie_id"] for m in service.recommend(genre="Comedy", n=20) if m["movie_id"] != 1]
    assert [m["movie_id"] for m in answer["similar"]] == same_genre[:4]


def test_movie_the_model_does_not_know_falls_back_to_popular(ease_service):
    del ease_service._item_matrix.movie_to_idx[3]      # as if movie 3 had too few ratings
    answer = ease_service.similar_movies(3, n=3)
    assert answer["source"] == "popular" and len(answer["similar"]) == 3


def test_catalogue_route_still_works(client):
    assert client.get("/movies", params={"page_size": 2}).json()["total"] == 20
