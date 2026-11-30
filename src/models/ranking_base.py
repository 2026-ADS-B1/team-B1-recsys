"""Shared base for top-N ranking recommenders trained on implicit feedback (US2.2 Task4).

The SVD model of US2.2 predicts *ratings* (minimises RMSE). The models built on this
base learn to *rank*: which movies a user is likely to watch and like next. That is
what Precision@K, Recall@K and NDCG@K measure.

How a ranking model sees the data:
    - Every (user, movie) pair in the training data becomes a 1 in a sparse
      user x movie matrix X ("the user interacted with this movie").
    - Optionally, only ratings >= `implicit_min_rating` count as interactions
      (e.g. 4.0 = "only movies the user liked").

The base class keeps the id <-> index mapping, the matrix X and the per-user "seen"
movies, and implements the interface used by the rest of the project
(BaseRecommenderModel: fit / predict / predict_batch / recommend), plus a fast
`recommend_batch` used by the evaluation (US2.2 Task5).

GPU: with `device="cuda"` (or "auto" when a GPU is available) scoring, masking of
seen movies and top-K selection run on the GPU with PyTorch. With MovieLens 32M
(200k users x 32k movies) this is what makes evaluating every user feasible.
The trained model is always stored on the CPU (NumPy / SciPy), so it can be
pickled to MLflow and loaded on any machine.

Subclasses implement:
    _fit_matrix(X)               -> learn the model from the binary matrix X
    _score_users(user_idx)       -> NumPy scores (n x n_items), CPU path
    _score_users_torch(user_idx) -> torch scores on self.device (optional, GPU path)

`predict()` returns a *ranking score*, not a 1-5 rating: RMSE / MAE are not
meaningful for these models and are not reported for them.
"""
from __future__ import annotations

from abc import abstractmethod
from typing import Any, Dict, Iterable, List, Optional

import numpy as np
import pandas as pd
import scipy.sparse as sp

from src.models.reference import BaseRecommenderModel

REC_COLUMNS = ["rank", "movie_id", "score"]


def resolve_device(device: Optional[str] = "auto") -> str:
    """'auto' -> 'cuda' if PyTorch sees a GPU, else 'cpu'. Other values pass through."""
    if device in (None, "auto"):
        try:
            import torch

            return "cuda" if torch.cuda.is_available() else "cpu"
        except ImportError:
            return "cpu"
    return str(device)


def index_ids(values: np.ndarray, sorted_ids: np.ndarray) -> np.ndarray:
    """Positions of `values` in the sorted id array (all values must be present)."""
    pos = np.searchsorted(sorted_ids, values)
    return pos.astype(np.int64)


