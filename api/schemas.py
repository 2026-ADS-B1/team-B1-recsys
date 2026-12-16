"""Request and response formats of the recommendation service (US6.1 / US6.2)."""

import math
import re
from typing import Literal

from pydantic import BaseModel, Field, field_validator

_USERNAME_RE = re.compile(r"^[A-Za-z0-9_]{3,20}$")

#: Rooms (colour themes) a member card can have (web design, 01_DESIGN.md §3).
CARD_STYLES = (
    "walnut", "ebony", "cherry", "linen", "lavender", "coquette",
    "noir", "haunted", "punk", "cottage", "retro-platformer", "retro-maze",
)
#: Avatars a member card can have (web design, 01_DESIGN.md §4).
AVATARS = (
    "clapperboard", "popcorn", "vhs", "3d-glasses", "cat", "fox", "owl",
    "frog", "mushroom", "moon", "sunflower", "tulip", "rain-cloud",
)


def _check_card_style(value: str | None) -> str | None:
    if value is not None and value not in CARD_STYLES:
        raise ValueError(f"Unknown card style '{value}'. Valid: {', '.join(CARD_STYLES)}.")
    return value


def _check_avatar(value: str | None) -> str | None:
    if value is not None and value not in AVATARS:
        raise ValueError(f"Unknown avatar '{value}'. Valid: {', '.join(AVATARS)}.")
    return value


