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

Personal recommendations from a list of ratings (US2.3): when the model has a
movie-to-movie matrix (EASE), the service scores the movies from what the person has
rated, with no user id seen in training:
  - Demo user (user_id) → MovieLens history plus the ratings saved in the app.
  - Signed-in user / ratings sent in the request → those ratings.
  - Guest, or nothing liked yet → popular list by genre or mood.
"""

import os
import re
from pathlib import Path

import numpy as np
import pandas as pd

from api.config import load_settings
from api.data import load_movie_details, load_movies, load_ratings
from api.model_loader import LoadedModel, load_model
from api.precomputed import load_precomputed_bundle, make_ease_predict
from src.models.item_scoring import ItemMatrix, latest_ratings, liked_threshold_from_params

DEFAULT_RATINGS_PATH = "data/raw/ml-32m/ratings.csv"
DEFAULT_MOVIES_PATH = "data/raw/ml-32m/movies.csv"
DEFAULT_ARTIFACTS_DIR = "artifacts/serving"
DEFAULT_MIN_RATINGS = 50


class UserNotFoundError(Exception):
    """The user_id is not in the ratings data."""


class MovieNotFoundError(Exception):
    """The movie_id is not in the catalogue."""


class UnknownGenreError(Exception):
    """The genre does not exist in the catalogue."""


class UnknownMoodError(Exception):
    """The mood is not defined in params.yaml."""


class InvalidMoodConfigError(Exception):
    """A mood in params.yaml uses a genre that is not in the catalogue."""


class _RatingsHistory:
    """MovieLens ratings of every user as three arrays sorted by user (fast lookup)."""

    def __init__(self, ratings_df: pd.DataFrame):
        table = ratings_df[["user_id", "movie_id", "rating"]].sort_values("user_id", kind="stable")
        self._users = table["user_id"].to_numpy()
        self._movies = table["movie_id"].to_numpy()
        self._ratings = table["rating"].to_numpy(dtype=float)

    def __call__(self, user_id: int) -> list[tuple[int, float]]:
        lo = int(np.searchsorted(self._users, user_id, side="left"))
        hi = int(np.searchsorted(self._users, user_id, side="right"))
        return list(zip(self._movies[lo:hi].tolist(), self._ratings[lo:hi].tolist()))


class RecommenderService:
    """Loads the data once and answers recommendation requests quickly."""

    def __init__(
        self,
        ratings_df: pd.DataFrame,
        movies_df: pd.DataFrame,
        min_ratings: int = DEFAULT_MIN_RATINGS,
        model: LoadedModel | None = None,
        moods: dict[str, list[str]] | None = None,
        movie_details: pd.DataFrame | None = None,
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
        catalogue = _build_catalogue(movies_df, ratings_df, movie_details)
        histograms = _rating_histograms(ratings_df)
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
            min_ratings=min_ratings,
            item_matrix=getattr(model, "item_matrix", None),
            history=_RatingsHistory(ratings_df),
            rating_histograms=histograms,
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
        min_ratings: int = DEFAULT_MIN_RATINGS,
        item_matrix: ItemMatrix | None = None,
        liked_threshold: float | None = None,
        history=None,
        rating_histograms: dict[int, list[int]] | None = None,
    ) -> None:
        self.model_info = model_info
        self.source = source
        self._predict = predict
        self._items = items
        # US2.3: movie-to-movie matrix of the model (None for the baseline), the rating from
        # which a movie counts as liked, and the MovieLens ratings of a user (demo users).
        self._item_matrix = item_matrix
        self._liked_threshold = (
            float(liked_threshold)
            if liked_threshold is not None
            else liked_threshold_from_params(os.getenv("PARAMS_PATH", "params.yaml"))
        )
        self._history = history or (lambda user_id: [])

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
        # Catalogue for the web app (GET /movies): every movie, most rated first
        self._min_ratings = min_ratings  # used by the "best_rated" order
        # Posters shown on the recommendation cards (US6.14, AC1)
        self._poster_by_id = {m["movie_id"]: m.get("poster_url") for m in catalogue}
        # Titles for "Because you liked X" (US2.3, AC4)
        self._title_by_id = {m["movie_id"]: m["title"] for m in catalogue}
        # Movie details for the similar movies of the movie page (US2.3, AC5)
        self._movie_by_id = {m["movie_id"]: m for m in catalogue}
        # How many ratings of each value (0.5 to 5.0) every movie got, for the movie page
        # (US6.15 #199). None when the service has no full ratings (precomputed files only).
        self._rating_histograms = rating_histograms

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
            min_ratings=int(bundle.manifest.get("min_ratings") or DEFAULT_MIN_RATINGS),
            item_matrix=(
                ItemMatrix(B=bundle.ease_B, idx_to_movie=bundle.idx_to_movie)
                if bundle.ease_B is not None
                else None
            ),
            liked_threshold=bundle.manifest.get("liked_threshold"),
            history=lambda user_id: bundle.liked_ratings_by_user.get(user_id, []),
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
        details = load_movie_details(settings.movie_details_path)
        return cls(
            ratings,
            movies,
            min_ratings=settings.min_ratings,
            moods=settings.moods,
            movie_details=details,
        )

    def get_movie(self, movie_id: int) -> dict | None:
        """Return catalogue metadata for `movie_id`, or None if it does not exist."""
        return self._movie_by_id.get(movie_id)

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
        director: str | None = None,
        decade: int | None = None,
        order: str = "most_rated",
    ) -> dict:
        """One page of the movie catalogue (GET /movies).

        - search: part of the title, upper or lower case (e.g. "toy" finds "Toy Story").
        - genres: keep movies that have any of these genres (case is ignored).
        - director: part of the director's name, upper or lower case.
        - decade: e.g. 1990 keeps movies from 1990 to 1999 (movies without a year are left out).
        - order: most_rated (default), best_rated, newest or oldest.
        Raises UnknownGenreError if a genre doesn't exist.
        """
        movies = self._catalogue
        if genres:
            wanted = {self.canonical_genre(g) for g in genres}
            movies = [m for m in movies if wanted.intersection(m["genres"])]
        text = (search or "").strip().lower()
        if text:
            movies = [m for m in movies if text in m["title"].lower()]
        name = (director or "").strip().lower()
        if name:
            movies = [m for m in movies if m["director"] and name in m["director"].lower()]
        if decade is not None:
            movies = [m for m in movies if m["year"] and decade <= m["year"] < decade + 10]
        movies = _sort(movies, order, self._min_ratings)
        start = (page - 1) * page_size
        return {
            "total": len(movies),
            "page": page,
            "page_size": page_size,
            "movies": movies[start : start + page_size],
        }

    def get_movie(self, movie_id: int) -> dict:
        """Return one movie from the catalogue or raise MovieNotFoundError."""
        movie = self._movie_by_id.get(movie_id)
        if movie is None:
            raise MovieNotFoundError(movie_id)
        return dict(movie)

    def rating_histogram(self, movie_id: int) -> dict[str, int] | None:
        """How many ratings of each value ("0.5" to "5.0") the movie got.

        None when the service was built without the full ratings (precomputed files only).
        A movie without ratings gets every value at 0.
        """
        if self._rating_histograms is None:
            return None
        counts = self._rating_histograms.get(movie_id) or [0] * len(RATING_VALUES)
        return {f"{value:.1f}": int(count) for value, count in zip(RATING_VALUES, counts)}

    def onboarding_movies(
        self,
        *,
        genres: list[str] | None = None,
        exclude_ids: set[int] | None = None,
        n: int = 12,
    ) -> list[dict]:
        """Most-rated (popular) movies of `genres` excluding `exclude_ids` (US6.12 / #191)."""
        wanted = {self.canonical_genre(g) for g in genres} if genres else None
        excluded = exclude_ids or set()
        results: list[dict] = []
        for movie in self._catalogue:
            if movie["movie_id"] in excluded:
                continue
            if wanted and not wanted.intersection(movie["genres"]):
                continue
            results.append(movie)
            if len(results) >= n:
                break
        return results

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

    def profile_ratings(
        self,
        user_id: int | None = None,
        ratings: list[tuple[int, float]] | None = None,
    ) -> dict[int, float]:
        """Everything the person has rated: {movie_id: rating} (US2.3, AC3).

        MovieLens history of the demo user first, then the ratings saved in the app:
        a saved rating replaces the MovieLens one for the same movie.
        """
        profile: dict[int, float] = {}
        if user_id is not None:
            profile.update(latest_ratings(self._history(user_id)))
        profile.update(latest_ratings(ratings or []))
        return profile

    def recommend(
        self,
        user_id: int | None = None,
        genre: str | None = None,
        n: int = 5,
        mood: str | None = None,
        ratings: list[tuple[int, float]] | None = None,
    ) -> list[dict]:
        """Top-n movies, ordered by score.

        Personal (model with a movie-to-movie matrix, US2.3):
            The movies are scored from what the person has rated: the MovieLens history
            of a demo user (`user_id`) plus the saved `ratings`, or only the `ratings`
            of a signed-in / new user. Ratings >= the liked threshold count; rated
            movies are never recommended.

        Known user + personalized model without a matrix:
            Candidate movies are scored by model.predict(user_id × movie_id pairs).

        Guest, nothing liked yet, OR baseline model:
            Falls back to the pre-computed popularity ranking (by genre or mood).
        """
        if user_id is not None and user_id not in self._rated:
            raise UserNotFoundError(user_id)

        profile = self.profile_ratings(user_id, ratings)
        rated = set(profile)
        if user_id is not None:
            rated |= self._rated.get(user_id, frozenset())

        # Apply genre / mood filter and exclude already-rated movies
        filtered = [
            item for item in self._filter_items(genre, mood)
            if item["movie_id"] not in rated
        ]

        picked = None
        rec_source = "popular"
        if self._item_matrix is not None:
            # --- Personal path (US2.3): score the candidates from the rated movies ---
            top = self._item_matrix.recommend_from_ratings(
                profile.items(),
                n=n,
                liked_threshold=self._liked_threshold,
                allowed_movie_ids=[item["movie_id"] for item in filtered],
            )
            if top:
                by_id = {item["movie_id"]: item for item in filtered}
                picked = [{**by_id[movie_id], "score": score} for movie_id, score in top]
                rec_source = "personal"
                # "Because you liked X" (AC4): the rated movie that added most to each score
                reasons = self._item_matrix.explain(
                    profile.items(), [movie_id for movie_id, _ in top], self._liked_threshold
                )
                for item in picked:
                    reason = reasons.get(item["movie_id"])
                    item["because"] = (
                        {"movie_id": reason[0], "title": self._title_by_id.get(reason[0], "Unknown title")}
                        if reason
                        else None
                    )
        elif user_id is not None and self._predict is not None:
            # --- Known user + model without a matrix: score every candidate pair ---
            picked = self._score_for_user(user_id, filtered)[:n]
            rec_source = "personal"
        if picked is None:
            # --- Popularity fallback: baseline, guest, or nothing liked yet ---
            # filtered is already sorted by popularity score
            picked = filtered[:n]

        return [
            {
                "rank": i + 1,
                "because": None,
                **item,
                "poster_url": self._poster_by_id.get(item["movie_id"]),
                "source": rec_source,
            }
            for i, item in enumerate(picked)
        ]


    def similar_movies(self, movie_id: int, n: int = 10) -> dict:
        """The movies closest to `movie_id` in the model, best first (US2.3, AC5).

        source "model": from the movie-to-movie matrix of the model in use (similarity =
        weight in both directions). source "popular": the model has no matrix (baseline) or
        does not know the movie, so the most popular movies that share a genre are returned
        and the movie page is never empty. Raises MovieNotFoundError for an unknown movie.
        """
        movie = self._movie_by_id.get(movie_id)
        if movie is None:
            raise MovieNotFoundError(movie_id)

        scored: list[tuple[int, float]] = []
        source = "popular"
        if self._item_matrix is not None and movie_id in self._item_matrix.movie_to_idx:
            # a few more than n, in case a movie of the model is not in the catalogue
            close = self._item_matrix.similar_movies(movie_id, n=n + 20)
            scored = [(m, s) for m, s in close if m in self._movie_by_id][:n]
            if scored:
                source = "model"
        if not scored:
            wanted = set(movie["genres"])
            scored = [
                (item["movie_id"], item["score"])
                for item in self._items
                if item["movie_id"] != movie_id and wanted.intersection(item["genres"])
            ][:n]

        similar = []
        for rank, (other_id, score) in enumerate(scored, start=1):
            other = self._movie_by_id.get(other_id, {})
            similar.append(
                {
                    "rank": rank,
                    "movie_id": other_id,
                    "title": other.get("title", "Unknown title"),
                    "year": other.get("year"),
                    "genres": other.get("genres", []),
                    "poster_url": other.get("poster_url"),
                    "mean_rating": other.get("mean_rating"),
                    "score": float(score),
                }
            )
        return {
            "movie_id": movie_id,
            "title": movie["title"],
            "source": source,
            "model_name": str(self.model_info.get("name", "")),
            "model_version": str(self.model_info.get("version", "")),
            "similar": similar,
        }


_YEAR = re.compile(r"\((\d{4})\)\s*$")


def _sort(movies: list[dict], order: str, min_ratings: int) -> list[dict]:
    """Sort the catalogue. The sort is stable: ties keep the most rated first."""
    if order == "best_rated":
        # Movies with enough ratings first, so a single 5-star rating does not win
        return sorted(movies, key=lambda m: (m["n_ratings"] < min_ratings, -(m["mean_rating"] or 0)))
    if order == "newest":
        return sorted(movies, key=lambda m: (m["year"] is None, -(m["year"] or 0)))
    if order == "oldest":
        return sorted(movies, key=lambda m: (m["year"] is None, m["year"] or 0))
    return movies  # most_rated: the catalogue is already in this order


RATING_VALUES = tuple(step / 2 for step in range(1, 11))  # 0.5, 1.0, ... 5.0


def _rating_histograms(ratings_df: pd.DataFrame) -> dict[int, list[int]]:
    """For every movie, how many ratings of each value 0.5 ... 5.0 (10 counts).

    One vectorised pass (32M ratings in a few seconds). Values off the half-star grid
    are left out.
    """
    if ratings_df.empty:
        return {}
    steps = np.rint(ratings_df["rating"].to_numpy(dtype=float) * 2).astype(np.int64)
    on_grid = (steps >= 1) & (steps <= 10)
    movie_ids = ratings_df["movie_id"].to_numpy(dtype=np.int64)[on_grid]
    keys = movie_ids * 16 + steps[on_grid]
    counts = pd.Series(keys).value_counts(sort=False)
    histograms: dict[int, list[int]] = {}
    for key, count in zip(counts.index.to_numpy(), counts.to_numpy()):
        movie_id, step = divmod(int(key), 16)
        histograms.setdefault(movie_id, [0] * len(RATING_VALUES))[step - 1] = int(count)
    return histograms


def _or_none(value):
    """Empty values of the movie details (NaN / NA) become None (null in the answer)."""
    return None if pd.isna(value) else value


def _build_catalogue(
    movies_df: pd.DataFrame, ratings_df: pd.DataFrame, details: pd.DataFrame | None = None
) -> list[dict]:
    """Every movie with its year, genres, number of ratings, average rating and details.

    Ordered by number of ratings (most rated first), then by movie_id.
    Movies without ratings have n_ratings 0 and mean_rating None.
    Details (poster_url, director, overview, runtime_min) are None when unknown.
    """
    stats = ratings_df.groupby("movie_id")["rating"].agg(["count", "mean"])
    table = movies_df.merge(stats, left_on="movie_id", right_index=True, how="left")
    if details is None:
        details = pd.DataFrame(columns=["movie_id", "poster_url", "director", "overview", "runtime_min"])
    table = table.merge(details, on="movie_id", how="left")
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
                "poster_url": _or_none(row.poster_url),
                "director": _or_none(row.director),
                "overview": _or_none(row.overview),
                "runtime_min": int(row.runtime_min) if pd.notna(row.runtime_min) else None,
            }
        )
    return catalogue
