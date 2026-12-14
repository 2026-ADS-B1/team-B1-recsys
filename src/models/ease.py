"""EASE^R recommender (Steck, 2019) — US2.2 Task4.

"Embarrassingly Shallow Autoencoders for Sparse Data": a linear item-to-item model
    score(u, ·) = X_u · B
where B (n_items x n_items) is learned in closed form, with diag(B) = 0 so that a
movie cannot recommend itself:

    G = XᵀX + λ·I
    P = G⁻¹                      (computed with a Cholesky factorisation)
    B_ij = −P_ij / P_jj          (and B_jj = 0)

One hyperparameter: the L2 regularisation λ (`l2_reg`).

MovieLens 32M has ~32k movies, so G and B are 32k x 32k (4 GB in float32). With
`device="cuda"` the Gram matrix, the inversion and the scoring run on the GPU.

`topk_neighbors`: keep, for every movie, only its K strongest neighbours in B
(largest |B_ij|). The model then weighs a few dozen MB instead of 4 GB, which is
what is stored in MLflow; the evaluation always uses the same (pruned) weights
that are saved. `None` keeps the dense matrix.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple, Union

import numpy as np
import scipy.sparse as sp
import yaml

from src.models.item_scoring import ItemMatrix, liked_threshold_from_params
from src.models.ranking_base import RankingRecommenderModel


class EASERecommender(RankingRecommenderModel):
    """Closed-form linear item-item autoencoder for implicit feedback."""

    name = "ease"

    def __init__(
        self,
        l2_reg: float = 500.0,
        implicit_min_rating: Optional[float] = None,
        topk_neighbors: Optional[int] = None,
        device: Optional[str] = "cpu",
    ) -> None:
        super().__init__(implicit_min_rating=implicit_min_rating, device=device)
        if l2_reg <= 0:
            raise ValueError(f"l2_reg must be > 0, got {l2_reg}")
        if topk_neighbors is not None and int(topk_neighbors) <= 0:
            raise ValueError(f"topk_neighbors must be > 0 or None, got {topk_neighbors}")
        self.l2_reg = float(l2_reg)
        self.topk_neighbors = None if topk_neighbors is None else int(topk_neighbors)
        self._B: Optional[Union[np.ndarray, sp.csr_matrix]] = None
        self.fit_info: Dict[str, Any] = {}

    @classmethod
    def from_config(cls, params_path: Union[str, Path] = "params.yaml") -> "EASERecommender":
        """Create the model with `models.ease` from params.yaml (defaults if missing)."""
        cfg = _model_section(params_path, "ease")
        return cls(
            l2_reg=float(cfg.get("l2_reg", 500.0)),
            implicit_min_rating=cfg.get("implicit_min_rating"),
            topk_neighbors=cfg.get("topk_neighbors"),
            device=_compute_device(params_path),
        )

    # ------------------------------------------------------------------ training
    def compute_gram(self, X: sp.csr_matrix):
        """XᵀX as a dense torch tensor on self.device (built from user chunks)."""
        import torch

        n_items = X.shape[1]
        dtype = torch.float32 if self.device != "cpu" else torch.float64
        G = torch.zeros((n_items, n_items), dtype=dtype, device=self.device)
        rows = max(1, (1 << 27) // max(n_items, 1))  # ~512 MB dense chunk
        for start in range(0, X.shape[0], rows):
            chunk = torch.as_tensor(X[start : start + rows].toarray(), dtype=dtype, device=self.device)
            G.addmm_(chunk.T, chunk)
        return G

    def _fit_matrix(self, X: sp.csr_matrix, gram=None, **kwargs: Any) -> None:
        G = gram if gram is not None else self.compute_gram(X)
        self.solve(G)

    def solve(self, G, l2_reg: Optional[float] = None) -> "EASERecommender":
        """Compute B from a Gram matrix (re-usable for several λ during tuning)."""
        import torch

        if l2_reg is not None:
            if l2_reg <= 0:
                raise ValueError(f"l2_reg must be > 0, got {l2_reg}")
            self.l2_reg = float(l2_reg)
        A = G.clone()
        A.diagonal().add_(self.l2_reg)
        L = torch.linalg.cholesky(A)
        del A
        P = torch.cholesky_inverse(L)
        del L
        # Numerical check on 8 columns: (G + λI) P e_s ≈ e_s (float32 on GPU)
        n = P.shape[0]
        cols = torch.arange(0, n, max(1, n // 8), device=P.device)[:8]
        check = self._residual(G, P, cols)
        diag = torch.diagonal(P).clone()
        P.div_(-diag)  # column j divided by -P_jj
        P.fill_diagonal_(0.0)
        B = P
        self.fit_info = {"residual_max": check, "n_items": int(n), "l2_reg": self.l2_reg}
        self._cache = {}
        if self.topk_neighbors is not None and self.topk_neighbors < n:
            self._B = self._prune(B, self.topk_neighbors)
            nnz = self._B.nnz
            self.fit_info["kept_weights"] = int(nnz)
        else:
            self._B = B.to(torch.float32).cpu().numpy()
        del B, P
        return self

    def _residual(self, G, P, cols) -> float:
        """max |((G + λI) P)[:, cols] − I[:, cols]| computed in float64 by row blocks."""
        import torch

        n = G.shape[0]
        Pc = P[:, cols].to(torch.float64)
        worst = 0.0
        for start in range(0, n, 4096):
            blk = G[start : start + 4096].to(torch.float64) @ Pc
            rows = torch.arange(start, min(start + 4096, n), device=G.device)
            blk += self.l2_reg * Pc[start : start + 4096]
            eye = (rows[:, None] == cols[None, :]).to(torch.float64)
            worst = max(worst, float((blk - eye).abs().max()))
        return worst

    @staticmethod
    def _prune(B, k: int) -> sp.csr_matrix:
        """Keep the k largest |B_ij| of every column j (the weights that feed movie j)."""
        import torch

        n = B.shape[0]
        rows_all, cols_all, vals_all = [], [], []
        for start in range(0, n, 2048):
            block = B[:, start : start + 2048]
            idx = torch.topk(block.abs(), k, dim=0).indices  # (k, cols)
            vals = torch.gather(block, 0, idx)
            cols = torch.arange(start, start + block.shape[1], device=B.device).expand(k, -1)
            rows_all.append(idx.reshape(-1).cpu().numpy())
            cols_all.append(cols.reshape(-1).cpu().numpy())
            vals_all.append(vals.reshape(-1).to(torch.float32).cpu().numpy())
        pruned = sp.csr_matrix(
            (np.concatenate(vals_all), (np.concatenate(rows_all), np.concatenate(cols_all))),
            shape=(n, n), dtype=np.float32,
        )
        pruned.eliminate_zeros()
        return pruned

    # ------------------------------------------------------------------- scoring
    @property
    def B(self) -> Union[np.ndarray, sp.csr_matrix]:
        if self._B is None:
            raise RuntimeError("Model must be fitted before scoring")
        return self._B

    def _score_users(self, user_idx: np.ndarray) -> np.ndarray:
        scores = self.X[user_idx] @ self.B
        return scores.toarray() if sp.issparse(scores) else np.asarray(scores, dtype=np.float64)

    def _score_users_torch(self, user_idx):
        import torch

        if "B" not in self._cache:
            B = self.B.toarray() if sp.issparse(self.B) else self.B
            self._cache["B"] = torch.as_tensor(B, dtype=torch.float32, device=self.device)
        rows = torch.as_tensor(self.X[user_idx.cpu().numpy()].toarray(), dtype=torch.float32, device=self.device)
        return rows @ self._cache["B"]

    # ----------------------------------------- recommend from a list of ratings (US2.3)
    def item_matrix(self) -> ItemMatrix:
        """The movie-to-movie matrix B with the movie of each row (src/models/item_scoring.py)."""
        return ItemMatrix.from_model(self)

    def liked_threshold(self) -> float:
        """Rating from which a movie counts as liked: the one this model was trained with,
        or params.yaml -> models.ease.implicit_min_rating if it was trained on every rating."""
        if self.implicit_min_rating is not None:
            return float(self.implicit_min_rating)
        return liked_threshold_from_params()

    def score_ratings(self, ratings: Iterable[Tuple[int, float]],
                      liked_threshold: Optional[float] = None) -> np.ndarray:
        """Score of every movie for a list of (movie_id, rating): no user id needed.

        Only ratings >= the liked threshold count; rated movies get -inf (no score).
        """
        thr = self.liked_threshold() if liked_threshold is None else float(liked_threshold)
        return self.item_matrix().score_ratings(ratings, thr)

    def recommend_from_ratings(self, ratings: Iterable[Tuple[int, float]], n: int = 10,
                               liked_threshold: Optional[float] = None) -> List[Tuple[int, float]]:
        """Top-n (movie_id, score), best first, for a list of (movie_id, rating)."""
        thr = self.liked_threshold() if liked_threshold is None else float(liked_threshold)
        return self.item_matrix().recommend_from_ratings(ratings, n=n, liked_threshold=thr)

    def get_params(self) -> Dict[str, object]:
        return {"l2_reg": self.l2_reg, "topk_neighbors": self.topk_neighbors, **super().get_params()}


def _model_section(params_path: Union[str, Path], key: str) -> Dict[str, Any]:
    """Read `models.<key>` from params.yaml; empty dict if file/section is missing."""
    path = Path(params_path)
    if not path.exists():
        return {}
    with open(path, "r", encoding="utf-8") as f:
        cfg = yaml.safe_load(f) or {}
    return dict(cfg.get("models", {}).get(key, {}) or {})


def _compute_device(params_path: Union[str, Path]) -> str:
    """`models.compute.device` from params.yaml ('auto', 'cuda' or 'cpu'; default 'auto')."""
    return str(_model_section(params_path, "compute").get("device", "auto"))
