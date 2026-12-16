"""US6.6 (#40): save, change, remove and read ratings and favourite genres for signed-in users."""
import pytest
from fastapi.testclient import TestClient

from api.auth import create_signed_token
from api.main import create_app
from api.profile_store import ProfileStore


@pytest.fixture
def store(tmp_path):
    return ProfileStore(tmp_path / "recsys.db")


@pytest.fixture
def user_headers(store):
    alice = store.create_user("alice", display_name="Alice")
    token = store.create_session(alice.id, create_signed_token(alice.id))
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def other_headers(store):
    bob = store.create_user("bob")
    token = store.create_session(bob.id, create_signed_token(bob.id))
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def client(service, store):
    with TestClient(create_app(service, web_dir=None, profile_store=store)) as test_client:
        yield test_client


# ------------------------------------------------------------------ guests (AC: asked to create an account)
@pytest.mark.parametrize(
    ("method", "path", "payload"),
    [
        ("GET", "/me", None),
        ("GET", "/me/ratings", None),
        ("PUT", "/me/ratings/1", {"rating": 4.5}),
        ("DELETE", "/me/ratings/1", None),
        ("PUT", "/me/genres", {"genres": ["Comedy"]}),
    ],
)
def test_guests_are_asked_to_create_an_account(client, method, path, payload):
    kwargs = {"json": payload} if payload is not None else {}
    res = client.request(method, path, **kwargs)
    assert res.status_code == 401
    assert "create an account" in res.json()["detail"].lower()


def test_invalid_bearer_token_is_rejected(client):
    res = client.get("/me", headers={"Authorization": "Bearer unknown-token"})
    assert res.status_code == 401
    assert "create an account" in res.json()["detail"].lower()


# ------------------------------------------------------------------ profile & ratings CRUD
def test_get_me_defaults_and_progress(client, user_headers, other_headers):
    alice_me = client.get("/me", headers=user_headers).json()
    assert alice_me == {
        "id": alice_me["id"],
        "username": "alice",
        "display_name": "Alice",
        "card_style": "walnut",
        "avatar": "clapperboard",
        "favourite_genres": [],
        "n_ratings": 0,
        "onboarding_target": 10,
        "member_no": alice_me["member_no"],
        "since": alice_me["since"],
    }
    assert len(alice_me["member_no"]) == 4 and len(alice_me["since"]) == 7

    bob_me = client.get("/me", headers=other_headers).json()
    assert bob_me["display_name"] == "bob"


def test_save_change_read_and_delete_rating(client, user_headers, other_headers):
    # Save
    res = client.put("/me/ratings/1", json={"rating": 4.0}, headers=user_headers)
    assert res.status_code == 200
    saved = res.json()
    assert saved["movie_id"] == 1
    assert saved["rating"] == 4.0
    assert saved["title"] == "Movie 1"
    assert isinstance(saved["genres"], list)

    # Replace existing rating (one per user and movie)
    res = client.put("/me/ratings/1", json={"rating": 5.0}, headers=user_headers)
    assert res.status_code == 200
    assert res.json()["rating"] == 5.0

    # Save a second movie
    client.put("/me/ratings/2", json={"rating": 2.5}, headers=user_headers)

    # Read ratings
    ratings_res = client.get("/me/ratings", headers=user_headers)
    assert ratings_res.status_code == 200
    by_movie = {r["movie_id"]: r for r in ratings_res.json()["ratings"]}
    assert set(by_movie) == {1, 2}
    assert by_movie[1]["rating"] == 5.0
    assert by_movie[2]["rating"] == 2.5

    # Profile n_ratings reflects unique rated movies
    assert client.get("/me", headers=user_headers).json()["n_ratings"] == 2

    # Another user's ratings are isolated
    assert client.get("/me/ratings", headers=other_headers).json()["ratings"] == []

    # Delete rating
    del_res = client.delete("/me/ratings/1", headers=user_headers)
    assert del_res.status_code == 204
    remaining = client.get("/me/ratings", headers=user_headers).json()["ratings"]
    assert [r["movie_id"] for r in remaining] == [2]
    assert client.get("/me", headers=user_headers).json()["n_ratings"] == 1


def test_rating_unknown_movie_returns_404(client, user_headers):
    res = client.put("/me/ratings/999999", json={"rating": 4.0}, headers=user_headers)
    assert res.status_code == 404


@pytest.mark.parametrize("valid_rating", [0.5, 1.0, 1.5, 3.0, 4.5, 5.0])
def test_valid_half_star_ratings_accepted(client, user_headers, valid_rating):
    res = client.put("/me/ratings/1", json={"rating": valid_rating}, headers=user_headers)
    assert res.status_code == 200
    assert res.json()["rating"] == valid_rating


@pytest.mark.parametrize("bad_rating", [0.0, -1.0, 0.25, 3.3, 5.5, 10.0])
def test_invalid_ratings_refused(client, user_headers, bad_rating):
    res = client.put("/me/ratings/1", json={"rating": bad_rating}, headers=user_headers)
    assert res.status_code == 422


# ------------------------------------------------------------------ favourite genres
def test_save_and_read_favourite_genres(client, user_headers):
    res = client.put(
        "/me/genres",
        json={"genres": ["comedy", "Drama", "COMEDY"]},
        headers=user_headers,
    )
    assert res.status_code == 200
    assert res.json() == {"favourite_genres": ["Comedy", "Drama"]}

    me = client.get("/me", headers=user_headers).json()
    assert me["favourite_genres"] == ["Comedy", "Drama"]


def test_unknown_favourite_genre_refused(client, user_headers):
    res = client.put(
        "/me/genres",
        json={"genres": ["Comedy", "NotAGenre"]},
        headers=user_headers,
    )
    assert res.status_code == 422


# ------------------------------------------------------------------ integration with POST /recommend
def test_saved_ratings_power_personal_recommendations(ease_service, store, user_headers):
    with TestClient(create_app(ease_service, web_dir=None, profile_store=store)) as test_client:
        test_client.put("/me/ratings/1", json={"rating": 5.0}, headers=user_headers)
        test_client.put("/me/ratings/2", json={"rating": 4.5}, headers=user_headers)

        rec = test_client.post("/recommend", json={"n": 5}, headers=user_headers).json()
        rec_ids = [m["movie_id"] for m in rec["recommendations"]]
        assert 1 not in rec_ids and 2 not in rec_ids
        assert {m["source"] for m in rec["recommendations"]} == {"personal"}


# ------------------------------------------------------------------ PUT /me/card (member card)
def test_put_me_card_changes_only_the_fields_sent(client, user_headers):
    res = client.put("/me/card", json={"card_style": "cherry"}, headers=user_headers)
    assert res.status_code == 200
    me = res.json()
    assert (me["display_name"], me["card_style"], me["avatar"]) == ("Alice", "cherry", "clapperboard")

    me = client.put("/me/card", json={"display_name": "Ali", "avatar": "owl"}, headers=user_headers).json()
    assert (me["display_name"], me["card_style"], me["avatar"], me["username"]) == ("Ali", "cherry", "owl", "alice")


def test_put_me_card_rejects_unknown_values_and_guests(client, user_headers):
    assert client.put("/me/card", json={"card_style": "midnight"}, headers=user_headers).status_code == 422
    assert client.put("/me/card", json={"avatar": "heart"}, headers=user_headers).status_code == 422
    assert client.put("/me/card", json={"display_name": "x" * 21}, headers=user_headers).status_code == 422
    assert client.put("/me/card", json={"avatar": "owl"}).status_code == 401
