"""US2.3 Task2 (#183): personal recommendations in POST /recommend from rated movies.

Signed-in users: ratings saved in the app. Demo users: MovieLens history plus saved
ratings. Guests: popular list by genre or mood. No torch or mlflow needed.
"""
import numpy as np
import pytest
import scipy.sparse as sp
from fastapi.testclient import TestClient

from api.main import create_app
from api.model_loader import LoadedModel
from api.saved_ratings import SavedProfile
from api.service import RecommenderService
from src.models.baseline import compute_movie_stats
from src.models.item_scoring import ItemMatrix
from src.serving.build_artifacts import build_serving_artifacts


def ease_matrix(ratings, liked_threshold=4.0, l2_reg=1.0) -> ItemMatrix:
    """The EASE closed form with NumPy, on the small test data."""
    movie_ids = np.sort(ratings["movie_id"].unique())
    users = np.sort(ratings["user_id"].unique())
    liked = ratings[ratings["rating"] >= liked_threshold]
    X = np.zeros((len(users), len(movie_ids)))
    X[np.searchsorted(users, liked["user_id"]), np.searchsorted(movie_ids, liked["movie_id"])] = 1.0
    P = np.linalg.inv(X.T @ X + l2_reg * np.eye(len(movie_ids)))
    B = -P / np.diag(P)
    np.fill_diagonal(B, 0.0)
    return ItemMatrix(B=sp.csr_matrix(B.astype(np.float32)), idx_to_movie=movie_ids)


@pytest.fixture
def matrix(ratings):
    return ease_matrix(ratings)


@pytest.fixture
def ease_service(ratings, movies, matrix):
    model = LoadedModel(
        ranked_movies=compute_movie_stats(ratings, min_ratings=3, movies_df=movies),
        predict=None,
        info={"source": "mlflow", "name": "recommender", "alias": "champion", "version": "2"},
        item_matrix=matrix,
    )
    return RecommenderService(ratings, movies, min_ratings=3, model=model)


@pytest.fixture
def client(ease_service):
    with TestClient(create_app(ease_service, web_dir=None)) as test_client:
        yield test_client


def ids(answer):
    return [m["movie_id"] for m in answer["recommendations"]]


def sources(answer):
    return {m["source"] for m in answer["recommendations"]}


# ------------------------------------------------------------------- guests (AC: as before)
def test_guest_keeps_the_popular_list(client, service):
    answer = client.post("/recommend", json={"n": 5}).json()
    assert sources(answer) == {"popular"}
    assert ids(answer) == [m["movie_id"] for m in service.recommend(n=5)]


def test_guest_keeps_the_popular_list_by_genre_and_mood(client, service):
    by_genre = client.post("/recommend", json={"genre": "Drama", "n": 4}).json()
    assert ids(by_genre) == [m["movie_id"] for m in service.recommend(genre="Drama", n=4)]
    assert sources(by_genre) == {"popular"}


# ------------------------------------------------- new / signed-in user: list of ratings
def test_ratings_in_the_request_give_personal_recommendations(client, matrix, ease_service):
    rated = [{"movie_id": 1, "rating": 5}, {"movie_id": 2, "rating": 4.5}, {"movie_id": 20, "rating": 1}]
    answer = client.post("/recommend", json={"ratings": rated, "n": 5}).json()
    assert answer["user_id"] is None and sources(answer) == {"personal"}
    assert not {1, 2, 20} & set(ids(answer))  # rated movies are never recommended
    candidates = [m["movie_id"] for m in ease_service.recommend(n=50) if m["movie_id"] not in (1, 2, 20)]
    expected = matrix.recommend_from_ratings([(1, 5), (2, 4.5), (20, 1)], n=5, allowed_movie_ids=candidates)
    assert ids(answer) == [m for m, _ in expected]
    assert [m["score"] for m in answer["recommendations"]] == pytest.approx([s for _, s in expected])
    assert [m["rank"] for m in answer["recommendations"]] == [1, 2, 3, 4, 5]


def test_same_ratings_same_answer(client):
    body = {"ratings": [{"movie_id": 3, "rating": 4}, {"movie_id": 7, "rating": 5}], "n": 8}
    first = client.post("/recommend", json=body).json()
    again = client.post("/recommend", json={**body, "ratings": list(reversed(body["ratings"]))}).json()
    assert first["recommendations"] == again["recommendations"]