def _clean_display_name(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > 20:
        raise ValueError("Display name must be at most 20 characters.")
    return cleaned


class RatingIn(BaseModel):
    """One rated movie sent with the request."""

    movie_id: int = Field(ge=1)
    rating: float = Field(ge=0.5, le=5.0, description="Stars, from 0.5 to 5.")


class RecommendRequest(BaseModel):
    """What the client sends to POST /recommend. Every field is optional."""

    user_id: int | None = Field(
        default=None,
        ge=1,
        description="MovieLens user id of a demo user: their MovieLens history is used. "
        "Leave it out for a guest or a new user.",
    )
    ratings: list[RatingIn] | None = Field(
        default=None,
        max_length=5000,
        description="Movies the person has rated (US2.3). Ratings of 4 or more count as liked "
        "and give personal recommendations without a known user id; rated movies are never "
        "recommended. With user_id they are added to the MovieLens history.",
    )
    genre: str | None = Field(
        default=None,
        description="Only recommend movies of this genre, e.g. 'Comedy'.",
    )
    mood: str | None = Field(
        default=None,
        description="Only recommend movies that fit this mood, e.g. 'relaxed' (see GET /moods). Don't send it together with genre.",
    )
    n: int = Field(default=5, ge=1, le=50, description="How many movies to return.")


class BecauseOut(BaseModel):
    """The rated movie that weighed most in a personal recommendation (US2.3, AC4)."""

    movie_id: int
    title: str


class MovieOut(BaseModel):
    """One recommended movie."""

    rank: int = Field(description="Position in the list, starting at 1.")
    movie_id: int
    title: str
    genres: list[str]
    score: float = Field(description="Recommendation score: higher means more recommended.")
    poster_url: str | None = Field(default=None, description="TMDB poster, or null (US6.14).")
    source: Literal["personal", "popular"] = Field(
        description="Whether this recommendation comes from the personalized model ('personal') or the popularity fallback ('popular')."
    )
    because: BecauseOut | None = Field(
        default=None,
        description="For a personal recommendation, the movie the person liked that added most "
        "to its score: show it as 'Because you liked X'. Null for popular recommendations.",
    )


class RecommendResponse(BaseModel):
    """What the service answers: the movies ordered from most to least recommended."""

    user_id: int | None
    genre: str | None
    mood: str | None = None
    source: str = Field(description="Which model produced the list.")
    model_name: str = Field(description="Name of the model in use.")
    model_version: str = Field(description="Version of the model in use.")
    recommendations: list[MovieOut]


class SimilarMovieOut(BaseModel):
    """One movie similar to the one asked for."""

    rank: int = Field(description="Position in the list, starting at 1.")
    movie_id: int
    title: str
    year: int | None = None
    genres: list[str]
    poster_url: str | None = None
    mean_rating: float | None = None
    score: float = Field(description="Similarity in the model (or popularity score): higher is closer.")


class SimilarMoviesResponse(BaseModel):
    """Answer of GET /movies/{movie_id}/similar (US2.3, AC5)."""

    movie_id: int
    title: str
    source: Literal["model", "popular"] = Field(
        description="'model': the closest movies in the movie-to-movie matrix of the model in use. "
        "'popular': the model has no matrix or does not know the movie, so the most popular "
        "movies that share a genre are returned."
    )
    model_name: str
    model_version: str
    similar: list[SimilarMovieOut]


class SignupRequest(BaseModel):
    """What the client sends to POST /auth/signup (US6.11 / #187)."""

    username: str
    password: str
    display_name: str | None = None
    card_style: str | None = "walnut"
    avatar: str | None = "clapperboard"

    @field_validator("username")
    @classmethod
    def check_username(cls, value: str) -> str:
        if not _USERNAME_RE.match(value):
            raise ValueError(
                "Username must be 3 to 20 characters using only letters, numbers, and underscores."
            )
        return value

    @field_validator("password")
    @classmethod
    def check_password(cls, value: str) -> str:
        if len(value) < 8:
            raise ValueError("Password must be at least 8 characters long.")
        return value

    @field_validator("display_name")
    @classmethod
    def check_display_name(cls, value: str | None) -> str | None:
        return _clean_display_name(value)

    @field_validator("card_style")
    @classmethod
    def check_card_style(cls, value: str | None) -> str | None:
        return _check_card_style(value)

    @field_validator("avatar")
    @classmethod
    def check_avatar(cls, value: str | None) -> str | None:
        return _check_avatar(value)


class CardUpdateRequest(BaseModel):
    """What the client sends to PUT /me/card: only the fields to change (the username never changes)."""

    display_name: str | None = None
    card_style: str | None = None
    avatar: str | None = None

    @field_validator("display_name")
    @classmethod
    def check_display_name(cls, value: str | None) -> str | None:
        return _clean_display_name(value)

    @field_validator("card_style")
    @classmethod
    def check_card_style(cls, value: str | None) -> str | None:
        return _check_card_style(value)

    @field_validator("avatar")
    @classmethod
    def check_avatar(cls, value: str | None) -> str | None:
        return _check_avatar(value)


class LoginRequest(BaseModel):
    """What the client sends to POST /auth/login (US6.11 / #187)."""

    username: str
    password: str


class AuthUserOut(BaseModel):
    """Public user info returned by /auth/signup and /auth/login."""

    id: int
    username: str
    display_name: str
    card_style: str
    avatar: str
    member_no: str | None = None
    since: str | None = None


class AuthResponse(BaseModel):
    """Signed-in user and Bearer session token."""

    user: AuthUserOut
    token: str


class DemoUserOut(BaseModel):
    """Public summary of a seeded demo user returned by GET /auth/demo-users."""

    demo_id: str
    name: str
    tagline: str
    card_style: str = "walnut"
    avatar: str = "clapperboard"
    member_no: str | None = None
    since: str | None = None


class DemoUsersResponse(BaseModel):
    """Answer of GET /auth/demo-users."""

    demo_users: list[DemoUserOut]


class DemoLoginRequest(BaseModel):
    """What the client sends to POST /auth/demo (US6.11 / #188)."""

    demo_id: str


class RatingValueIn(BaseModel):
    """Rating sent to PUT /me/ratings/{movie_id} (0.5 to 5.0 in 0.5 steps)."""

    rating: float = Field(description="Stars, from 0.5 to 5.0 in 0.5 steps.")

    @field_validator("rating")
    @classmethod
    def check_half_star_step(cls, value: float) -> float:
        if not math.isfinite(value) or value < 0.5 or value > 5.0 or not (value * 2).is_integer():
            raise ValueError("Rating must be between 0.5 and 5.0 in steps of 0.5.")
        return float(value)


class GenresIn(BaseModel):
    """Favourite genres sent to PUT /me/genres."""

    genres: list[str] = Field(default_factory=list, max_length=50)


class ProfileOut(BaseModel):
    """Signed-in user profile returned by GET /me."""

    id: int
    username: str
    display_name: str
    card_style: str
    avatar: str
    favourite_genres: list[str]
    n_ratings: int
    onboarding_target: int = 10
    member_no: str | None = None
    since: str | None = None


class SavedRatingOut(BaseModel):
    """One saved rating with movie metadata returned by GET /me/ratings and PUT /me/ratings/{movie_id}."""

    movie_id: int
    rating: float
    title: str
    year: int | None = None
    genres: list[str]
    poster_url: str | None = None


class SavedRatingsResponse(BaseModel):
    """Answer of GET /me/ratings."""

    ratings: list[SavedRatingOut]


class FavouriteGenresResponse(BaseModel):
    """Answer of PUT /me/genres."""

    favourite_genres: list[str]


# Examples shown in the documentation page (/docs)
REQUEST_EXAMPLES = {
    "known_user": {
        "summary": "Known user",
        "value": {"user_id": 1, "n": 5},
    },
    "genre_new_user": {
        "summary": "New user who wants a genre",
        "value": {"genre": "Comedy", "n": 5},
    },
    "mood_new_user": {
        "summary": "New user in a mood",
        "value": {"mood": "relaxed", "n": 5},
    },
    "known_user_and_genre": {
        "summary": "Known user + genre",
        "value": {"user_id": 1, "genre": "Drama", "n": 5},
    },
    "new_user_with_ratings": {
        "summary": "New user who has rated some movies",
        "value": {
            "ratings": [
                {"movie_id": 318, "rating": 5},
                {"movie_id": 858, "rating": 4.5},
                {"movie_id": 1, "rating": 2},
            ],
            "n": 5,
        },
    },
}

EXAMPLE_RESPONSE = {
    "user_id": 1,
    "genre": None,
    "mood": None,
    "source": "recommender@champion v3",
    "model_name": "recommender",
    "model_version": "3",
    "recommendations": [
        {
            "rank": 1,
            "movie_id": 318,
            "title": "Shawshank Redemption, The (1994)",
            "genres": ["Drama"],
            "score": 4.52,
            "source": "personal",
            "because": {"movie_id": 858, "title": "Godfather, The (1972)"},
        },
        {
            "rank": 2,
            "movie_id": 858,
            "title": "Godfather, The (1972)",
            "genres": ["Action", "Crime", "Drama"],
            "score": 4.50,
            "source": "personal",
        },
        {
            "rank": 3,
            "movie_id": 50,
            "title": "Usual Suspects, The (1995)",
            "genres": ["Crime", "Thriller"],
            "score": 4.49,
            "source": "personal",
        },
        {
            "rank": 4,
            "movie_id": 527,
            "title": "Schindler's List (1993)",
            "genres": ["Drama", "War"],
            "score": 4.48,
            "source": "personal",
        },
        {
            "rank": 5,
            "movie_id": 1198,
            "title": "Raiders of the Lost Ark (1981)",
            "genres": ["Action", "Adventure"],
            "score": 4.46,
            "source": "personal",
        },
    ],
}
