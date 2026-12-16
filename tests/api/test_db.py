"""US6.11 (#186): SQLAlchemy tables for users, ratings and favourite genres."""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import inspect
from sqlalchemy.exc import IntegrityError

from api.db import User, UserRating, resolve_database_url
from api.main import create_app
from api.profile_store import ProfileStore


def test_default_sqlite_file_created_in_data_at_startup(service, tmp_path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.chdir(tmp_path)

    assert resolve_database_url() == "sqlite:///data/recsys.db"

    with TestClient(create_app(service, web_dir=None)):
        db_file = tmp_path / "data" / "recsys.db"
        assert db_file.is_file()

    store = ProfileStore()
    tables = set(inspect(store.engine).get_table_names())
    assert {"users", "sessions", "user_ratings", "user_favourite_genres"} <= tables


def test_database_url_env_switches_database_without_code_change(service, tmp_path, monkeypatch):
    custom_db = tmp_path / "custom" / "app.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{custom_db.as_posix()}")
    monkeypatch.chdir(tmp_path)

    with TestClient(create_app(service, web_dir=None)):
        assert custom_db.is_file()
        assert not (tmp_path / "data" / "recsys.db").exists()

    store = ProfileStore()
    tables = set(inspect(store.engine).get_table_names())
    assert {"users", "sessions", "user_ratings", "user_favourite_genres"} <= tables


def test_postgres_url_scheme_is_normalized():
    url = resolve_database_url("postgres://user:pass@host:5432/recsys")
    assert url == "postgresql://user:pass@host:5432/recsys"


def test_user_and_rating_table_constraints(tmp_path):
    store = ProfileStore(f"sqlite:///{(tmp_path / 'constraints.db').as_posix()}")
    alice = store.create_user("alice")

    # Duplicate username is rejected
    with pytest.raises(IntegrityError):
        store.create_user("alice")

    # Out-of-range rating is rejected by CHECK constraint
    with store.session_factory() as db:
        db.add(UserRating(user_id=alice.id, movie_id=1, rating=6.0))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

    # Deleting a user cascades to ratings and favourite genres
    store.upsert_rating(alice.id, 1, 4.5)
    store.set_genres(alice.id, ["Comedy", "Drama"])
    with store.session_factory() as db:
        user = db.get(User, alice.id)
        db.delete(user)
        db.commit()

    assert store.get_ratings(alice.id) == []
    assert store.get_genres(alice.id) == []
