"""Recommend from a list of rated movies with the model's movie-to-movie matrix (US2.3).

The champion (EASE, US2.2) is a movie-to-movie matrix B: B[i, j] is how much liking
movie i adds to the score of movie j. A user is only the list of movies they liked, so
the model can score ANY list of ratings, not just the users seen in training:

    score(j) = sum of B[i, j] over the liked movies i

No retraining and no user id are needed: new users, saved ratings and demo users all
go through the same function.

Rules (US2.3):
    AC1  Scores come from a list of (movie_id, rating) pairs.
    AC2  Only ratings >= the "liked" threshold count (params.yaml ->
         models.ease.implicit_min_rating, 4.0, the same as in training). Movies that
         were rated, liked or not, get no score and are never recommended.
    AC4  Each recommendation says why: the liked movie that added most to its score
         ("Because you liked X"), see ItemMatrix.explain.
    AC5  Similar movies: the movies closest to a given one in the matrix, best first
         (ItemMatrix.similar_movies).
    AC6  The same ratings and the same matrix give the same movies in the same order
         on any computer: the sum is done in float64 over the liked movies in a fixed
         order, and equal scores are ordered by the position of the movie in the model.

This module needs only numpy and scipy (and PyYAML to read the threshold), so the
online service can use it with the precomputed files, without mlflow or torch.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple, Union

import numpy as np
import scipy.sparse as sp

DEFAULT_LIKED_THRESHOLD = 4.0

Rating = Tuple[int, float]


def liked_threshold_from_params(params_path: Union[str, Path] = "params.yaml") -> float:
    """The "liked" threshold of params.yaml (models.ease.implicit_min_rating).

    It is the threshold the champion was trained with. Missing file or value -> 4.0.
    """
    import yaml

    path = Path(params_path)
    if not path.exists():
        return DEFAULT_LIKED_THRESHOLD
    with open(path, "r", encoding="utf-8") as f:
        cfg = yaml.safe_load(f) or {}
    value = ((cfg.get("models") or {}).get("ease") or {}).get("implicit_min_rating")
    return DEFAULT_LIKED_THRESHOLD if value is None else float(value)


def latest_ratings(ratings: Iterable[Rating]) -> Dict[int, float]:
    """{movie_id: rating}. A movie rated more than once keeps its last rating."""
    out: Dict[int, float] = {}
    for movie_id, rating in ratings:
        out[int(movie_id)] = float(rating)
    return out


@dataclass
class ItemMatrix:
    """The movie-to-movie matrix of the model and the movie of each row/column."""

    B: sp.csr_matrix
    idx_to_movie: np.ndarray
    movie_to_idx: Dict[int, int] = field(default_factory=dict, repr=False)

    def __post_init__(self) -> None:
        self.B = sp.csr_matrix(self.B)
        self.idx_to_movie = np.asarray(self.idx_to_movie, dtype=np.int64)
        if self.B.shape[0] != self.B.shape[1] or self.B.shape[0] != len(self.idx_to_movie):
            raise ValueError(
                f"Matrix {self.B.shape} does not match the {len(self.idx_to_movie)} movies of the model."
            )
        if not self.movie_to_idx:
            self.movie_to_idx = {int(m): i for i, m in enumerate(self.idx_to_movie)}

    # ------------------------------------------------------------ constructors
    @classmethod
    def from_model(cls, model: Any) -> "ItemMatrix":
        """From a fitted EASE model (or any model with a matrix `B` and `idx_to_movie`).

        Reads the stored attributes, so it also works with a model unpickled from
        MLflow that was saved before this module existed: no retraining.
        """
        raw = getattr(model, "_B", None)
        if raw is None:
            raw = getattr(model, "B", None)
        idx_to_movie = getattr(model, "idx_to_movie", None)
        if raw is None or idx_to_movie is None or len(idx_to_movie) == 0:
            raise ValueError(
                f"{type(model).__name__} has no movie-to-movie matrix: recommendations from "
                "a list of ratings need an item-item model such as EASE."
            )
        return cls(B=sp.csr_matrix(raw, dtype=np.float32), idx_to_movie=idx_to_movie)

    @classmethod
    def from_pyfunc(cls, loaded: Any) -> "ItemMatrix":
        """From the champion loaded with mlflow.pyfunc.load_model("models:/recommender@champion")."""
        inner = loaded.unwrap_python_model() if hasattr(loaded, "unwrap_python_model") else loaded
        return cls.from_model(getattr(inner, "model", inner))

    # ----------------------------------------------------------------- scoring
    def liked_indices(self, ratings: Iterable[Rating], liked_threshold: float = DEFAULT_LIKED_THRESHOLD) -> np.ndarray:
        """Sorted positions of the movies rated >= threshold that the model knows."""
        liked = {
            self.movie_to_idx[m] for m, r in latest_ratings(ratings).items()
            if r >= liked_threshold and m in self.movie_to_idx
        }
        return np.array(sorted(liked), dtype=np.int64)

    def rated_indices(self, ratings: Iterable[Rating]) -> np.ndarray:
        """Sorted positions of every rated movie the model knows (liked or not)."""
        rated = {self.movie_to_idx[m] for m in latest_ratings(ratings) if m in self.movie_to_idx}
        return np.array(sorted(rated), dtype=np.int64)

    def score_ratings(self, ratings: Iterable[Rating], liked_threshold: float = DEFAULT_LIKED_THRESHOLD) -> np.ndarray:
        """Score of every movie of the model for this list of ratings (float64).

        Rated movies get -inf (no score: never recommended). With no liked movie the
        scores of the unrated movies are all 0: there is nothing personal to say.
        """
        ratings = list(ratings)
        liked = self.liked_indices(ratings, liked_threshold)
        if len(liked):
            scores = np.asarray(self.B[liked].astype(np.float64).sum(axis=0)).ravel()
        else:
            scores = np.zeros(self.B.shape[1], dtype=np.float64)
        scores[self.rated_indices(ratings)] = -np.inf
        return scores

    def recommend_from_ratings(
        self,
        ratings: Iterable[Rating],
        n: int = 10,
        liked_threshold: float = DEFAULT_LIKED_THRESHOLD,
        allowed_movie_ids: Optional[Iterable[int]] = None,
    ) -> List[Tuple[int, float]]:
        """Top-n (movie_id, score), best first, for a list of (movie_id, rating).

        `allowed_movie_ids` keeps only those movies (e.g. a genre). Returns [] when no
        rated movie is liked and known to the model (the caller shows the popular list).
        """
        ratings = list(ratings)
        if n <= 0 or len(self.liked_indices(ratings, liked_threshold)) == 0:
            return []
        scores = self.score_ratings(ratings, liked_threshold)
        if allowed_movie_ids is not None:
            keep = np.zeros(len(scores), dtype=bool)
            idx = [self.movie_to_idx[int(m)] for m in allowed_movie_ids if int(m) in self.movie_to_idx]
            keep[idx] = True
            scores[~keep] = -np.inf
        # Stable sort: equal scores keep the order of the model (lower position first).
        order = np.argsort(-scores, kind="stable")[:n]
        return [(int(self.idx_to_movie[i]), float(scores[i])) for i in order if np.isfinite(scores[i])]

    # ------------------------------------------------- "Because you liked X" (AC4)
    def explain(
        self,
        ratings: Iterable[Rating],
        movie_ids: Iterable[int],
        liked_threshold: float = DEFAULT_LIKED_THRESHOLD,
    ) -> Dict[int, Optional[Tuple[int, float]]]:
        """For each recommended movie, the liked movie that added most to its score.

        Returns {movie_id: (liked_movie_id, contribution)}: the score of movie j is the sum
        of B[i, j] over the liked movies i, and the reason is the i with the largest
        B[i, j]. None when no liked movie adds to it (contribution <= 0) or the model does
        not know the movie. Equal contributions: the liked movie that comes first in the model.
        """
        movie_ids = [int(m) for m in movie_ids]
        out: Dict[int, Optional[Tuple[int, float]]] = {m: None for m in movie_ids}
        liked = self.liked_indices(list(ratings), liked_threshold)
        known = [m for m in movie_ids if m in self.movie_to_idx]
        if len(liked) == 0 or not known:
            return out
        targets = [self.movie_to_idx[m] for m in known]
        # (liked movies) x (recommended movies): what each liked movie adds to each one
        contributions = self.B[liked][:, targets].toarray().astype(np.float64)
        best = contributions.argmax(axis=0)  # first maximum = lower position in the model
        for column, movie_id in enumerate(known):
            value = float(contributions[best[column], column])
            if value > 0:
                out[movie_id] = (int(self.idx_to_movie[liked[best[column]]]), value)
        return out

    # -------------------------------------------------------- similar movies (AC5)
    def similar_movies(self, movie_id: int, n: int = 10) -> List[Tuple[int, float]]:
        """The n movies closest to `movie_id` in the model, best first: (movie_id, similarity).

        B is not symmetric (what liking A adds to B is not what liking B adds to A), so the
        similarity of two movies is the sum of both weights: B[a, b] + B[b, a]. Only movies
        with a positive similarity are returned; equal values keep the order of the model.
        Raises KeyError if the model does not know the movie.
        """
        i = self.movie_to_idx[int(movie_id)]
        outgoing = np.asarray(self.B[i].toarray(), dtype=np.float64).ravel()        # B[i, :]
        incoming = np.asarray(self.B[:, i].toarray(), dtype=np.float64).ravel()     # B[:, i]
        similarity = outgoing + incoming
        similarity[i] = -np.inf  # a movie is not similar to itself
        order = np.argsort(-similarity, kind="stable")[: max(int(n), 0)]
        return [(int(self.idx_to_movie[j]), float(similarity[j])) for j in order if similarity[j] > 0]
