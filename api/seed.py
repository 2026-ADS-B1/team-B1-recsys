"""Idempotent seed of the demo members shown on the counter: the 6 team members (US6.11 / #188).

The members, their cards and their ratings come from `web/demo/team_seed.json`, the same
file the web app uses, so there is one place to change a demo member. The service runs
this seed at startup; you can also run it by hand:

    python -m api.seed

A demo member is passwordless. When a demo member logs out, their card, favourite genres
and ratings go back to the seed (`reset_demo_user`), so every visitor finds them as the
team left them.
"""
from __future__ import annotations

import argparse
import json
import os
from dataclasses import dataclass
from pathlib import Path

from api.profile_store import Account, ProfileStore

#: The seed file of the demo members (can be changed with DEMO_SEED_PATH).
DEFAULT_SEED_PATH = Path(__file__).resolve().parent.parent / "web" / "demo" / "team_seed.json"


@dataclass(frozen=True)
class DemoMemberSpec:
    """One demo member as written in the seed file."""

    demo_id: str
    name: str
    card_style: str
    avatar: str
    member_no: str | None
    since: str | None
    ratings: tuple[tuple[int, float], ...]
    favourite_genres: tuple[str, ...] = ()
    tagline: str = ""


def seed_path() -> Path:
    """Where the seed file is: DEMO_SEED_PATH if set, else web/demo/team_seed.json."""
    raw = os.getenv("DEMO_SEED_PATH", "").strip()
    return Path(raw) if raw else DEFAULT_SEED_PATH


def load_demo_members(path: Path | None = None) -> tuple[DemoMemberSpec, ...]:
    """Read the demo members from the seed file."""
    data = json.loads((path or seed_path()).read_text(encoding="utf-8"))
    members = []
    for member in data["members"]:
        members.append(
            DemoMemberSpec(
                demo_id=member["id"],
                name=member["display_name"],
                card_style=member.get("card_style") or "walnut",
                avatar=member.get("avatar") or "clapperboard",
                member_no=member.get("member_no"),
                since=member.get("since"),
                ratings=tuple(
                    (int(r["movie_id"]), float(r["rating"])) for r in member.get("ratings", [])
                ),
                favourite_genres=tuple(member.get("favourite_genres", [])),
                tagline=member.get("tagline", ""),
            )
        )
    return tuple(members)


def _upsert(store: ProfileStore, spec: DemoMemberSpec) -> Account:
    return store.upsert_demo_user(
        spec.demo_id,
        name=spec.name,
        tagline=spec.tagline,
        card_style=spec.card_style,
        avatar=spec.avatar,
        member_no=spec.member_no,
        since=spec.since,
        favourite_genres=list(spec.favourite_genres),
        ratings=list(spec.ratings),
    )


def seed_demo_users(store: ProfileStore, path: Path | None = None) -> list[Account]:
    """Create or reset every demo member of the seed, and remove demo members not in it."""
    specs = load_demo_members(path)
    store.remove_demo_users_except([spec.demo_id for spec in specs])
    return [_upsert(store, spec) for spec in specs]


def reset_demo_user(store: ProfileStore, demo_id: str, path: Path | None = None) -> Account | None:
    """Put one demo member back as the seed says (card, genres and ratings)."""
    for spec in load_demo_members(path):
        if spec.demo_id == demo_id:
            return _upsert(store, spec)
    return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Seed the passwordless demo members (the team) into the database."
    )
    parser.add_argument(
        "--database-url",
        default=None,
        help="Optional database URL (defaults to DATABASE_URL env var or data/recsys.db).",
    )
    parser.add_argument(
        "--seed",
        default=None,
        help="Optional seed file (defaults to DEMO_SEED_PATH or web/demo/team_seed.json).",
    )
    args = parser.parse_args(argv)
    store = ProfileStore(args.database_url)
    try:
        accounts = seed_demo_users(store, Path(args.seed) if args.seed else None)
    finally:
        store.engine.dispose()
    for account in accounts:
        print(f"Demo member ready: {account.username} ({account.display_name}, No. {account.member_no})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
