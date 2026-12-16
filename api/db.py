"""SQLAlchemy database engine and ORM tables for users, sessions, ratings and favourite genres (US6.11 / #186).

When DATABASE_URL is not set, a local SQLite database is created in `data/recsys.db` at
start-up (ignored by git). When DATABASE_URL is set (e.g. Postgres on Render or a custom
SQLite path), the service uses that database with no code change.
"""
from __future__ import annotations

import os
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Optional

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Engine,
    Float,
    ForeignKey,
    Integer,
    String,
    create_engine,
    event,
    func,
    inspect,
    text,
)
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship
from sqlalchemy.pool import StaticPool

DEFAULT_SQLITE_PATH = Path("data/recsys.db")


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy ORM models."""


class User(Base):
    """Registered or demo user account."""

    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    display_name: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    tagline: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    card_style: Mapped[str] = mapped_column(String(32), nullable=False, default="walnut")
    avatar: Mapped[str] = mapped_column(String(32), nullable=False, default="clapperboard")
    movielens_user_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Demo member shown on the counter (passwordless; reset to the seed on log out).
    is_demo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Member number on the card, e.g. "0007", and the month they joined, e.g. "2026-12".
    member_no: Mapped[Optional[str]] = mapped_column(String(8), nullable=True)
    since: Mapped[Optional[str]] = mapped_column(String(7), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    sessions: Mapped[list["Session"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    ratings: Mapped[list["UserRating"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    favourite_genres: Mapped[list["UserFavouriteGenre"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class Session(Base):
    """Bearer session token linked to a user."""

    __tablename__ = "sessions"

    token: Mapped[str] = mapped_column(String(128), primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    user: Mapped["User"] = relationship(back_populates="sessions")


class UserRating(Base):
    """One rating (0.5 to 5.0) per user and movie."""

    __tablename__ = "user_ratings"
    __table_args__ = (
        CheckConstraint("rating >= 0.5 AND rating <= 5.0", name="ck_user_ratings_range"),
    )

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    movie_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    rating: Mapped[float] = mapped_column(Float, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    user: Mapped["User"] = relationship(back_populates="ratings")


class UserFavouriteGenre(Base):
    """Ordered favourite genres chosen by a user."""

    __tablename__ = "user_favourite_genres"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    genre: Mapped[str] = mapped_column(String(64), primary_key=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False)

    user: Mapped["User"] = relationship(back_populates="favourite_genres")


def resolve_database_url(database_url: str | Path | None = None) -> str:
    """Resolve DATABASE_URL (or default to sqlite:///data/recsys.db)."""
    if isinstance(database_url, Path):
        return f"sqlite:///{database_url.as_posix()}"
    raw = (
        database_url.strip()
        if database_url is not None
        else os.getenv("DATABASE_URL", "").strip()
    )
    if not raw:
        return f"sqlite:///{DEFAULT_SQLITE_PATH.as_posix()}"
    if raw.startswith("postgres://"):
        return "postgresql://" + raw[len("postgres://") :]
    if "://" not in raw:
        return f"sqlite:///{Path(raw).as_posix()}"
    return raw


def create_db_engine(database_url: str | Path | None = None) -> Engine:
    """Create a SQLAlchemy Engine for SQLite or any DATABASE_URL backend."""
    url_str = resolve_database_url(database_url)
    url = make_url(url_str)

    if url.get_backend_name() == "sqlite":
        db_name = url.database
        if db_name in (None, "", ":memory:"):
            engine = create_engine(
                url_str,
                connect_args={"check_same_thread": False},
                poolclass=StaticPool,
            )
        else:
            Path(db_name).parent.mkdir(parents=True, exist_ok=True)
            engine = create_engine(
                url_str,
                connect_args={"check_same_thread": False},
            )

        @event.listens_for(engine, "connect")
        def _enable_sqlite_fk(dbapi_conn, _connection_record) -> None:
            if isinstance(dbapi_conn, sqlite3.Connection):
                cursor = dbapi_conn.cursor()
                cursor.execute("PRAGMA foreign_keys=ON")
                cursor.close()

        return engine

    return create_engine(url_str, pool_pre_ping=True)


def init_db(engine: Engine) -> None:
    """Create all tables if they do not exist yet, and add new user columns to old databases."""
    Base.metadata.create_all(bind=engine)
    _add_missing_user_columns(engine)


def _add_missing_user_columns(engine: Engine) -> None:
    """Small forward-only migration: add the card columns to a `users` table created before them."""
    existing = {column["name"] for column in inspect(engine).get_columns("users")}
    false_default = "0" if engine.dialect.name == "sqlite" else "FALSE"
    wanted = {
        "is_demo": f"BOOLEAN NOT NULL DEFAULT {false_default}",
        "member_no": "VARCHAR(8)",
        "since": "VARCHAR(7)",
    }
    missing = [(name, ddl) for name, ddl in wanted.items() if name not in existing]
    if not missing:
        return
    with engine.begin() as conn:
        for name, ddl in missing:
            conn.execute(text(f"ALTER TABLE users ADD COLUMN {name} {ddl}"))
