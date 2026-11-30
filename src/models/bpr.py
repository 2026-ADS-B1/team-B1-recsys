"""BPR-MF recommender (Rendle et al., 2009) in PyTorch, reproducible — US2.2 Task4.

Bayesian Personalized Ranking with matrix factorisation. Instead of predicting the
rating (like the SVD of US2.2, which minimises RMSE), it learns to put movies the
user interacted with ABOVE movies they did not:

    x_uij = P_u · (Q_i − Q_j) + b_i − b_j        i = seen movie, j = random unseen movie
    loss  = −mean ln σ(x_uij) + reg · mean(‖P_u‖² + ‖Q_i‖² + ‖Q_j‖²)

Trained with mini-batch Adam on the GPU (`device="cuda"`) or CPU.

Reproducible: the same data, parameters, seed and device give bit-for-bit the same
model. Every random draw (initialisation, shuffling, negative sampling) comes from a
seeded torch.Generator and PyTorch runs in deterministic mode
(torch.use_deterministic_algorithms + CUBLAS_WORKSPACE_CONFIG). Results on a GPU and
on a CPU are not identical to each other (different floating-point kernels).

Overfitting is controlled with early stopping on the validation set: every
`eval_every` epochs it computes NDCG@K and keeps the best weights; it stops after
`patience` checks without improvement.

score(u, ·) = P_u · Qᵀ + b
"""
from __future__ import annotations

import logging
import os
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Union

# Must be set before cuBLAS is initialised to make GPU matrix products deterministic.
os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")

import numpy as np
import pandas as pd
import scipy.sparse as sp

from src.models.ease import _compute_device, _model_section
from src.models.ranking_base import RankingRecommenderModel

logger = logging.getLogger(__name__)


@contextmanager
def deterministic_torch():
    """Run PyTorch in deterministic mode inside the block (restores the old setting)."""
    import torch

    previous = torch.are_deterministic_algorithms_enabled()
    cudnn_bench = torch.backends.cudnn.benchmark
    torch.use_deterministic_algorithms(True)
    torch.backends.cudnn.benchmark = False
    try:
        yield
    finally:
        torch.use_deterministic_algorithms(previous)
        torch.backends.cudnn.benchmark = cudnn_bench


