"""Recommendation logic used by the API.

The model is chosen at startup (api/model_loader.py or api/precomputed.py):

* Precomputed artifacts (US6.7 #82): loaded in seconds from `artifacts/serving/`
  using only numpy/scipy/pandas (no 32M ratings read, no mlflow, no torch).
* Baseline (default when no artifacts exist): pre-computed popularity ranking.
  Every user, known or not, is served from this global list.
* MLflow champion: a personalized model whose `predict` callable accepts a
  DataFrame with [user_id, movie_id] and returns one score per row.
  - Known user  → candidate movies (≥ min_ratings, genre/mood filter, rated-out)
                   are scored at request time by the model.
  - Guest / new user → popularity fallback (pre-computed ranked_movies).
"""

import os
import re
from pathlib import Path

import pandas as pd

from api.config import load_settings
from api.data import load_movies, load_ratings
from api.model_loader import LoadedModel, load_model
from api.precomputed import load_precomputed_bundle, make_ease_predict

DEFAULT_RATINGS_PATH = "data/raw/ml-32m/ratings.csv"
DEFAULT_MOVIES_PATH = "data/raw/ml-32m/movies.csv"
DEFAULT_ARTIFACTS_DIR = "artifacts/serving"
DEFAULT_MIN_RATINGS = 50


class UserNotFoundError(Exception):
    """The user_id is not in the ratings data."""


class UnknownGenreError(Exception):
    """The genre does not exist in the catalogue."""


class UnknownMoodError(Exception):
    """The mood is not defined in params.yaml."""


class InvalidMoodConfigError(Exception):
    """A mood in params.yaml uses a genre that is not in the catalogue."""


