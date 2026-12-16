"""SQLAlchemy-backed store and auth helper for user profiles, ratings, and favourite genres.

Uses `api.db` (SQLite in `data/recsys.db` by default, or `DATABASE_URL` when set).
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Optional

from sqlalchemy import Engine, delete, func, select
from sqlalchemy.orm import sessionmaker
from starlette.requests import Request

from api.auth import verify_signed_token
from api.db import (
    Session as DbSession,
    User,
    UserFavouriteGenre,
    UserRating,
    create_db_engine,
    init_db,
)

ONBOARDING_TARGET = 10


@dataclass(frozen=True)
class Account:
    """Signed-in user resolved from an Authorization Bearer token."""

    id: int
    username: str
    display_name: Optional[str] = None
    tagline: Optional[str] = None
    card_style: str = "walnut"
    avatar: str = "clapperboard"
    movielens_user_id: Optional[int] = None


AccountProvider = Callable[[Request], Optional[Account]]


def _to_account(user: User) -> Account:
    return Account(
        id=int(user.id),
        username=user.username,
        display_name=user.display_name,
        tagline=user.tagline,
        card_style=user.card_style,
        avatar=user.avatar,
        movielens_user_id=user.movielens_user_id,
    )


class ProfileStore:
    """Persistence for user accounts, ratings, and favourite genres via SQLAlchemy."""

    def __init__(
        self,
        database_url: str | Path | None = None,
        *,
        engine: Engine | None = None,
    ) -> None:
        self.engine = engine if engine is not None else create_db_engine(database_url)
        init_db(self.engine)
        self.session_factory = sessionmaker(bind=self.engine, expire_on_commit=False)

    def create_user(
        self,
        username: str,
        *,
        password_hash: str = "",
        display_name: Optional[str] = None,
        card_style: str = "walnut",
        avatar: str = "clapperboard",
        movielens_user_id: Optional[int] = None,
    ) -> Account:
        """Insert a user record (used by tests and US6.11 account creation)."""
        with self.session_factory() as db:
            user = User(
                username=username,
                password_hash=password_hash,
                display_name=display_name,
                card_style=card_style,
                avatar=avatar,
                movielens_user_id=movielens_user_id,
            )
            db.add(user)
            db.commit()
            db.refresh(user)
            return _to_account(user)

    def get_user_by_username(self, username: str) -> Optional[tuple[Account, str]]:
        """Look up a user and their stored password hash by username."""
        with self.session_factory() as db:
            user = db.scalar(select(User).where(User.username == username))
            if user is None:
                return None
            return _to_account(user), user.password_hash

    def upsert_demo_user(
        self,
        demo_id: str,
        *,
        name: str,
        tagline: str,
        movielens_user_id: int,
        card_style: str = "walnut",
        avatar: str = "clapperboard",
        favourite_genres: list[str] | None = None,
    ) -> Account:
        """Create or update a passwordless demo user linked to a MovieLens ID."""
        with self.session_factory() as db:
            user = db.scalar(select(User).where(User.username == demo_id))
            if user is None:
                user = User(
                    username=demo_id,
                    password_hash="",
                    display_name=name,
                    tagline=tagline,
                    card_style=card_style,
                    avatar=avatar,
                    movielens_user_id=movielens_user_id,
                )
                db.add(user)
                db.commit()
                db.refresh(user)
            else:
                user.password_hash = ""
                user.display_name = name
                user.tagline = tagline
                user.card_style = card_style
                user.avatar = avatar
                user.movielens_user_id = movielens_user_id
                db.commit()
                db.refresh(user)
            account = _to_account(user)
        if favourite_genres is not None:
            self.set_genres(account.id, favourite_genres)
        return account

    def list_demo_users(self) -> list[Account]:
        """Return all passwordless demo users linked to a MovieLens ID."""
        with self.session_factory() as db:
            users = db.scalars(
                select(User)
                .where(User.movielens_user_id.is_not(None), User.password_hash == "")
                .order_by(User.id.asc())
            ).all()
        return [_to_account(u) for u in users]

    def get_demo_user(self, demo_id: str) -> Optional[Account]:
        """Look up a passwordless demo user by demo_id (username)."""
        with self.session_factory() as db:
            user = db.scalar(
                select(User).where(
                    User.username == demo_id,
                    User.movielens_user_id.is_not(None),
                    User.password_hash == "",
                )
            )
            return _to_account(user) if user is not None else None

    def create_session(self, user_id: int, token: str) -> str:
        """Store a session token for the given user."""
        with self.session_factory() as db:
            db.add(DbSession(token=token, user_id=user_id))
            db.commit()
        return token

    def delete_session(self, token: str) -> None:
        """Revoke a session token (no-op if it does not exist)."""
        with self.session_factory() as db:
            db.execute(delete(DbSession).where(DbSession.token == token))
            db.commit()

    def account_for_token(self, token: str) -> Optional[Account]:
        """Look up the signed-in user for a Bearer token, or None if invalid/missing."""
        with self.session_factory() as db:
            user = db.scalar(
                select(User)
                .join(DbSession, DbSession.user_id == User.id)
                .where(DbSession.token == token)
            )
            return _to_account(user) if user is not None else None

    def get_ratings(self, user_id: int) -> list[tuple[int, float]]:
        """Return all (movie_id, rating) pairs saved by a user, most recently updated first."""
        with self.session_factory() as db:
            rows = db.execute(
                select(UserRating.movie_id, UserRating.rating)
                .where(UserRating.user_id == user_id)
                .order_by(UserRating.updated_at.desc(), UserRating.movie_id.asc())
            ).all()
        return [(int(movie_id), float(rating)) for movie_id, rating in rows]

    def count_ratings(self, user_id: int) -> int:
        """Return how many movies a user has rated."""
        with self.session_factory() as db:
            count = db.scalar(
                select(func.count())
                .select_from(UserRating)
                .where(UserRating.user_id == user_id)
            )
        return int(count or 0)

    def upsert_rating(self, user_id: int, movie_id: int, rating: float) -> None:
        """Save or replace the user's rating for a movie."""
        now = datetime.now(timezone.utc)
        with self.session_factory() as db:
            existing = db.get(UserRating, (user_id, movie_id))
            if existing is None:
                db.add(
                    UserRating(
                        user_id=user_id,
                        movie_id=movie_id,
                        rating=float(rating),
                        updated_at=now,
                    )
                )
            else:
                existing.rating = float(rating)
                existing.updated_at = now
            db.commit()

    def delete_rating(self, user_id: int, movie_id: int) -> None:
        """Remove the user's rating for a movie (no-op if not rated)."""
        with self.session_factory() as db:
            db.execute(
                delete(UserRating).where(
                    UserRating.user_id == user_id,
                    UserRating.movie_id == movie_id,
                )
            )
            db.commit()

    def get_genres(self, user_id: int) -> list[str]:
        """Return the user's favourite genres in saved order."""
        with self.session_factory() as db:
            rows = db.scalars(
                select(UserFavouriteGenre.genre)
                .where(UserFavouriteGenre.user_id == user_id)
                .order_by(UserFavouriteGenre.position.asc())
            ).all()
        return [str(genre) for genre in rows]

    def set_genres(self, user_id: int, genres: list[str]) -> list[str]:
        """Replace the user's favourite genres."""
        with self.session_factory() as db:
            db.execute(
                delete(UserFavouriteGenre).where(
                    UserFavouriteGenre.user_id == user_id
                )
            )
            db.add_all(
                [
                    UserFavouriteGenre(user_id=user_id, genre=genre, position=idx)
                    for idx, genre in enumerate(genres)
                ]
            )
            db.commit()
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
        if token is None or not verify_signed_token(token):
            return None
        return store.account_for_token(token)

    return account_provider