def test_only_low_ratings_fall_back_to_popular_without_the_rated_movies(client, service):
    answer = client.post("/recommend", json={"ratings": [{"movie_id": 1, "rating": 2}], "n": 5}).json()
    assert sources(answer) == {"popular"}
    assert ids(answer) == [m["movie_id"] for m in service.recommend(n=6) if m["movie_id"] != 1][:5]


def test_personal_recommendations_respect_the_genre(client):
    body = {"ratings": [{"movie_id": 1, "rating": 5}, {"movie_id": 4, "rating": 5}], "genre": "drama", "n": 5}
    answer = client.post("/recommend", json=body).json()
    assert answer["genre"] == "Drama" and sources(answer) == {"personal"}
    assert all("Drama" in m["genres"] for m in answer["recommendations"])


def test_rating_out_of_range_is_refused(client):
    for bad in (0, 5.5, -1):
        response = client.post("/recommend", json={"ratings": [{"movie_id": 1, "rating": bad}]})
        assert response.status_code == 422


# ---------------------------------------------------- demo users: history + saved (AC3)
def test_demo_user_gets_recommendations_from_the_movielens_history(client, matrix, ratings, ease_service):
    answer = client.post("/recommend", json={"user_id": 1, "n": 5}).json()
    assert answer["user_id"] == 1 and sources(answer) == {"personal"}
    own = ratings[ratings.user_id == 1]
    assert not set(own.movie_id) & set(ids(answer))
    candidates = [m["movie_id"] for m in ease_service.recommend(n=50)]
    expected = matrix.recommend_from_ratings(
        zip(own.movie_id, own.rating), n=5,
        allowed_movie_ids=[m for m in candidates if m not in set(own.movie_id)])
    assert ids(answer) == [m for m, _ in expected]


def test_demo_user_history_plus_saved_ratings(ease_service, ratings):
    """New ratings are added to the history; a saved rating replaces the MovieLens one."""
    own = dict(zip(ratings[ratings.user_id == 1].movie_id, ratings[ratings.user_id == 1].rating))
    unrated = next(m for m in range(1, 21) if m not in own)
    liked_before = next(m for m, r in own.items() if r >= 4)

    base = ease_service.recommend(user_id=1, n=20)
    plus = ease_service.recommend(user_id=1, n=20, ratings=[(unrated, 5.0)])
    assert unrated in [m["movie_id"] for m in base]          # it could be recommended...
    assert unrated not in [m["movie_id"] for m in plus]      # ...until it is rated
    assert ease_service.profile_ratings(1, [(unrated, 5.0)]) == {**own, unrated: 5.0}

    changed = ease_service.profile_ratings(1, [(liked_before, 1.0)])
    assert changed[liked_before] == 1.0                       # saved rating wins
    without = ease_service.recommend(user_id=1, n=20, ratings=[(liked_before, 1.0)])
    assert [m["score"] for m in without] != [m["score"] for m in base]
    assert liked_before not in [m["movie_id"] for m in without]


def test_unknown_user_is_still_404(client):
    assert client.post("/recommend", json={"user_id": 99999}).status_code == 404


# ----------------------------------------- signed-in users: ratings saved in the database
def saved_profile(request):
    """Stand-in for the database of US6.11: the session token says who is asking."""
    token = request.headers.get("Authorization", "").removeprefix("Bearer ")
    return {
        "ana": SavedProfile(ratings=[(1, 5.0), (2, 4.0), (19, 1.5)]),
        "demo": SavedProfile(ratings=[(3, 5.0)], movielens_user_id=1),
        "new": SavedProfile(ratings=[]),
    }.get(token)


@pytest.fixture
def app_client(ease_service):
    app = create_app(ease_service, web_dir=None, saved_profile=saved_profile)
    with TestClient(app) as test_client:
        yield test_client


