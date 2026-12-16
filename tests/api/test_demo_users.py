"""US6.11 (#188): 3 MovieLens demo users, idempotent seed command, and /auth/demo endpoints."""
import pytest
from fastapi.testclient import TestClient

from api.auth import verify_signed_token
from api.main import create_app
from api.profile_store import ProfileStore
from api.seed import DEMO_USERS, main as seed_main, seed_demo_users


@pytest.fixture
def store(tmp_path):
    return ProfileStore(tmp_path / "demo.db")


@pytest.fixture
def client(service, store):
    with TestClient(create_app(service, web_dir=None, profile_store=store)) as test_client:
        yield test_client


def test_seed_demo_users_creates_three_passwordless_movielens_users(store):
    seeded = seed_demo_users(store)
    assert len(seeded) == 3

    expected_ids = {spec.demo_id: spec.movielens_user_id for spec in DEMO_USERS}
    assert {a.username: a.movielens_user_id for a in seeded} == expected_ids

    for spec, account in zip(DEMO_USERS, seeded, strict=True):
        found = store.get_user_by_username(spec.demo_id)
        assert found is not None
        _, password_hash = found
        assert password_hash == ""  # no password
        assert account.tagline == spec.tagline
        assert store.get_genres(account.id) == list(spec.favourite_genres)


def test_seed_demo_users_is_idempotent(store):
    first = seed_demo_users(store)
    second = seed_demo_users(store)

    assert first == second
    assert len(store.list_demo_users()) == 3
    for spec, account in zip(DEMO_USERS, second, strict=True):
        assert store.get_genres(account.id) == list(spec.favourite_genres)


def test_seed_cli_command_runs_idempotently(tmp_path):
    db_url = f"sqlite:///{(tmp_path / 'cli.db').as_posix()}"
    assert seed_main(["--database-url", db_url]) == 0
    assert seed_main(["--database-url", db_url]) == 0

    store = ProfileStore(db_url)
    try:
        assert [u.username for u in store.list_demo_users()] == [
            spec.demo_id for spec in DEMO_USERS
        ]
    finally:
        store.engine.dispose()


def test_get_demo_users_and_demo_login(client, store):
    seed_demo_users(store)

    list_res = client.get("/auth/demo-users")
    assert list_res.status_code == 200
    demos = list_res.json()["demo_users"]
    assert [d["demo_id"] for d in demos] == [spec.demo_id for spec in DEMO_USERS]
    assert all(d["name"] and d["tagline"] for d in demos)

    login_res = client.post("/auth/demo", json={"demo_id": "action-scifi"})
    assert login_res.status_code == 200
    body = login_res.json()
    assert body["user"]["username"] == "action-scifi"
    assert verify_signed_token(body["token"])

    # Password login is refused for demo users
    assert (
        client.post(
            "/auth/login", json={"username": "action-scifi", "password": ""}
        ).status_code
        == 401
    )


def test_demo_login_unknown_id_returns_404(client):
    res = client.post("/auth/demo", json={"demo_id": "does-not-exist"})
    assert res.status_code == 404


def test_demo_session_uses_linked_movielens_history_in_recommend(ease_service, store):
    demo = store.upsert_demo_user(
        "demo-ml-1",
        name="Demo 1",
        tagline="Linked to MovieLens user 1.",
        movielens_user_id=1,
    )
    with TestClient(create_app(ease_service, web_dir=None, profile_store=store)) as test_client:
        token = test_client.post("/auth/demo", json={"demo_id": demo.username}).json()["token"]
        rec = test_client.post(
            "/recommend",
            json={"n": 5},
            headers={"Authorization": f"Bearer {token}"},
        ).json()
        assert rec["user_id"] == 1
        assert {m["source"] for m in rec["recommendations"]} == {"personal"}
