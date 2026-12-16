"""SQLite-backed store and auth helper for user profiles, ratings, and favourite genres (US6.6 / #40).

Uses Python's built-in sqlite3 so it runs with zero extra dependencies locally and in Docker.
US6.11 (#186, #187, #188) can share these tables or plug in its own `AccountProvider` / store.
"""
from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterator, Optional

from starlette.requests import Request

DEFAULT_DB_PATH = "var/recsys.db"
ONBOARDING_TARGET = 10


@dataclass(frozen=True)
class Account:
    """Signed-in user resolved from an Authorization Bearer token."""

    id: int
    username: str
    display_name: Optional[str] = None
    card_style: str = "walnut"
    avatar: str = "clapperboard"
    movielens_user_id: Optional[int] = None


AccountProvider = Callable[[Request], Optional[Account]]


def resolve_sqlite_path(database_url: Optional[str] = None) -> str:
    """Resolve DATABASE_URL (or default) to a sqlite3 file path or ':memory:'."""
    raw = (
        database_url
        if database_url is not None
        else os.getenv("DATABASE_URL", "").strip()
    )
    if not raw:
        return DEFAULT_DB_PATH
    if raw == "sqlite:///:memory:":
        return ":memory:"
    if raw.startswith("sqlite:////"):
        return "/" + raw[len("sqlite:////") :]
    if raw.startswith("sqlite:///"):
        return raw[len("sqlite:///") :]
    raise ValueError(
        f"Unsupported DATABASE_URL '{raw}'. Only sqlite:/// URLs are supported here."
    )


class ProfileStore:
    """Persistence for user ratings and favourite genres (one rating per user and movie)."""

    def __init__(self, db_path: str | Path | None = None) -> None:
        self._db_path = (
            str(db_path) if db_path is not None else resolve_sqlite_path()
        )
        self._memory_conn: sqlite3.Connection | None = None
        if self._db_path == ":memory:":
            self._memory_conn = sqlite3.connect(
                ":memory:", check_same_thread=False
            )
            self._memory_conn.row_factory = sqlite3.Row
        else:
            Path(self._db_path).parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        if self._memory_conn is not None:
            conn = self._memory_conn
            conn.execute("PRAGMA foreign_keys = ON")
            yield conn
            conn.commit()
            return
        conn = sqlite3.connect(self._db_path, timeout=10.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA foreign_keys = ON")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    username TEXT UNIQUE NOT NULL,
                    password_hash TEXT NOT NULL DEFAULT '',
                    display_name TEXT,
                    card_style TEXT NOT NULL DEFAULT 'walnut',
                    avatar TEXT NOT NULL DEFAULT 'clapperboard',
                    movielens_user_id INTEGER,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY,
                    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );

                CREATE TABLE IF NOT EXISTS user_ratings (
                    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    movie_id INTEGER NOT NULL,
                    rating REAL NOT NULL CHECK (rating >= 0.5 AND rating <= 5.0),
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (user_id, movie_id)
                );

                CREATE TABLE IF NOT EXISTS user_favourite_genres (
                    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    genre TEXT NOT NULL,
                    position INTEGER NOT NULL,
                    PRIMARY KEY (user_id, genre)
                );
                """
            )

    def create_user(
        self,
        username: str,
        *,
        display_name: Optional[str] = None,
        card_style: str = "walnut",
        avatar: str = "clapperboard",
        movielens_user_id: Optional[int] = None,
    ) -> Account:
        """Insert a user record (used by tests and US6.11 account creation)."""
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO users (username, display_name, card_style, avatar, movielens_user_id)
                VALUES (?, ?, ?, ?, ?)
                """,
                (username, display_name, card_style, avatar, movielens_user_id),
            )
            user_id = int(cur.lastrowid)
        return Account(
            id=user_id,
            username=username,
            display_name=display_name,
            card_style=card_style,
            avatar=avatar,
            movielens_user_id=movielens_user_id,
        )

    def create_session(self, user_id: int, token: str) -> str:
        """Store a session token for the given user."""
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO sessions (token, user_id) VALUES (?, ?)",
                (token, user_id),
            )
        return token

    def account_for_token(self, token: str) -> Optional[Account]:
        """Look up the signed-in user for a Bearer token, or None if invalid/missing."""
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT u.id, u.username, u.display_name, u.card_style, u.avatar, u.movielens_user_id
                FROM sessions s
                JOIN users u ON u.id = s.user_id
                WHERE s.token = ?
                """,
                (token,),
            ).fetchone()
        if row is None:
            return None
        return Account(
            id=int(row["id"]),
            username=row["username"],
            display_name=row["display_name"],
            card_style=row["card_style"],
            avatar=row["avatar"],
            movielens_user_id=row["movielens_user_id"],
        )

    def get_ratings(self, user_id: int) -> list[tuple[int, float]]:
        """Return all (movie_id, rating) pairs saved by a user, most recently updated first."""
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT movie_id, rating
                FROM user_ratings
                WHERE user_id = ?
                ORDER BY updated_at DESC, movie_id ASC
                """,
                (user_id,),
            ).fetchall()
        return [(int(r["movie_id"]), float(r["rating"])) for r in rows]

    def count_ratings(self, user_id: int) -> int:
        """Return how many movies a user has rated."""
        with self._connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM user_ratings WHERE user_id = ?",
                (user_id,),
            ).fetchone()
        return int(row["cnt"]) if row is not None else 0

    def upsert_rating(self, user_id: int, movie_id: int, rating: float) -> None:
        """Save or replace the user's rating for a movie."""
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO user_ratings (user_id, movie_id, rating, updated_at)
                VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(user_id, movie_id) DO UPDATE SET
                    rating = excluded.rating,
                    updated_at = CURRENT_TIMESTAMP
                """,
                (user_id, movie_id, float(rating)),
            )

    def delete_rating(self, user_id: int, movie_id: int) -> None:
        """Remove the user's rating for a movie (no-op if not rated)."""
        with self._connect() as conn:
            conn.execute(
                "DELETE FROM user_ratings WHERE user_id = ? AND movie_id = ?",
                (user_id, movie_id),
            )

    def get_genres(self, user_id: int) -> list[str]:
        """Return the user's favourite genres in saved order."""
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT genre
                FROM user_favourite_genres
                WHERE user_id = ?
                ORDER BY position ASC
                """,
                (user_id,),
            ).fetchall()
        return [str(r["genre"]) for r in rows]

    def set_genres(self, user_id: int, genres: list[str]) -> list[str]:
        """Replace the user's favourite genres."""
        with self._connect() as conn:
            conn.execute(
                "DELETE FROM user_favourite_genres WHERE user_id = ?",
                (user_id,),
            )
            conn.executemany(
                "INSERT INTO user_favourite_genres (user_id, genre, position) VALUES (?, ?, ?)",
                [(user_id, genre, idx) for idx, genre in enumerate(genres)],
            )
        return list(genres)


def bearer_token(request: Request) -> Optional[str]:
    """Extract the token from an `Authorization: Bearer <token>` header."""
    header = request.headers.get("Authorization", "")
    if not header:
        return None
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer":
        return None
    cleaned = token.strip()
    return cleaned or None


def make_account_provider(store: ProfileStore) -> AccountProvider:
    """Build an AccountProvider backed by `store` and Bearer session tokens."""

    def account_provider(request: Request) -> Optional[Account]:
        token = bearer_token(request)
        if token is None:
            return None
        return store.account_for_token(token)

    return account_provider