class RecommenderService:
    """Loads the data once and answers recommendation requests quickly."""

    def __init__(
        self,
        ratings_df: pd.DataFrame,
        movies_df: pd.DataFrame,
        min_ratings: int = DEFAULT_MIN_RATINGS,
        model: LoadedModel | None = None,
        moods: dict[str, list[str]] | None = None,
    ):
        # 1. The model in use ranks the movies (score from highest to lowest).
        #    Without a model given, use the one chosen in the environment (baseline by default).
        if model is None:
            model = load_model(ratings_df, movies_df, min_ratings)
        ranked = model.ranked_movies

        items: list[dict] = [
            {
                "movie_id": int(row.movie_id),
                "title": str(row.title) if pd.notna(row.title) else "Unknown title",
                "genres": str(row.genres).split("|") if pd.notna(row.genres) else [],
                "score": float(row.score),
            }
            for row in ranked.itertuples(index=False)
        ]
        catalogue = _build_catalogue(movies_df, ratings_df)
        rated: dict[int, frozenset[int]] = {
            int(user): frozenset(movies)
            for user, movies in ratings_df.groupby("user_id")["movie_id"]
        }
        self._init_state(
            model_info=model.info,
            source=model.label,
            predict=model.predict,
            items=items,
            catalogue=catalogue,
            rated=rated,
            moods=moods,
        )

    def _init_state(
        self,
        *,
        model_info: dict,
        source: str,
        predict,
        items: list[dict],
        catalogue: list[dict],
        rated: dict[int, frozenset[int]],
        moods: dict[str, list[str]] | None = None,
    ) -> None:
        self.model_info = model_info
        self.source = source
        self._predict = predict
        self._items = items

        # For every genre, the positions of its movies in the ranked list (case is ignored)
        self._by_genre: dict[str, list[int]] = {}
        for position, item in enumerate(self._items):
            for genre in item["genres"]:
                self._by_genre.setdefault(genre, []).append(position)
        self._genre_lookup = {g.lower(): g for g in self._by_genre}
        self.genres = sorted(self._by_genre)

        # Moods from params.yaml: mood name -> genres (checked against the catalogue)
        self.moods: dict[str, list[str]] = {}
        for mood, mood_genres in (moods or {}).items():
            unknown = [
                g for g in mood_genres if g.strip().lower() not in self._genre_lookup
            ]
            if unknown:
                raise InvalidMoodConfigError(
                    f"Mood '{mood}' uses genres that are not in the catalogue: {', '.join(unknown)}."
                )
            self.moods[mood.strip().lower()] = [
                self._genre_lookup[g.strip().lower()] for g in mood_genres
            ]

        self._catalogue = catalogue
        self._rated = rated
        # Optional precomputed matrix references (populated by from_artifacts)
        self._ease_B = None
        self._movie_to_idx: dict[int, int] = {}
        self._idx_to_movie = None
        self._liked_ratings_by_user: dict[int, list[tuple[int, float]]] = {}

    @classmethod
    def from_artifacts(
        cls,
        artifacts_dir: str | Path,
        *,
        moods: dict[str, list[str]] | None = None,
        verify_checksums: bool = False,
    ) -> "RecommenderService":
        """Build the service in seconds from precomputed files (no 32M ratings, no mlflow/torch)."""
        bundle = load_precomputed_bundle(
            artifacts_dir, verify_checksums=verify_checksums
        )
        predict = (
            make_ease_predict(bundle.ease_B, bundle.movie_to_idx, bundle.liked_by_user)
            if bundle.ease_B is not None
            else None
        )
        service = cls.__new__(cls)
        service._init_state(
            model_info=bundle.model_info,
            source=bundle.label,
            predict=predict,
            items=bundle.popular_items,
            catalogue=bundle.catalogue,
            rated=bundle.liked_by_user,
            moods=moods,
        )
        service._ease_B = bundle.ease_B
        service._movie_to_idx = bundle.movie_to_idx
        service._idx_to_movie = bundle.idx_to_movie
        service._liked_ratings_by_user = bundle.liked_ratings_by_user
        return service

    @classmethod
    def from_env(cls) -> "RecommenderService":
        """Build the service from precomputed artifacts (when available) or raw/clean data."""
        settings = (
            load_settings()
        )  # params.yaml -> serving.movies_path, ratings_path, artifacts_dir, min_ratings, moods
        model_source = os.getenv("MODEL_SOURCE", "").strip().lower()

        if model_source == "precomputed":
            target_dir = settings.artifacts_dir or DEFAULT_ARTIFACTS_DIR
            return cls.from_artifacts(target_dir, moods=settings.moods)

        if (
            not model_source
            and settings.artifacts_dir
            and (Path(settings.artifacts_dir) / "manifest.json").exists()
        ):
            return cls.from_artifacts(settings.artifacts_dir, moods=settings.moods)

        ratings = load_ratings(settings.ratings_path)
        movies = load_movies(settings.movies_path)
        return cls(
            ratings, movies, min_ratings=settings.min_ratings, moods=settings.moods
        )

    def canonical_genre(self, genre: str) -> str:
        """'drama' or ' Drama ' -> 'Drama'. Raises UnknownGenreError if it doesn't exist."""
        canonical = self._genre_lookup.get(genre.strip().lower())
        if canonical is None:
            raise UnknownGenreError(genre)
        return canonical

    def canonical_mood(self, mood: str) -> str:
        """'Relaxed' or ' relaxed ' -> 'relaxed'. Raises UnknownMoodError if it isn't defined."""
        key = mood.strip().lower()
        if key not in self.moods:
            raise UnknownMoodError(mood)
        return key

    def catalogue(
        self,
        search: str | None = None,
        genres: list[str] | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> dict:
        """One page of the movie catalogue, most rated first (GET /movies).

        - search: part of the title, upper or lower case (e.g. "toy" finds "Toy Story").
        - genres: keep movies that have any of these genres (case is ignored).
        Raises UnknownGenreError if a genre doesn't exist.
        """
        movies = self._catalogue
        if genres:
            wanted = {self.canonical_genre(g) for g in genres}
            movies = [m for m in movies if wanted.intersection(m["genres"])]
        text = (search or "").strip().lower()
        if text:
            movies = [m for m in movies if text in m["title"].lower()]
        start = (page - 1) * page_size
        return {
            "total": len(movies),
            "page": page,
            "page_size": page_size,
            "movies": movies[start : start + page_size],
        }

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _filter_items(
        self, genre: str | None, mood: str | None
    ) -> "list[dict]":
        """Return the global popularity list filtered by genre / mood (or all items)."""
        if genre is not None:
            canonical = self.canonical_genre(genre)
            return [self._items[i] for i in self._by_genre[canonical]]
        if mood is not None:
            wanted = set(self.moods[self.canonical_mood(mood)])
            return [item for item in self._items if wanted.intersection(item["genres"])]
        return self._items

    def _score_for_user(
        self,
        user_id: int,
        candidates: list[dict],
    ) -> list[dict]:
        """Score *candidates* for *user_id* using the MLflow model.

        Returns the list sorted by descending score (new scores replace the
        popularity scores so the two paths produce the same dict shape).
        """
        movie_ids = [c["movie_id"] for c in candidates]
        pairs = pd.DataFrame({"user_id": user_id, "movie_id": movie_ids})
        raw_scores = self._predict(pairs)
        scores = pd.Series(list(raw_scores), dtype=float)

        # Attach scores back and sort
        scored = [
            {**item, "score": float(s)}
            for item, s in zip(candidates, scores)
        ]
        return sorted(scored, key=lambda x: x["score"], reverse=True)

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def recommend(
        self,
        user_id: int | None = None,
        genre: str | None = None,
        n: int = 5,
        mood: str | None = None,
    ) -> list[dict]:
        """Top-n movies, ordered by score.

        Known user + personalized model:
            Candidate movies (genre/mood filtered, rated-out) are scored at
            request time by calling model.predict(user_id × movie_id pairs).

        Guest / new user OR baseline model:
            Falls back to the pre-computed popularity ranking.
        """
        if user_id is not None and user_id not in self._rated:
            raise UserNotFoundError(user_id)

        rated = (
            self._rated.get(user_id, frozenset())
            if user_id is not None
            else frozenset()
        )

        # Apply genre / mood filter and exclude already-rated movies
        filtered = [
            item for item in self._filter_items(genre, mood)
            if item["movie_id"] not in rated
        ]

        # --- Personalized path: known user + MLflow model ---
        if user_id is not None and self._predict is not None:
            # Score every candidate, then take top-n
            scored = self._score_for_user(user_id, filtered)
            picked = scored[:n]
            rec_source = "personal"
        else:
            # --- Popularity fallback: baseline or guest/new user ---
            # filtered is already sorted by popularity score
            picked = filtered[:n]
            rec_source = "popular"

        return [
            {"rank": i + 1, **item, "source": rec_source}
            for i, item in enumerate(picked)
        ]


_YEAR = re.compile(r"\((\d{4})\)\s*$")


def _build_catalogue(movies_df: pd.DataFrame, ratings_df: pd.DataFrame) -> list[dict]:
    """Every movie with its year, genres, number of ratings and average rating.

    Ordered by number of ratings (most rated first), then by movie_id.
    Movies without ratings have n_ratings 0 and mean_rating None.
    """
    stats = ratings_df.groupby("movie_id")["rating"].agg(["count", "mean"])
    table = movies_df.merge(stats, left_on="movie_id", right_index=True, how="left")
    table["count"] = table["count"].fillna(0).astype(int)
    table = table.sort_values(["count", "movie_id"], ascending=[False, True])

    catalogue = []
    for row in table.itertuples(index=False):
        title = str(row.title) if pd.notna(row.title) else "Unknown title"
        year = _YEAR.search(title)
        genres = (
            [g for g in str(row.genres).split("|") if g != "(no genres listed)"]
            if pd.notna(row.genres)
            else []
        )
        catalogue.append(
            {
                "movie_id": int(row.movie_id),
                "title": title,
                "year": int(year.group(1)) if year else None,
                "genres": genres,
                "n_ratings": int(row.count),
                "mean_rating": (
                    round(float(row.mean), 2) if pd.notna(row.mean) else None
                ),
            }
        )
    return catalogue