def test_signed_in_user_gets_recommendations_from_saved_ratings(app_client, client):
    signed_in = app_client.post("/recommend", json={"n": 5}, headers={"Authorization": "Bearer ana"}).json()
    same_ratings = client.post("/recommend", json={"n": 5, "ratings": [
        {"movie_id": 1, "rating": 5}, {"movie_id": 2, "rating": 4}, {"movie_id": 19, "rating": 1.5}]}).json()
    assert sources(signed_in) == {"personal"}
    assert signed_in["recommendations"] == same_ratings["recommendations"]
    assert not {1, 2, 19} & set(ids(signed_in))


def test_not_signed_in_is_a_guest(app_client, client):
    guest = app_client.post("/recommend", json={"n": 5}).json()
    assert sources(guest) == {"popular"}
    assert ids(guest) == ids(client.post("/recommend", json={"n": 5}).json())


def test_signed_in_user_without_ratings_gets_the_popular_list(app_client):
    answer = app_client.post("/recommend", json={"n": 5}, headers={"Authorization": "Bearer new"}).json()
    assert sources(answer) == {"popular"}


def test_demo_user_from_the_session_uses_history_and_saved_ratings(app_client, ease_service):
    answer = app_client.post("/recommend", json={"n": 5}, headers={"Authorization": "Bearer demo"}).json()
    assert answer["user_id"] == 1 and sources(answer) == {"personal"}
    expected = ease_service.recommend(user_id=1, n=5, ratings=[(3, 5.0)])
    assert ids(answer) == [m["movie_id"] for m in expected]


def test_ratings_of_the_request_are_added_to_the_saved_ones(app_client, ease_service):
    body = {"n": 5, "ratings": [{"movie_id": 5, "rating": 5}]}
    answer = app_client.post("/recommend", json=body, headers={"Authorization": "Bearer ana"}).json()
    expected = ease_service.recommend(n=5, ratings=[(1, 5.0), (2, 4.0), (19, 1.5), (5, 5.0)])
    assert ids(answer) == [m["movie_id"] for m in expected]
    assert 5 not in ids(answer)


# ------------------------------------------------------- models without a matrix
def test_baseline_with_ratings_shows_popular_movies_not_yet_rated(service):
    recs = service.recommend(n=5, ratings=[(1, 5.0), (2, 5.0)])
    assert {m["source"] for m in recs} == {"popular"}
    assert not {1, 2} & {m["movie_id"] for m in recs}


# --------------------------------------------- precomputed files (the online service)
class StoredEase:
    """What build_artifacts reads from the champion: the matrix and its movies."""

    name = "ease"
    implicit_min_rating = 4.0

    def __init__(self, matrix):
        self._B, self.idx_to_movie = matrix.B, matrix.idx_to_movie


def test_online_service_gives_the_same_personal_recommendations(tmp_path, ratings, movies, matrix, ease_service):
    params = tmp_path / "params.yaml"
    params.write_text(
        "serving:\n  min_ratings: 3\n  demo_user_ids: [1, 2]\n"
        f'  movie_details_path: "{(tmp_path / "none.parquet").as_posix()}"\n'
        "models:\n  ease:\n    implicit_min_rating: 4.0\n"
    )
    build_serving_artifacts(
        tmp_path / "serving", config_path=params, movies_df=movies, ratings_df=ratings,
        model=StoredEase(matrix), min_ratings=3, liked_threshold=4.0,
        model_meta={"model_name": "recommender", "model_version": "2", "alias": "champion", "run_id": "r"},
    )
    online = RecommenderService.from_artifacts(tmp_path / "serving")
    rated = [(1, 5.0), (2, 4.5), (20, 1.0)]

    def movie_ids(svc, **kwargs):
        return [m["movie_id"] for m in svc.recommend(n=6, **kwargs)]

    # a new user with a list of ratings: same answer online and with the full data
    assert movie_ids(online, ratings=rated) == movie_ids(ease_service, ratings=rated)
    assert {m["source"] for m in online.recommend(n=6, ratings=rated)} == {"personal"}
    # a demo user: MovieLens history (liked movies kept in the files) plus a saved rating
    with_saved = online.recommend(user_id=1, n=6, ratings=[(3, 5.0)])
    assert {m["source"] for m in with_saved} == {"personal"}
    assert 3 not in [m["movie_id"] for m in with_saved]
    assert movie_ids(online, user_id=1) != [] and movie_ids(online, user_id=1) != movie_ids(online, user_id=2)
