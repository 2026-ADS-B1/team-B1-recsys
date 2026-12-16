"""US6.11 (#187): sign up, log in, log out, salted scrypt hashes, and signed session tokens."""
import pytest
from fastapi.testclient import TestClient

from api.auth import hash_password, verify_password, verify_signed_token
from api.main import create_app
from api.profile_store import ProfileStore


@pytest.fixture
def store(tmp_path):
    return ProfileStore(tmp_path / "auth.db")


@pytest.fixture
def client(service, store):
    with TestClient(create_app(service, web_dir=None, profile_store=store)) as test_client:
        yield test_client


# ------------------------------------------------------------------ scrypt & signed tokens
def test_scrypt_hash_uses_random_salt_and_verifies():
    h1 = hash_password("supersecret1")
    h2 = hash_password("supersecret1")

    assert h1 != h2  # distinct random salts
    assert h1.startswith("scrypt$")
    assert "supersecret1" not in h1
    assert verify_password("supersecret1", h1)
    assert not verify_password("wrongpassword", h1)
    assert not verify_password("supersecret1", "")


def test_signed_token_tampering_is_rejected(client):
    res = client.post(
        "/auth/signup",
        json={"username": "carla_1", "password": "password123"},
    )
    token = res.json()["token"]
    assert verify_signed_token(token)

    tampered = token[:-1] + ("0" if token[-1] != "0" else "1")
    assert not verify_signed_token(tampered)


# ------------------------------------------------------------------ POST /auth/signup
def test_signup_creates_user_with_salted_hash_and_signed_token(client, store):
    res = client.post(
        "/auth/signup",
        json={
            "username": "carla_99",
            "password": "password123",
            "display_name": "Carla López",
            "card_style": "coquette",
            "avatar": "popcorn",
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert body["user"]["username"] == "carla_99"
    assert body["user"]["display_name"] == "Carla López"
    assert body["user"]["card_style"] == "coquette"
    assert body["user"]["avatar"] == "popcorn"
    assert verify_signed_token(body["token"])

    # Only salted scrypt hash is stored in the database
    found = store.get_user_by_username("carla_99")
    assert found is not None
    _, stored_hash = found
    assert stored_hash.startswith("scrypt$")
    assert "password123" not in stored_hash
    assert verify_password("password123", stored_hash)


def test_signup_defaults_display_name_to_username(client):
    res = client.post(
        "/auth/signup",
        json={"username": "didac", "password": "password123"},
    )
    assert res.status_code == 201
    user = res.json()["user"]
    assert user["display_name"] == "didac"
    assert user["card_style"] == "walnut"
    assert user["avatar"] == "clapperboard"


def test_signup_duplicate_username_returns_409(client):
    client.post("/auth/signup", json={"username": "alice", "password": "password123"})
    res = client.post("/auth/signup", json={"username": "alice", "password": "otherpassword"})
    assert res.status_code == 409
    assert "taken" in res.json()["detail"].lower()


@pytest.mark.parametrize("bad_password", ["", "1234567", "short"])
def test_signup_short_password_returns_422(client, bad_password):
    res = client.post(
        "/auth/signup",
        json={"username": "alice", "password": bad_password},
    )
    assert res.status_code == 422


@pytest.mark.parametrize("bad_username", ["ab", "a" * 21, "bad name", "bad-name", "user!"])
def test_signup_invalid_username_returns_422(client, bad_username):
    res = client.post(
        "/auth/signup",
        json={"username": bad_username, "password": "password123"},
    )
    assert res.status_code == 422


def test_signup_long_display_name_returns_422(client):
    res = client.post(
        "/auth/signup",
        json={
            "username": "alice",
            "password": "password123",
            "display_name": "A" * 21,
        },
    )
    assert res.status_code == 422


# ------------------------------------------------------------------ POST /auth/login & /auth/logout
def test_login_and_logout_lifecycle(client, store):
    client.post(
        "/auth/signup",
        json={"username": "marc_1", "password": "mypassword1"},
    )

    login_res = client.post(
        "/auth/login",
        json={"username": "marc_1", "password": "mypassword1"},
    )
    assert login_res.status_code == 200
    token = login_res.json()["token"]
    assert verify_signed_token(token)
    assert store.account_for_token(token) is not None

    # Logout revokes the session token
    logout_res = client.post("/auth/logout", headers={"Authorization": f"Bearer {token}"})
    assert logout_res.status_code == 204
    assert store.account_for_token(token) is None

    # Calling logout again without a valid session is idempotent
    assert client.post("/auth/logout").status_code == 204


def test_login_wrong_credentials_returns_401(client, store):
    client.post("/auth/signup", json={"username": "marc_1", "password": "mypassword1"})
    # Demo/passwordless user cannot log in with a password
    store.create_user("demo_user")

    assert (
        client.post(
            "/auth/login",
            json={"username": "marc_1", "password": "wrongpassword"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/auth/login",
            json={"username": "nobody", "password": "mypassword1"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/auth/login",
            json={"username": "demo_user", "password": ""},
        ).status_code
        == 401
    )


def test_recommend_uses_signed_in_session_and_stops_after_logout(ease_service, store):
    with TestClient(create_app(ease_service, web_dir=None, profile_store=store)) as test_client:
        signup = test_client.post(
            "/auth/signup",
            json={"username": "elena", "password": "password123"},
        ).json()
        token = signup["token"]
        user_id = signup["user"]["id"]
        store.upsert_rating(user_id, 1, 5.0)
        store.upsert_rating(user_id, 2, 4.5)

        headers = {"Authorization": f"Bearer {token}"}
        rec = test_client.post("/recommend", json={"n": 5}, headers=headers).json()
        assert {m["source"] for m in rec["recommendations"]} == {"personal"}

        assert test_client.post("/auth/logout", headers=headers).status_code == 204
        guest_rec = test_client.post("/recommend", json={"n": 5}, headers=headers).json()
        assert {m["source"] for m in guest_rec["recommendations"]} == {"popular"}


def test_signup_rejects_an_unknown_room_or_avatar(client):
    for field, value in (("card_style", "velvet"), ("avatar", "rocket")):
        res = client.post(
            "/auth/signup",
            json={"username": "nora_1", "password": "password123", field: value},
        )
        assert res.status_code == 422


def test_new_members_get_the_next_member_number_and_the_month_they_joined(client):
    first = client.post("/auth/signup", json={"username": "first", "password": "password123"})
    second = client.post("/auth/signup", json={"username": "second", "password": "password123"})
    a, b = first.json()["user"], second.json()["user"]
    assert int(b["member_no"]) == int(a["member_no"]) + 1
    assert len(a["member_no"]) == 4
    assert len(a["since"]) == 7 and a["since"][4] == "-"
