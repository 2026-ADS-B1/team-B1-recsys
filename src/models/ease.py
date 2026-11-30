"""EASE^R recommender (Steck, 2019) — US2.2 t1.

"Embarrassingly Shallow Autoencoders for Sparse Data": a linear item-to-item model
    score(u, ·) = X_u · B
where B (n_items x n_items) is learned in closed form, with diag(B) = 0 so that a
movie cannot recommend itself:

    G = XᵀX + λ·I
    P = G⁻¹
    B = I − P · diag(1 / diag(P))        (and B_ii = 0)

There is a single hyperparameter, the L2 regularisation λ (`l2_reg`). Training is one
matrix inversion of size n_items (~3.7k movies on MovieLens 1M): a few seconds.
On MovieLens it is one of the strongest top-N baselines in the literature.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, Optional, Union

import numpy as np
import scipy.sparse as sp
import yaml

from src.models.ranking_base import RankingRecommenderModel


class EASERecommender(RankingRecommenderModel):
    """Closed-form linear item-item autoencoder for implicit feedback."""

    name = "ease"

    def __init__(self, l2_reg: float = 500.0, implicit_min_rating: Optional[float] = None) -> None:
        super().__init__(implicit_min_rating=implicit_min_rating)
        if l2_reg <= 0:
            raise ValueError(f"l2_reg must be > 0, got {l2_reg}")
        self.l2_reg = float(l2_reg)
        self.B: Optional[np.ndarray] = None

    @classmethod
    def from_config(cls, params_path: Union[str, Path] = "params.yaml") -> "EASERecommender":
        """Create the model with `models.ease` from params.yaml (defaults if missing)."""
        cfg = _model_section(params_path, "ease")
        return cls(
            l2_reg=float(cfg.get("l2_reg", 500.0)),
            implicit_min_rating=cfg.get("implicit_min_rating"),
        )

    def _fit_matrix(self, X: sp.csr_matrix, **kwargs: Any) -> None:
        G = (X.T @ X).toarray().astype(np.float64)
        diag = np.diag_indices_from(G)
        G[diag] += self.l2_reg
        P = np.linalg.inv(G)
        B = P / (-np.diag(P))
        B[diag] = 0.0
        self.B = B.astype(np.float32)

    def _score_users(self, user_idx: np.ndarray) -> np.ndarray:
        if self.B is None:
            raise RuntimeError("Model must be fitted before scoring")
        return np.asarray(self.X[user_idx] @ self.B, dtype=np.float64)

    def get_params(self) -> Dict[str, object]:
        return {"l2_reg": self.l2_reg, **super().get_params()}


def _model_section(params_path: Union[str, Path], key: str) -> Dict[str, Any]:
    """Read `models.<key>` from params.yaml; empty dict if file/section is missing."""
    path = Path(params_path)
    if not path.exists():
        return {}
    with open(path, "r", encoding="utf-8") as f:
        cfg = yaml.safe_load(f) or {}
    return dict(cfg.get("models", {}).get(key, {}) or {})
