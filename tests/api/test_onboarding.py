"""US6.12 (#191): onboarding popular movies by genre and rating progress."""
import pytest
from fastapi.testclient import TestClient

from api.auth import create_signed_token
from api.main import create_app
from api.profile_store import ProfileStore


@pytest.fixture
def store(tmp_path):
    return ProfileStore(tmp_path / "onboarding.db")


@pytest.fixture
def user_headers(store):
    alice = store.create_user("alice")
    token = store.create_session(alice.id, create_signed_token(alice.id))
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def client(service, store):
    with TestClient(create_app(service, web_dir=None, profile_store=store)) as test_client:
        yield test_client


def test_onboarding_movies_returns_popular_movies_of_favourite_genres(client, user_headers):
    client.put("/me/genres", json={"genres": ["Drama"]}, headers=user_headers)

    res = client.get("/onboarding/movies?n=5", headers=user_headers)
    assert res.status_code == 200
    movies = res.json()["movies"]
    assert 1 <= len(movies) <= 5
    assert all("Drama" in m["genres"] for m in movies)
    # Ordered most-rated first, same shape as GET /movies
    counts = [m["n_ratings"] for m in movies]
    assert counts == sorted(counts, reverse=True)
    assert {"movie_id", "title", "year", "genres", "n_ratings", "mean_rating"} <= set(movies[0])


def test_onboarding_movies_excludes_rated_and_skipped_movies(client, user_headers):
    client.put("/me/genres", json={"genres": ["Comedy"]}, headers=user_headers)
    all_comedy = client.get("/onboarding/movies?n=20", headers=user_headers).json()["movies"]
    assert len(all_comedy) >= 3
    first_id = all_comedy[0]["movie_id"]
    second_id = all_comedy[1]["movie_id"]
    third_id = all_comedy[2]["movie_id"]

    # User already rated first_id, and skipped second_id & third_id ("I haven't seen it")
    client.put(f"/me/ratings/{first_id}", json={"rating": 4.5}, headers=user_headers)

    res = client.get(
        f"/onboarding/movies?n=20&exclude={second_id},{third_id}",
        headers=user_headers,
    )
    assert res.status_code == 200
    returned_ids = [m["movie_id"] for m in res.json()["movies"]]
    assert first_id not in returned_ids
    assert second_id not in returned_ids
    assert third_id not in returned_ids


def test_onboarding_movies_invalid_exclude_or_genre_returns_422(client, user_headers):
    assert client.get("/onboarding/movies?exclude=abc", headers=user_headers).status_code == 422
    assert client.get("/onboarding/movies?exclude=0", headers=user_headers).status_code == 422
    assert client.get("/onboarding/movies?genre=NotAGenre").status_code == 422


def test_onboarding_movies_supports_genre_query_param(client):
    res = client.get("/onboarding/movies?genre=Romance&n=5")
    assert res.status_code == 200
    movies = res.json()["movies"]
    assert len(movies) >= 1
    assert all("Romance" in m["genres"] for m in movies)


def test_me_progress_reads_onboarding_target_from_params(client, user_headers, tmp_path, monkeypatch):
    # Default from params.yaml
    me = client.get("/me", headers=user_headers).json()
    assert me["n_ratings"] == 0
    assert me["onboarding_target"] == 10

    # Custom params.yaml overrides onboarding_target without code changes
    custom_params = tmp_path / "params.yaml"
    custom_params.write_text("serving:\n  min_ratings: 3\n  onboarding_target: 7\n", encoding="utf-8")
    monkeypatch.setenv("PARAMS_PATH", str(custom_params))
    monkeypatch.delenv("ONBOARDING_TARGET", raising=False)

    client.put("/me/ratings/1", json={"rating": 5.0}, headers=user_headers)
    client.put("/me/ratings/2", json={"rating": 4.0}, headers=user_headers)
    updated = client.get("/me", headers=user_headers).json()
    assert updated["n_ratings"] == 2
    assert updated["onboarding_target"] == 7