class RankingRecommenderModel(BaseRecommenderModel):
    """Base class for implicit-feedback top-N recommenders."""

    #: Short name used in reports and MLflow runs (overridden by subclasses).
    name: str = "ranking-model"

    def __init__(self, implicit_min_rating: Optional[float] = None, device: Optional[str] = "cpu") -> None:
        self.implicit_min_rating = (
            None if implicit_min_rating is None else float(implicit_min_rating)
        )
        self.device = resolve_device(device)
        self.user_ids: np.ndarray = np.array([], dtype=np.int64)   # sorted
        self.idx_to_movie: np.ndarray = np.array([], dtype=np.int64)  # sorted
        self.X: Optional[sp.csr_matrix] = None
        self._seen: Optional[sp.csr_matrix] = None
        self.popularity: Optional[np.ndarray] = None  # fallback for unknown users
        self._cache: Dict[str, Any] = {}  # device tensors, never pickled

    # ---------------------------------------------------------------- mapping
    @property
    def user_to_idx(self) -> Dict[int, int]:
        return {int(u): i for i, u in enumerate(self.user_ids)}

    @property
    def movie_to_idx(self) -> Dict[int, int]:
        return {int(m): i for i, m in enumerate(self.idx_to_movie)}

    def _user_index(self, user_ids: np.ndarray) -> np.ndarray:
        """Index of each user, -1 if unknown."""
        user_ids = np.asarray(user_ids, dtype=np.int64)
        pos = np.searchsorted(self.user_ids, user_ids)
        pos = np.clip(pos, 0, max(len(self.user_ids) - 1, 0))
        known = (len(self.user_ids) > 0) & (self.user_ids[pos] == user_ids)
        return np.where(known, pos, -1)

    def _movie_index(self, movie_ids: np.ndarray) -> np.ndarray:
        movie_ids = np.asarray(movie_ids, dtype=np.int64)
        pos = np.searchsorted(self.idx_to_movie, movie_ids)
        pos = np.clip(pos, 0, max(len(self.idx_to_movie) - 1, 0))
        known = (len(self.idx_to_movie) > 0) & (self.idx_to_movie[pos] == movie_ids)
        return np.where(known, pos, -1)

    # ---------------------------------------------------------------- fitting
    def build_matrix(self, train_df: pd.DataFrame) -> sp.csr_matrix:
        """Build the binary user x movie matrix X, the "seen" matrix and the id maps."""
        if train_df is None or train_df.empty:
            raise ValueError("train_df cannot be empty or None")
        missing = {"user_id", "movie_id"} - set(train_df.columns)
        if missing:
            raise ValueError(f"train_df missing required columns: {sorted(missing)}")

        users = train_df["user_id"].to_numpy(dtype=np.int64)
        movies = train_df["movie_id"].to_numpy(dtype=np.int64)
        # Users / movies are indexed over the FULL training data, so a user whose
        # ratings are all below the threshold is still "known" (with an empty row).
        self.user_ids = np.unique(users)
        self.idx_to_movie = np.unique(movies)
        rows = index_ids(users, self.user_ids)
        cols = index_ids(movies, self.idx_to_movie)
        shape = (len(self.user_ids), len(self.idx_to_movie))

        # "Seen" uses every training rating, liked or not: never recommend a movie
        # the user has already rated.
        seen = sp.csr_matrix((np.ones(len(rows), dtype=bool), (rows, cols)), shape=shape)
        seen.sum_duplicates()
        seen.data[:] = True
        self._seen = seen

        if self.implicit_min_rating is not None:
            if "rating" not in train_df.columns:
                raise ValueError("implicit_min_rating needs a 'rating' column")
            keep = train_df["rating"].to_numpy() >= self.implicit_min_rating
            if not keep.any():
                raise ValueError(f"No interactions left with rating >= {self.implicit_min_rating}")
            rows, cols = rows[keep], cols[keep]
        X = sp.csr_matrix((np.ones(len(rows), dtype=np.float32), (rows, cols)), shape=shape)
        X.sum_duplicates()
        X.data[:] = 1.0
        self.popularity = np.asarray(X.sum(axis=0)).ravel().astype(np.float64)
        self._cache = {}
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
        """Dense NumPy scores (len(user_idx) x n_items) for known user indices."""

    def _score_users_torch(self, user_idx):  # pragma: no cover - overridden on GPU models
        import torch

        return torch.as_tensor(self._score_users(user_idx.cpu().numpy()), device=self.device)

    # ---------------------------------------------------------------- scoring
    def _check_fitted(self) -> None:
        # `_seen` exists after every fit; X may be dropped by models that do not need
        # it for scoring (BPR), so it is not used as the "fitted" signal.
        if self._seen is None:
            raise RuntimeError("Model must be fitted before scoring")

    def _scores_for(self, user_ids: Iterable[int]) -> np.ndarray:
        """NumPy scores for any users; unknown users get the popularity ranking."""
        self._check_fitted()
        uidx = self._user_index(np.fromiter((int(u) for u in user_ids), dtype=np.int64))
        out = np.empty((len(uidx), len(self.idx_to_movie)), dtype=np.float64)
        known = uidx >= 0
        if known.any():
            out[known] = self._score_users(uidx[known])
        if (~known).any():
            out[~known] = self.popularity
        return out

    def predict(self, user_id: int, movie_id: int) -> float:
        """Ranking score of one (user, movie) pair (higher = recommend first).

        Not a 1-5 rating. Movies not seen in training get 0.0.
        """
        m_idx = self._movie_index(np.array([movie_id]))[0]
        if m_idx < 0:
            return 0.0
        return float(self._scores_for([user_id])[0, m_idx])

    def predict_batch(self, test_df: pd.DataFrame) -> np.ndarray:
        """Ranking scores for a batch of (user_id, movie_id) rows."""
        if test_df is None or test_df.empty:
            return np.array([])
        self._check_fitted()
        users = test_df["user_id"].to_numpy(dtype=np.int64)
        m_idx = self._movie_index(test_df["movie_id"].to_numpy(dtype=np.int64))
        out = np.zeros(len(test_df), dtype=np.float64)
        uniq, inverse = np.unique(users, return_inverse=True)
        for start in range(0, len(uniq), 1024):
            chunk = np.arange(start, min(start + 1024, len(uniq)))
            scores = self._scores_for(uniq[chunk])
            rows = np.flatnonzero(np.isin(inverse, chunk))
            valid = rows[m_idx[rows] >= 0]
            out[valid] = scores[inverse[valid] - start, m_idx[valid]]
        return out

    def _seen_rows(self, uidx: np.ndarray):
        """(row positions, movie indices) of the seen movies of known users in uidx."""
        known = np.flatnonzero(uidx >= 0)
        if len(known) == 0:
            return np.array([], dtype=np.int64), np.array([], dtype=np.int64)
        coo = self._seen[uidx[known]].tocoo()
        return known[coo.row], coo.col.astype(np.int64)

    def recommend_batch(
        self,
        user_ids: Iterable[int],
        n: int = 10,
        exclude_seen: bool = True,
        batch_size: int = 2048,
    ) -> Dict[int, List[int]]:
        """Top-N movie ids for many users at once (fast path for evaluation)."""
        self._check_fitted()
        user_ids = np.fromiter((int(u) for u in user_ids), dtype=np.int64)
        n_take = min(n, len(self.idx_to_movie))
        use_torch = self.device != "cpu"
        result: Dict[int, List[int]] = {}
        for start in range(0, len(user_ids), batch_size):
            chunk = user_ids[start : start + batch_size]
            uidx = self._user_index(chunk)
            if use_torch:
                top, valid = self._topk_torch(uidx, n_take, exclude_seen)
            else:
                top, valid = self._topk_numpy(chunk, uidx, n_take, exclude_seen)
            for row, uid in enumerate(chunk):
                result[int(uid)] = self.idx_to_movie[top[row][valid[row]]].tolist()
        return result

    def _topk_numpy(self, chunk, uidx, n_take, exclude_seen):
        scores = self._scores_for(chunk)
        if exclude_seen:
            r, c = self._seen_rows(uidx)
            scores[r, c] = -np.inf
        top = np.argpartition(-scores, n_take - 1, axis=1)[:, :n_take]
        top_scores = np.take_along_axis(scores, top, axis=1)
        order = np.lexsort((top, -top_scores), axis=1)  # score desc, then movie index asc
        top = np.take_along_axis(top, order, axis=1)
        return top, np.isfinite(np.take_along_axis(top_scores, order, axis=1))

    def _topk_torch(self, uidx, n_take, exclude_seen):
        import torch

        known = uidx >= 0
        scores = torch.empty((len(uidx), len(self.idx_to_movie)), dtype=torch.float32, device=self.device)
        if known.any():
            idx_t = torch.as_tensor(uidx[known], device=self.device)
            scores[torch.as_tensor(np.flatnonzero(known), device=self.device)] = (
                self._score_users_torch(idx_t).to(torch.float32)
            )
        if (~known).any():
            pop = torch.as_tensor(self.popularity, dtype=torch.float32, device=self.device)
            scores[torch.as_tensor(np.flatnonzero(~known), device=self.device)] = pop
        if exclude_seen:
            r, c = self._seen_rows(uidx)
            scores[torch.as_tensor(r, device=self.device), torch.as_tensor(c, device=self.device)] = -float("inf")
        # Ties are broken by movie index (deterministic): sort a stable key.
        top_scores, top = torch.topk(scores, n_take, dim=1, sorted=True)
        top_np = top.cpu().numpy()
        ts_np = top_scores.cpu().numpy()
        order = np.lexsort((top_np, -ts_np), axis=1)
        top_np = np.take_along_axis(top_np, order, axis=1)
        return top_np, np.isfinite(np.take_along_axis(ts_np, order, axis=1))

    def recommend(
        self,
        user_id: int,
        n: int = 5,
        exclude_seen: bool = True,
    ) -> pd.DataFrame:
        """Top-N recommendations for one user: DataFrame [rank, movie_id, score]."""
        self._check_fitted()
        scores = self._scores_for([user_id])[0]
        if exclude_seen:
            uidx = self._user_index(np.array([user_id]))
            _, seen = self._seen_rows(uidx)
            scores = scores.copy()
            scores[seen] = -np.inf
        n_take = min(n, int(np.isfinite(scores).sum()))
        if n_take <= 0:
            return pd.DataFrame(columns=REC_COLUMNS)
        top = np.argpartition(-scores, n_take - 1)[:n_take]
        top = top[np.lexsort((top, -scores[top]))]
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
        truth = ground_truth(val_df)
        recs = self.recommend_batch(list(truth), n=k, exclude_seen=True)
        scores = [compute_ndcg_at_k(recs[uid], gt, k=k, threshold=threshold) for uid, gt in truth.items()]
        return float(np.mean(scores)) if scores else 0.0

    def get_params(self) -> Dict[str, object]:
        """Hyperparameters of the model (logged to reports and MLflow)."""
        return {"implicit_min_rating": self.implicit_min_rating}

    # ------------------------------------------------------------ persistence
    def __getstate__(self):
        state = self.__dict__.copy()
        state["_cache"] = {}  # device tensors are rebuilt on demand
        state["device"] = "cpu"
        return state

    def to(self, device: Optional[str]) -> "RankingRecommenderModel":
        """Move scoring to another device ('cpu', 'cuda', 'auto')."""
        self.device = resolve_device(device)
        self._cache = {}
        return self


def ground_truth(df: pd.DataFrame) -> Dict[int, Dict[int, float]]:
    """{user_id: {movie_id: rating}} built in one pass (fast for 32M ratings)."""
    d = df[["user_id", "movie_id", "rating"]].sort_values("user_id", kind="stable")
    users = d["user_id"].to_numpy(dtype=np.int64)
    movies = d["movie_id"].to_numpy(dtype=np.int64)
    ratings = d["rating"].to_numpy(dtype=np.float64)
    bounds = np.flatnonzero(np.diff(users)) + 1
    starts = np.r_[0, bounds]
    ends = np.r_[bounds, len(users)]
    return {
        int(users[s]): dict(zip(movies[s:e].tolist(), ratings[s:e].tolist()))
        for s, e in zip(starts, ends)
    }
