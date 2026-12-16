"""US6.11 (#188): the demo members of the counter are the 6 team members of web/demo/team_seed.json.

They are passwordless, seeded at startup and by `python -m api.seed`, and go back to the
seed when they log out.
"""
import json

import pytest
from fastapi.testclient import TestClient

from api.auth import verify_signed_token
from api.main import create_app
from api.profile_store import ProfileStore
from api.seed import load_demo_members, main as seed_main, seed_demo_users


@pytest.fixture
def team_seed(tmp_path, movies):
    """A small seed in the same format as web/demo/team_seed.json, with movies of the test data."""
    data = {
        "members": [
            {"id": "carla", "display_name": "Carla", "card_style": "coquette", "avatar": "tulip",
             "member_no": "0002", "since": "2026-12",
             "ratings": [{"movie_id": 1, "rating": 4.5, "title": "Movie 1"},
                         {"movie_id": 2, "rating": 4.5, "title": "Movie 2"}]},
            {"id": "rebeca", "display_name": "Rebeca", "card_style": "walnut", "avatar": "fox",
             "member_no": "0001", "since": "2026-12",
             "ratings": [{"movie_id": 3, "rating": 4.5, "title": "Movie 3"}]},
        ]
    }
    path = tmp_path / "team_seed.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


@pytest.fixture
def store(tmp_path):
    return ProfileStore(tmp_path / "demo.db")


@pytest.fixture
def client(service, store, team_seed, monkeypatch):
    monkeypatch.setenv("DEMO_SEED_PATH", str(team_seed))
    with TestClient(create_app(service, web_dir=None, profile_store=store, seed_demo=True)) as c:
        yield c


def test_the_real_seed_file_has_the_six_team_members_with_valid_cards():
    from api.schemas import AVATARS, CARD_STYLES

    members = load_demo_members()
    assert [m.demo_id for m in members] == ["rebeca", "carla", "didac", "kairi", "tiziano", "jose"]
    for m in members:
        assert m.card_style in CARD_STYLES
        assert m.avatar in AVATARS
        assert len(m.ratings) >= 10


def test_seed_creates_passwordless_demo_members_with_cards_and_ratings(store, team_seed):
    seeded = seed_demo_users(store, team_seed)
    assert [a.username for a in seeded] == ["carla", "rebeca"]
    carla = store.get_demo_user("carla")
    assert carla.is_demo and carla.card_style == "coquette" and carla.avatar == "tulip"
    assert carla.member_no == "0002" and carla.since == "2026-12"
    _, password_hash = store.get_user_by_username("carla")
    assert password_hash == ""
    assert sorted(store.get_ratings(carla.id)) == [(1, 4.5), (2, 4.5)]


def test_seed_is_idempotent_and_removes_old_demo_members(store, team_seed):
    store.upsert_demo_user("action-scifi", name="Alex", movielens_user_id=1)
    seed_demo_users(store, team_seed)
    seed_demo_users(store, team_seed)
    assert [a.username for a in store.list_demo_users()] == ["rebeca", "carla"]  # by member number


def test_seed_cli_command_runs_idempotently(tmp_path, team_seed):
    db_url = f"sqlite:///{(tmp_path / 'cli.db').as_posix()}"
    assert seed_main(["--database-url", db_url, "--seed", str(team_seed)]) == 0
    assert seed_main(["--database-url", db_url, "--seed", str(team_seed)]) == 0
    store = ProfileStore(db_url)
    try:
        assert [u.username for u in store.list_demo_users()] == ["rebeca", "carla"]
    finally:
        store.engine.dispose()


def test_demo_members_are_seeded_at_startup_and_listed_with_their_cards(client):
    demos = client.get("/auth/demo-users").json()["demo_users"]
    assert [d["demo_id"] for d in demos] == ["rebeca", "carla"]
    carla = demos[1]
    assert carla["name"] == "Carla"
    assert (carla["card_style"], carla["avatar"], carla["member_no"], carla["since"]) == (
        "coquette", "tulip", "0002", "2026-12")


def test_demo_login_and_password_login_refused(client):
    res = client.post("/auth/demo", json={"demo_id": "carla"})
    assert res.status_code == 200
    body = res.json()
    assert body["user"]["username"] == "carla"
    assert body["user"]["member_no"] == "0002"
    assert verify_signed_token(body["token"])
    assert client.post("/auth/login", json={"username": "carla", "password": ""}).status_code == 401


def test_demo_login_unknown_id_returns_404(client):
    assert client.post("/auth/demo", json={"demo_id": "does-not-exist"}).status_code == 404


def test_a_demo_member_goes_back_to_the_seed_when_they_log_out(client):
    token = client.post("/auth/demo", json={"demo_id": "carla"}).json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    assert client.put("/me/ratings/5", json={"rating": 2.0}, headers=headers).status_code == 200
    assert client.put("/me/ratings/1", json={"rating": 1.0}, headers=headers).status_code == 200
    assert client.put("/me/genres", json={"genres": ["Drama"]}, headers=headers).status_code == 200
    assert client.put("/me/card", json={"card_style": "noir", "avatar": "owl"}, headers=headers).status_code == 200
    me = client.get("/me", headers=headers).json()
    assert me["n_ratings"] == 3 and me["card_style"] == "noir"

    assert client.post("/auth/logout", headers=headers).status_code == 204

    token2 = client.post("/auth/demo", json={"demo_id": "carla"}).json()["token"]
    headers2 = {"Authorization": f"Bearer {token2}"}
    me2 = client.get("/me", headers=headers2).json()
    assert (me2["n_ratings"], me2["card_style"], me2["avatar"], me2["favourite_genres"]) == (
        2, "coquette", "tulip", [])
    ratings = {r["movie_id"]: r["rating"] for r in client.get("/me/ratings", headers=headers2).json()["ratings"]}
    assert ratings == {1: 4.5, 2: 4.5}


def test_demo_session_uses_saved_ratings_in_recommend(ease_service, store, team_seed, monkeypatch):
    monkeypatch.setenv("DEMO_SEED_PATH", str(team_seed))
    with TestClient(create_app(ease_service, web_dir=None, profile_store=store, seed_demo=True)) as c:
        token = c.post("/auth/demo", json={"demo_id": "carla"}).json()["token"]
        rec = c.post("/recommend", json={"n": 5}, headers={"Authorization": f"Bearer {token}"}).json()
        recommended = {m["movie_id"] for m in rec["recommendations"]}
        assert not recommended & {1, 2}  # rated movies are never recommended
