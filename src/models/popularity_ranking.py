"""Popularity baseline for large-scale evaluation (US2.2 Task5).

`PopularityReferenceModel` (US2.2, src/models/reference.py) recommends with
`get_user_recommendations`, which scans the whole ratings table for every user to
remove the movies they have seen. With MovieLens 32M (28M training ratings and
200k users) that is not feasible.

`PopularityRanking` gives the SAME ranking:
    - the same Bayesian (IMDb) score and minimum number of ratings, computed by the
      team's `compute_movie_stats` (src/models/baseline.py);
    - only movies with >= min_ratings ratings can be recommended;
    - movies already rated in training are excluded;
but removes seen movies with a sparse matrix and selects the top-N in batches on
the GPU, like the other ranking models. Ties keep the order of
`compute_movie_stats`. A test checks it against PopularityReferenceModel.
"""
from __future__ import annotations

from typing import Dict, Optional

import numpy as np
import pandas as pd
import scipy.sparse as sp

from src.models.baseline import compute_movie_stats
from src.models.ranking_base import RankingRecommenderModel


class PopularityRanking(RankingRecommenderModel):
    """Same recommendations as PopularityReferenceModel, vectorised for 32M ratings."""

    name = "popularity"

    def __init__(self, min_ratings: int = 50, device: Optional[str] = "cpu") -> None:
        super().__init__(implicit_min_rating=None, device=device)
        self.min_ratings = int(min_ratings)
        self.global_mean: float = 3.0
        self.movie_scores: Dict[int, float] = {}
        self._rank_score: Optional[np.ndarray] = None

    def fit(self, train_df: pd.DataFrame, **kwargs) -> "PopularityRanking":
        self.build_matrix(train_df)
        self.X = None  # not needed: every user gets the same ranking minus seen movies
        self.global_mean = float(train_df["rating"].mean())
        ranked = compute_movie_stats(train_df, min_ratings=self.min_ratings)
        self.movie_scores = dict(zip(ranked["movie_id"].astype(int), ranked["score"].astype(float)))
        # Ranking key: position in compute_movie_stats (best first); others never shown.
        rank_score = np.full(len(self.idx_to_movie), -np.inf)
        idx = self._movie_index(ranked["movie_id"].to_numpy(dtype=np.int64))
        rank_score[idx] = np.arange(len(idx), 0, -1, dtype=np.float64)
        self._rank_score = rank_score
        self.popularity = rank_score  # unknown users get the same list
        self._cache = {}
        return self

    def _fit_matrix(self, X: sp.csr_matrix, **kwargs) -> None:  # pragma: no cover - fit() overrides
        raise NotImplementedError

    def _score_users(self, user_idx: np.ndarray) -> np.ndarray:
        return np.broadcast_to(self._rank_score, (len(user_idx), len(self._rank_score))).copy()

    def _score_users_torch(self, user_idx):
        import torch

        if "rank" not in self._cache:
            self._cache["rank"] = torch.as_tensor(self._rank_score, dtype=torch.float32, device=self.device)
        return self._cache["rank"].expand(len(user_idx), -1).clone()

    def predict(self, user_id: int, movie_id: int) -> float:
        """Bayesian popularity score of the movie (global mean if not qualified)."""
        return float(self.movie_scores.get(int(movie_id), self.global_mean))

    def predict_batch(self, test_df: pd.DataFrame) -> np.ndarray:
        if test_df is None or test_df.empty:
            return np.array([])
        return np.array([self.movie_scores.get(int(m), self.global_mean) for m in test_df["movie_id"]])

    def recommend(self, user_id: int, n: int = 5, exclude_seen: bool = True) -> pd.DataFrame:
        recs = super().recommend(user_id, n=n, exclude_seen=exclude_seen)
        recs["score"] = [self.movie_scores[int(m)] for m in recs["movie_id"]]
        return recs

    def get_params(self) -> Dict[str, object]:
        return {"min_ratings": self.min_ratings}
