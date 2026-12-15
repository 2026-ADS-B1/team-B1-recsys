"""Where POST /recommend gets the ratings a person saved in the app (US2.3 task 2, #183).

The ratings are saved in the database of US6.11 / US6.6. The recommender does not need
to know how accounts, sessions or tables work: it only needs, for the request being
answered, the saved ratings and (for a demo user) the MovieLens user they are linked to.
That is a `SavedProfile`, and the function that returns it is a `SavedProfileProvider`:

    def saved_profile(request: Request) -> SavedProfile | None:
        account = account_of(request)            # e.g. from the signed session token (US6.11)
        if account is None:
            return None                          # guest: popular list by genre or mood
        return SavedProfile(
            ratings=[(r.movie_id, r.rating) for r in account.ratings],   # table of US6.6
            movielens_user_id=account.movielens_user_id,                 # demo users only
        )

    app = create_app(saved_profile=saved_profile)

Until the database exists the default provider returns None for everybody, and the app
can still send ratings in the body of POST /recommend (`ratings`).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable, Optional

from starlette.requests import Request


@dataclass(frozen=True)
class SavedProfile:
    """What the app knows about the person who sent the request."""

    #: Ratings saved in the app: (movie_id, rating from 0.5 to 5).
    ratings: list[tuple[int, float]] = field(default_factory=list)
    #: MovieLens user a demo user is linked to (their history is used too). None for
    #: an account created in the app.
    movielens_user_id: Optional[int] = None


SavedProfileProvider = Callable[[Request], Optional[SavedProfile]]


def no_saved_profile(request: Request) -> Optional[SavedProfile]:
    """Default provider: nobody is signed in (the database of US6.11 is not connected)."""
    return None
