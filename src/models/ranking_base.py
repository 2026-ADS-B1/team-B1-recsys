"""Shared base for top-N ranking recommenders trained on implicit feedback (US2.2 t1).

The SVD model of US2.2 predicts *ratings* (minimises RMSE). The models built on this
base learn to *rank*: which movies a user is likely to watch and like next. That is
what Precision@K, Recall@K and NDCG@K measure.

How a ranking model sees the data:
    - Every (user, movie) pair in the training data becomes a 1 in a sparse
      user x movie matrix X ("the user interacted with this movie").
    - Optionally, only ratings >= `implicit_min_rating` count as interactions
      (e.g. 4.0 = "only movies the user liked").

The base class keeps the id <-> index mapping, the matrix X and the per-user "seen"
items, and implements the interface used by the rest of the project
(BaseRecommenderModel: fit / predict / predict_batch / recommend), plus a fast
`recommend_batch` used by the evaluation of US2.2 t2.

Subclasses only implement:
    _fit_matrix(X)            -> learn the model from the binary matrix X
    _score_users(user_idx)    -> scores (n_users_in_batch x n_items) for known users

`predict()` returns a *ranking score*, not a 1-5 rating: RMSE / MAE are not
meaningful for these models and the evaluation reports them as not applicable.
"""
from __future__ import annotations

from abc import abstractmethod
from typing import Dict, Iterable, List, Optional

import numpy as np
import pandas as pd
import scipy.sparse as sp

from src.models.reference import BaseRecommenderModel

REC_COLUMNS = ["rank", "movie_id", "score"]


