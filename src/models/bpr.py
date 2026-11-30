"""BPR-MF recommender (Rendle et al., 2009) — US2.2 t1.

Bayesian Personalized Ranking with matrix factorisation. Instead of predicting the
rating (like the SVD of US2.2, which minimises RMSE), it learns to put movies the
user interacted with ABOVE movies they did not:

    x_uij = P_u · (Q_i − Q_j) + b_i − b_j        i = seen movie, j = random unseen movie
    maximise  Σ ln σ(x_uij) − reg · (‖P_u‖² + ‖Q_i‖² + ‖Q_j‖² + b_i² + b_j²)

Training is mini-batch SGD written in NumPy (no extra dependency). Overfitting is
controlled with early stopping on the validation set: every `eval_every` epochs the
model computes NDCG@K on `val_df` and keeps the best weights; it stops after
`patience` checks without improvement.

score(u, ·) = P_u · Qᵀ + b
"""
from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Union

import numpy as np
import pandas as pd
import scipy.sparse as sp

from src.models.ease import _model_section
from src.models.ranking_base import RankingRecommenderModel

logger = logging.getLogger(__name__)


class BPRRecommender(RankingRecommenderModel):
    """Matrix factorisation trained with the BPR pairwise ranking loss."""

    name = "bpr-mf"

    def __init__(
        self,
        n_factors: int = 64,
        learning_rate: float = 0.05,
        reg: float = 0.001,
        epochs: int = 60,
        batch_size: int = 4096,
        random_state: int = 42,
        eval_every: int = 5,
        patience: int = 3,
        implicit_min_rating: Optional[float] = None,
        eval_k: int = 10,
        eval_threshold: float = 4.0,
    ) -> None:
        super().__init__(implicit_min_rating=implicit_min_rating)
        if n_factors <= 0 or epochs <= 0 or batch_size <= 0:
            raise ValueError("n_factors, epochs and batch_size must be > 0")
        self.n_factors = int(n_factors)
        self.learning_rate = float(learning_rate)
        self.reg = float(reg)
        self.epochs = int(epochs)
        self.batch_size = int(batch_size)
        self.random_state = int(random_state)
        self.eval_every = max(1, int(eval_every))
        self.patience = max(1, int(patience))
        self.eval_k = int(eval_k)
        self.eval_threshold = float(eval_threshold)

        self.P: Optional[np.ndarray] = None
        self.Q: Optional[np.ndarray] = None
        self.b: Optional[np.ndarray] = None
        self.loss_history: List[float] = []
        self.validation_history: List[Dict[str, float]] = []  # [{"epoch", "ndcg"}]
        self.best_epoch: int = 0

    @classmethod
    def from_config(cls, params_path: Union[str, Path] = "params.yaml") -> "BPRRecommender":
        """Create the model with `models.bpr` from params.yaml (defaults if missing)."""
        cfg = _model_section(params_path, "bpr")
        allowed = {
            "n_factors", "learning_rate", "reg", "epochs", "batch_size",
            "random_state", "eval_every", "patience", "implicit_min_rating",
        }
        return cls(**{k: v for k, v in cfg.items() if k in allowed})

    # ------------------------------------------------------------------ training
    def fit(
        self,
        train_df: pd.DataFrame,
        val_df: Optional[pd.DataFrame] = None,
        val_callback: Optional[Callable[["BPRRecommender"], float]] = None,
    ) -> "BPRRecommender":
        """Train on `train_df` with early stopping.

        The early-stopping score is `val_callback(model)` if given (higher = better),
        otherwise NDCG@K on `val_df`. Without either, it trains for all `epochs`.
        """
        self.X = self.build_matrix(train_df)
        self._fit_matrix(self.X, val_df=val_df, val_callback=val_callback)
        return self

    def _fit_matrix(
        self,
        X: sp.csr_matrix,
        val_df: Optional[pd.DataFrame] = None,
        val_callback: Optional[Callable[["BPRRecommender"], float]] = None,
        **kwargs: Any,
    ) -> None:
        rng = np.random.default_rng(self.random_state)
        n_users, n_items = X.shape
        k = self.n_factors
        self.P = rng.normal(0.0, 0.1, size=(n_users, k))
        self.Q = rng.normal(0.0, 0.1, size=(n_items, k))
        self.b = np.zeros(n_items)
        self.loss_history, self.validation_history = [], []

        coo = X.tocoo()
        pos_u = coo.row.astype(np.int64)
        pos_i = coo.col.astype(np.int64)
        n_pos = len(pos_u)
        if n_pos == 0:
            raise ValueError("No positive interactions to train on")
        # Sorted keys u * n_items + i to test "is (u, j) a positive?" quickly.
        pos_keys = np.sort(pos_u * n_items + pos_i)

        if val_callback is None and val_df is not None and not val_df.empty:
            val_callback = lambda m: m.validation_ndcg(val_df, k=self.eval_k, threshold=self.eval_threshold)  # noqa: E731
        best_ndcg, best_state, checks_without_gain = -np.inf, None, 0
        lr, reg = self.learning_rate, self.reg

        for epoch in range(1, self.epochs + 1):
            order = rng.permutation(n_pos)
            epoch_loss = 0.0
            for start in range(0, n_pos, self.batch_size):
                batch = order[start : start + self.batch_size]
                u, i = pos_u[batch], pos_i[batch]
                j = self._sample_negatives(u, n_items, pos_keys, rng)

                Pu, Qi, Qj = self.P[u], self.Q[i], self.Q[j]
                x_uij = np.einsum("bk,bk->b", Pu, Qi - Qj) + self.b[i] - self.b[j]
                # d/dx ln σ(x) = σ(−x)
                g = 1.0 / (1.0 + np.exp(np.clip(x_uij, -30, 30)))
                epoch_loss += float(np.sum(np.logaddexp(0.0, -x_uij)))

                gP = g[:, None] * (Qi - Qj) - reg * Pu
                gQi = g[:, None] * Pu - reg * Qi
                gQj = -g[:, None] * Pu - reg * Qj
                np.add.at(self.P, u, lr * gP)
                np.add.at(self.Q, i, lr * gQi)
                np.add.at(self.Q, j, lr * gQj)
                np.add.at(self.b, i, lr * (g - reg * self.b[i]))
                np.add.at(self.b, j, lr * (-g - reg * self.b[j]))

            self.loss_history.append(epoch_loss / n_pos)

            if val_callback is not None and epoch % self.eval_every == 0:
                ndcg = float(val_callback(self))
                self.validation_history.append({"epoch": epoch, "ndcg": ndcg})
                logger.info("BPR epoch %d: loss=%.4f val NDCG@%d=%.4f",
                            epoch, self.loss_history[-1], self.eval_k, ndcg)
                if ndcg > best_ndcg:
                    best_ndcg, checks_without_gain = ndcg, 0
                    best_state = (self.P.copy(), self.Q.copy(), self.b.copy(), epoch)
                else:
                    checks_without_gain += 1
                    if checks_without_gain >= self.patience:
                        logger.info("BPR early stopping at epoch %d", epoch)
                        break

        if best_state is not None:
            self.P, self.Q, self.b, self.best_epoch = best_state
        else:
            self.best_epoch = len(self.loss_history)

    @staticmethod
    def _sample_negatives(
        u: np.ndarray, n_items: int, pos_keys: np.ndarray, rng: np.random.Generator, max_tries: int = 10
    ) -> np.ndarray:
        """Uniform random items the user has NOT interacted with (rejection sampling)."""
        j = rng.integers(0, n_items, size=len(u))
        for _ in range(max_tries):
            keys = u * n_items + j
            pos = np.searchsorted(pos_keys, keys)
            pos[pos >= len(pos_keys)] = len(pos_keys) - 1
            clash = pos_keys[pos] == keys
            if not clash.any():
                break
            j[clash] = rng.integers(0, n_items, size=int(clash.sum()))
        return j

    # ------------------------------------------------------------------- scoring
    def _score_users(self, user_idx: np.ndarray) -> np.ndarray:
        if self.P is None:
            raise RuntimeError("Model must be fitted before scoring")
        return self.P[user_idx] @ self.Q.T + self.b

    def get_params(self) -> Dict[str, object]:
        return {
            "n_factors": self.n_factors,
            "learning_rate": self.learning_rate,
            "reg": self.reg,
            "epochs": self.epochs,
            "batch_size": self.batch_size,
            "random_state": self.random_state,
            "eval_every": self.eval_every,
            "patience": self.patience,
            "best_epoch": self.best_epoch,
            **super().get_params(),
        }
