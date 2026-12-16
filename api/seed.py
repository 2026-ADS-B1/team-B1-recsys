"""Idempotent seed command for the 3 MovieLens demo users (US6.11 / #188).

Usage:
    python -m api.seed

The 3 users match `serving.demo_user_ids` in `params.yaml` (`[176963, 144335, 974]`),
chosen in `notebooks/pick_demo_users.ipynb` for clearly distinct tastes.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass

from api.profile_store import Account, ProfileStore


@dataclass(frozen=True)
class DemoUserSpec:
    """Definition of a passwordless demo account linked to a MovieLens user."""

    demo_id: str
    movielens_user_id: int
    name: str
    tagline: str
    favourite_genres: tuple[str, ...]
    card_style: str = "walnut"
    avatar: str = "clapperboard"


DEMO_USERS: tuple[DemoUserSpec, ...] = (
    DemoUserSpec(
        demo_id="action-scifi",
        movielens_user_id=176963,
        name="Alex",
        tagline="Action & Sci-Fi fan — The Matrix, Jurassic Park, The Empire Strikes Back.",
        favourite_genres=("Action", "Sci-Fi", "Adventure"),
        card_style="midnight",
        avatar="rocket",
    ),
    DemoUserSpec(
        demo_id="drama-romance",
        movielens_user_id=144335,
        name="Clara",
        tagline="Drama & Romance fan — Forrest Gump, A Beautiful Mind, Pretty Woman.",
        favourite_genres=("Drama", "Romance"),
        card_style="velvet",
        avatar="heart",
    ),
    DemoUserSpec(
        demo_id="varied",
        movielens_user_id=974,
        name="Sam",
        tagline="Varied & Classics — Forrest Gump, The Silence of the Lambs, Schindler's List.",
        favourite_genres=("Drama", "Comedy", "Thriller"),
        card_style="walnut",
        avatar="film",
    ),
)


def seed_demo_users(store: ProfileStore) -> list[Account]:
    """Create or update the 3 demo users idempotently (no password, linked to MovieLens ID)."""
    accounts: list[Account] = []
    for spec in DEMO_USERS:
        account = store.upsert_demo_user(
            spec.demo_id,
            name=spec.name,
            tagline=spec.tagline,
            movielens_user_id=spec.movielens_user_id,
            card_style=spec.card_style,
            avatar=spec.avatar,
            favourite_genres=list(spec.favourite_genres),
        )
        accounts.append(account)
    return accounts


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Seed the 3 passwordless MovieLens demo users into the database."
    )
    parser.add_argument(
        "--database-url",
        default=None,
        help="Optional database URL (defaults to DATABASE_URL env var or data/recsys.db).",
    )
    args = parser.parse_args(argv)
    store = ProfileStore(args.database_url)
    try:
        accounts = seed_demo_users(store)
    finally:
        store.engine.dispose()
    for account in accounts:
        print(
            f"Seeded demo user '{account.username}' "
            f"(MovieLens user {account.movielens_user_id}): {account.tagline}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