class RankingRecommenderModel(BaseRecommenderModel):
    """Base class for implicit-feedback top-N recommenders."""

    #: Short name used in reports and MLflow runs (overridden by subclasses).
    name: str = "ranking-model"

    def __init__(self, implicit_min_rating: Optional[float] = None) -> None:
        self.implicit_min_rating = (
            None if implicit_min_rating is None else float(implicit_min_rating)
        )
        self.user_to_idx: Dict[int, int] = {}
        self.movie_to_idx: Dict[int, int] = {}
        self.idx_to_movie: np.ndarray = np.array([], dtype=np.int64)
        self.X: Optional[sp.csr_matrix] = None
        self.popularity: Optional[np.ndarray] = None  # fallback for unknown users

    # ------------------------------------------------------------------ fitting
    def build_matrix(self, train_df: pd.DataFrame) -> sp.csr_matrix:
        """Build the binary user x movie matrix and the id mappings."""
        if train_df is None or train_df.empty:
            raise ValueError("train_df cannot be empty or None")
        missing = {"user_id", "movie_id"} - set(train_df.columns)
        if missing:
            raise ValueError(f"train_df missing required columns: {sorted(missing)}")

        df = train_df
        if self.implicit_min_rating is not None:
            if "rating" not in df.columns:
                raise ValueError("implicit_min_rating needs a 'rating' column")
            df = df[df["rating"] >= self.implicit_min_rating]
            if df.empty:
                raise ValueError(
                    f"No interactions left with rating >= {self.implicit_min_rating}"
                )

        # Users / movies are indexed over the FULL training data, so a user whose
        # ratings are all below the threshold is still "known" (with an empty row).
        users = np.sort(train_df["user_id"].unique())
        movies = np.sort(train_df["movie_id"].unique())
        self.user_to_idx = {int(u): i for i, u in enumerate(users)}
        self.movie_to_idx = {int(m): i for i, m in enumerate(movies)}
        self.idx_to_movie = movies.astype(np.int64)

        rows = df["user_id"].map(self.user_to_idx).to_numpy()
        cols = df["movie_id"].map(self.movie_to_idx).to_numpy()
        X = sp.csr_matrix(
            (np.ones(len(df), dtype=np.float32), (rows, cols)),
            shape=(len(users), len(movies)),
        )
        X.data[:] = 1.0  # duplicates collapse to a single interaction
        X.sum_duplicates()
        X.data[:] = 1.0

        # "Seen" items use every training rating, liked or not: never recommend
        # a movie the user has already rated.
        all_rows = train_df["user_id"].map(self.user_to_idx).to_numpy()
        all_cols = train_df["movie_id"].map(self.movie_to_idx).to_numpy()
        self._seen = sp.csr_matrix(
            (np.ones(len(train_df), dtype=bool), (all_rows, all_cols)),
            shape=(len(users), len(movies)),
        )
        self.popularity = np.asarray(X.sum(axis=0)).ravel().astype(np.float64)
        return X

    def fit(self, train_df: pd.DataFrame, **kwargs) -> "RankingRecommenderModel":
        """Fit the model on a ratings DataFrame (user_id, movie_id[, rating])."""
        self.X = self.build_matrix(train_df)
        self._fit_matrix(self.X, **kwargs)
        return self

    @abstractmethod
    def _fit_matrix(self, X: sp.csr_matrix, **kwargs) -> None:
        """Learn the model parameters from the binary interaction matrix."""

    @abstractmethod
    def _score_users(self, user_idx: np.ndarray) -> np.ndarray:
        """Return dense scores (len(user_idx) x n_items) for known user indices."""

    # ----------------------------------------------------------------- scoring
    def _check_fitted(self) -> None:
        if self.X is None:
            raise RuntimeError("Model must be fitted before scoring")

    def _scores_for(self, user_ids: Iterable[int]) -> np.ndarray:
        """Scores for any users; unknown users get the popularity ranking."""
        self._check_fitted()
        user_ids = [int(u) for u in user_ids]
        out = np.empty((len(user_ids), len(self.idx_to_movie)), dtype=np.float64)
        known_pos = [p for p, u in enumerate(user_ids) if u in self.user_to_idx]
        unknown_pos = [p for p, u in enumerate(user_ids) if u not in self.user_to_idx]
        if known_pos:
            idx = np.array([self.user_to_idx[user_ids[p]] for p in known_pos])
            out[known_pos] = self._score_users(idx)
        if unknown_pos:
            out[unknown_pos] = self.popularity
        return out

    def predict(self, user_id: int, movie_id: int) -> float:
        """Ranking score of one (user, movie) pair (higher = recommend first).

        Not a 1-5 rating. Movies not seen in training get 0.0.
        """
        m_idx = self.movie_to_idx.get(int(movie_id))
        if m_idx is None:
            return 0.0
        return float(self._scores_for([user_id])[0, m_idx])

    def predict_batch(self, test_df: pd.DataFrame) -> np.ndarray:
        """Ranking scores for a batch of (user_id, movie_id) rows."""
        if test_df is None or test_df.empty:
            return np.array([])
        self._check_fitted()
        out = np.zeros(len(test_df), dtype=np.float64)
        users = test_df["user_id"].to_numpy()
        movies = test_df["movie_id"].to_numpy()
        for uid in np.unique(users):
            pos = np.flatnonzero(users == uid)
            scores = self._scores_for([uid])[0]
            for p in pos:
                m_idx = self.movie_to_idx.get(int(movies[p]))
                out[p] = scores[m_idx] if m_idx is not None else 0.0
        return out

    def recommend_batch(
        self,
        user_ids: Iterable[int],
        n: int = 10,
        exclude_seen: bool = True,
        batch_size: int = 1024,
    ) -> Dict[int, List[int]]:
        """Top-N movie ids for many users at once (fast path for evaluation)."""
        self._check_fitted()
        user_ids = [int(u) for u in user_ids]
        result: Dict[int, List[int]] = {}
        n_items = len(self.idx_to_movie)
        n_take = min(n, n_items)
        for start in range(0, len(user_ids), batch_size):
            chunk = user_ids[start : start + batch_size]
            scores = self._scores_for(chunk)
            if exclude_seen:
                for row, uid in enumerate(chunk):
                    u_idx = self.user_to_idx.get(uid)
                    if u_idx is not None:
                        seen = self._seen.indices[
                            self._seen.indptr[u_idx] : self._seen.indptr[u_idx + 1]
                        ]
                        scores[row, seen] = -np.inf
            top = np.argpartition(-scores, n_take - 1, axis=1)[:, :n_take]
            top_scores = np.take_along_axis(scores, top, axis=1)
            order = np.argsort(-top_scores, axis=1, kind="stable")
            top = np.take_along_axis(top, order, axis=1)
            top_scores = np.take_along_axis(top_scores, order, axis=1)
            for row, uid in enumerate(chunk):
                valid = np.isfinite(top_scores[row])
                result[uid] = self.idx_to_movie[top[row][valid]].tolist()
        return result

    def recommend(
        self,
        user_id: int,
        n: int = 5,
        exclude_seen: bool = True,
    ) -> pd.DataFrame:
        """Top-N recommendations for one user: DataFrame [rank, movie_id, score]."""
        self._check_fitted()
        scores = self._scores_for([user_id])[0]
        if exclude_seen and int(user_id) in self.user_to_idx:
            u_idx = self.user_to_idx[int(user_id)]
            seen = self._seen.indices[self._seen.indptr[u_idx] : self._seen.indptr[u_idx + 1]]
            scores = scores.copy()
            scores[seen] = -np.inf
        n_take = min(n, int(np.isfinite(scores).sum()))
        if n_take <= 0:
            return pd.DataFrame(columns=REC_COLUMNS)
        top = np.argpartition(-scores, n_take - 1)[:n_take]
        top = top[np.argsort(-scores[top], kind="stable")]
        return pd.DataFrame(
            {
                "rank": np.arange(1, n_take + 1),
                "movie_id": self.idx_to_movie[top],
                "score": np.round(scores[top], 6),
            }
        )

    def validation_ndcg(self, val_df: pd.DataFrame, k: int = 10, threshold: float = 4.0) -> float:
        """Mean NDCG@k over all users of `val_df` (same formula as src/models/metrics.py).

        Used for early stopping / tuning. Movies already seen in training are excluded.
        """
        from src.models.metrics import compute_ndcg_at_k

        if val_df is None or val_df.empty:
            return 0.0
        truth = val_df.groupby("user_id")[["movie_id", "rating"]].apply(
            lambda g: dict(zip(g["movie_id"].astype(int), g["rating"].astype(float)))
        )
        recs = self.recommend_batch(truth.index.tolist(), n=k, exclude_seen=True)
        scores = [
            compute_ndcg_at_k(recs[int(uid)], gt, k=k, threshold=threshold)
            for uid, gt in truth.items()
        ]
        return float(np.mean(scores)) if scores else 0.0

    def get_params(self) -> Dict[str, object]:
        """Hyperparameters of the model (logged to reports and MLflow)."""
        return {"implicit_min_rating": self.implicit_min_rating}