class BPRRecommender(RankingRecommenderModel):
    """Matrix factorisation trained with the BPR pairwise ranking loss."""

    name = "bpr-mf"

    def __init__(
        self,
        n_factors: int = 64,
        learning_rate: float = 0.001,
        reg: float = 1e-4,
        epochs: int = 50,
        batch_size: int = 16384,
        random_state: int = 42,
        eval_every: int = 5,
        patience: int = 3,
        implicit_min_rating: Optional[float] = None,
        init_std: float = 0.01,
        eval_k: int = 10,
        eval_threshold: float = 4.0,
        device: Optional[str] = "cpu",
    ) -> None:
        super().__init__(implicit_min_rating=implicit_min_rating, device=device)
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
        self.init_std = float(init_std)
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
            "n_factors", "learning_rate", "reg", "epochs", "batch_size", "random_state",
            "eval_every", "patience", "implicit_min_rating", "init_std",
        }
        return cls(**{k: v for k, v in cfg.items() if k in allowed}, device=_compute_device(params_path))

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
        X = self.build_matrix(train_df)
        self._fit_matrix(X, val_df=val_df, val_callback=val_callback)
        # Scoring only needs P, Q, b and the seen movies: not keeping X makes the model
        # ~120 MB smaller with MovieLens 32M (what is uploaded to MLflow).
        self.X = None
        return self

    def _fit_matrix(
        self,
        X: sp.csr_matrix,
        val_df: Optional[pd.DataFrame] = None,
        val_callback: Optional[Callable[["BPRRecommender"], float]] = None,
        **kwargs: Any,
    ) -> None:
        import torch
        import torch.nn.functional as F

        if val_callback is None and val_df is not None and not val_df.empty:
            val_callback = lambda m: m.validation_ndcg(val_df, k=self.eval_k, threshold=self.eval_threshold)  # noqa: E731

        dev = torch.device(self.device)
        n_users, n_items = X.shape
        coo = X.tocoo()
        if coo.nnz == 0:
            raise ValueError("No positive interactions to train on")

        with deterministic_torch():
            gen = torch.Generator(device=dev).manual_seed(self.random_state)
            P = (torch.randn(n_users, self.n_factors, generator=gen, device=dev) * self.init_std).requires_grad_()
            Q = (torch.randn(n_items, self.n_factors, generator=gen, device=dev) * self.init_std).requires_grad_()
            b = torch.zeros(n_items, device=dev, requires_grad=True)
            opt = torch.optim.Adam([P, Q, b], lr=self.learning_rate, foreach=False)

            pos_u = torch.as_tensor(coo.row, dtype=torch.int64, device=dev)
            pos_i = torch.as_tensor(coo.col, dtype=torch.int64, device=dev)
            pos_keys = torch.sort(pos_u * n_items + pos_i, stable=True).values
            n_pos = len(pos_u)

            self.loss_history, self.validation_history = [], []
            best_score, best_state, checks_without_gain = -float("inf"), None, 0

            for epoch in range(1, self.epochs + 1):
                order = torch.randperm(n_pos, generator=gen, device=dev)
                epoch_loss = torch.zeros((), dtype=torch.float64, device=dev)
                for start in range(0, n_pos, self.batch_size):
                    batch = order[start : start + self.batch_size]
                    u, i = pos_u[batch], pos_i[batch]
                    j = self._sample_negatives(u, n_items, pos_keys, gen)

                    Pu, Qi, Qj = P[u], Q[i], Q[j]
                    x = (Pu * (Qi - Qj)).sum(dim=1) + b[i] - b[j]
                    loss = -F.logsigmoid(x).mean() + self.reg * (
                        Pu.pow(2).sum(1) + Qi.pow(2).sum(1) + Qj.pow(2).sum(1)
                    ).mean()
                    opt.zero_grad(set_to_none=True)
                    loss.backward()
                    opt.step()
                    epoch_loss += loss.detach().to(torch.float64) * len(batch)
                self.loss_history.append(float(epoch_loss) / n_pos)

                if val_callback is not None and epoch % self.eval_every == 0:
                    self._set_weights(P, Q, b)
                    score = float(val_callback(self))
                    self.validation_history.append({"epoch": epoch, "ndcg": score})
                    logger.info("BPR epoch %d: loss=%.4f val=%.4f", epoch, self.loss_history[-1], score)
                    if score > best_score:
                        best_score, checks_without_gain = score, 0
                        best_state = (P.detach().clone(), Q.detach().clone(), b.detach().clone(), epoch)
                    else:
                        checks_without_gain += 1
                        if checks_without_gain >= self.patience:
                            logger.info("BPR early stopping at epoch %d", epoch)
                            break

            if best_state is not None:
                bp, bq, bb, self.best_epoch = best_state
                self._set_weights(bp, bq, bb)
            else:
                self.best_epoch = len(self.loss_history)
                self._set_weights(P, Q, b)

    @staticmethod
    def _sample_negatives(u, n_items: int, pos_keys, gen, max_tries: int = 10):
        """Uniform random movies the user has NOT interacted with (rejection sampling)."""
        import torch

        j = torch.randint(0, n_items, u.shape, generator=gen, device=u.device)
        for _ in range(max_tries):
            keys = u * n_items + j
            pos = torch.searchsorted(pos_keys, keys).clamp_(max=len(pos_keys) - 1)
            clash = pos_keys[pos] == keys
            n_clash = int(clash.sum())
            if n_clash == 0:
                break
            j[clash] = torch.randint(0, n_items, (n_clash,), generator=gen, device=u.device)
        return j

    def _set_weights(self, P, Q, b) -> None:
        """Keep the weights on the CPU (for pickling) and on the device (for scoring)."""
        self.P = P.detach().to("cpu", copy=True).numpy().astype(np.float32)
        self.Q = Q.detach().to("cpu", copy=True).numpy().astype(np.float32)
        self.b = b.detach().to("cpu", copy=True).numpy().astype(np.float32)
        self._cache = {"P": P.detach(), "Q": Q.detach(), "b": b.detach()}

    # ------------------------------------------------------------------- scoring
    def _score_users(self, user_idx: np.ndarray) -> np.ndarray:
        if self.P is None:
            raise RuntimeError("Model must be fitted before scoring")
        return (self.P[user_idx] @ self.Q.T + self.b).astype(np.float64)

    def _score_users_torch(self, user_idx):
        import torch

        if "P" not in self._cache:
            self._cache = {k: torch.as_tensor(getattr(self, k), device=self.device) for k in ("P", "Q", "b")}
        c = self._cache
        return c["P"][user_idx] @ c["Q"].T + c["b"]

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
            "init_std": self.init_std,
            "best_epoch": self.best_epoch,
            **super().get_params(),
        }
