"""Top-N ranking evaluation on a temporal hold-out (US2.2 Task5).

Protocol (same for every model, so the comparison is fair):

1. Split: `train_val_test_split_ratings(..., temporal=True)` from src/models/split.py.
   For every user, the most recent 10 % of their ratings go to TEST, the previous
   10 % to VALIDATION and the rest to TRAIN (settings in params.yaml -> models.split).
   The model never sees the user's "future" when it is evaluated.
2. Tuning: models are trained on TRAIN and hyperparameters are chosen on VALIDATION.
3. Final score: the chosen configuration is retrained on TRAIN + VALIDATION and scored
   on TEST, excluding every movie the user already rated in TRAIN + VALIDATION.

Users: ALL users with test ratings by default (200,947 with MovieLens 32M, scored on
the GPU), or a fixed random sample (`models.evaluation.sample_users`, seeded) that is
the same for every model.

Metrics, per user, then averaged over the evaluated users:
    Precision@K, Recall@K -> relevant = test ratings >= threshold (default 4.0)
    NDCG@K                -> graded relevance, same formula as src/models/metrics.py
Plus catalogue coverage@K: share of movies recommended to at least one user.

The metric functions are the ones of src/models/metrics.py (US2.2), so numbers are
comparable with the rest of the project.
"""
from __future__ import annotations

from typing import Any, Dict, Iterable, List, Optional

import numpy as np
import pandas as pd

from src.models.metrics import (
    compute_ndcg_at_k,
    compute_precision_at_k,
    compute_recall_at_k,
)
from src.models.ranking_base import ground_truth


def recommend_top_k(model: Any, user_ids: Iterable[int], k: int = 10) -> Dict[int, List[int]]:
    """Top-k movie ids per user, excluding movies seen by the model in training.

    Uses `model.recommend_batch` when the model has it (ranking models), otherwise
    calls `model.recommend(user_id, n=k, exclude_seen=True)` per user (SVD, popularity).
    """
    user_ids = [int(u) for u in user_ids]
    if hasattr(model, "recommend_batch"):
        return model.recommend_batch(user_ids, n=k, exclude_seen=True)
    out: Dict[int, List[int]] = {}
    for uid in user_ids:
        recs = model.recommend(user_id=uid, n=k, exclude_seen=True)
        out[uid] = [] if recs is None or recs.empty else recs["movie_id"].astype(int).tolist()
    return out


def per_user_ranking_metrics(
    model: Any,
    test_df: pd.DataFrame,
    k: int = 10,
    threshold: float = 4.0,
    recommendations: Optional[Dict[int, List[int]]] = None,
) -> pd.DataFrame:
    """One row per test user: user_id, precision, recall, ndcg, n_relevant.

    Users whose test ratings contain no relevant movie still count (with 0 precision
    and recall), exactly like src/models/metrics.evaluate_model.
    """
    if test_df is None or test_df.empty:
        raise ValueError("test_df cannot be empty or None")
    truth = ground_truth(test_df)  # {user: {movie: rating}}, one pass (200k users)
    recs = recommendations if recommendations is not None else recommend_top_k(model, list(truth), k)

    rows = []
    for uid, gt in truth.items():
        rec = recs.get(int(uid), [])
        relevant = {m for m, r in gt.items() if r >= threshold}
        rows.append(
            {
                "user_id": int(uid),
                "precision": compute_precision_at_k(rec, relevant, k=k),
                "recall": compute_recall_at_k(rec, relevant, k=k),
                "ndcg": compute_ndcg_at_k(rec, gt, k=k, threshold=threshold),
                "n_relevant": len(relevant),
            }
        )
    return pd.DataFrame(rows)


def summarise(per_user: pd.DataFrame, k: int = 10) -> Dict[str, float]:
    """Average per-user metrics into the report format (precision_at_10, ...)."""
    if per_user.empty:
        return {f"precision_at_{k}": 0.0, f"recall_at_{k}": 0.0, f"ndcg_at_{k}": 0.0, "n_users": 0}
    return {
        f"precision_at_{k}": round(float(per_user["precision"].mean()), 4),
        f"recall_at_{k}": round(float(per_user["recall"].mean()), 4),
        f"ndcg_at_{k}": round(float(per_user["ndcg"].mean()), 4),
        "n_users": int(len(per_user)),
    }


def catalogue_coverage(recommendations: Dict[int, List[int]], n_movies: int) -> float:
    """Share of the catalogue recommended to at least one user (diversity signal)."""
    if n_movies <= 0:
        return 0.0
    shown = {m for recs in recommendations.values() for m in recs}
    return round(len(shown) / n_movies, 4)


def evaluate_ranking(
    model: Any,
    test_df: pd.DataFrame,
    k: int = 10,
    threshold: float = 4.0,
    n_movies: Optional[int] = None,
) -> Dict[str, Any]:
    """Precision@K, Recall@K, NDCG@K over ALL users of `test_df` (+ coverage).

    Returns {"metrics": {...}, "per_user": DataFrame} so that callers can also break
    the results down by user segment (US2.2 t3).
    """
    users = test_df["user_id"].unique()
    recs = recommend_top_k(model, users, k)
    per_user = per_user_ranking_metrics(model, test_df, k=k, threshold=threshold, recommendations=recs)
    metrics = summarise(per_user, k=k)
    if n_movies:
        metrics[f"coverage_at_{k}"] = catalogue_coverage(recs, n_movies)
    return {"metrics": metrics, "per_user": per_user}


def split_summary(train_df: pd.DataFrame, val_df: pd.DataFrame, test_df: pd.DataFrame) -> Dict[str, Any]:
    """Sizes and time ranges of the split; checks the temporal order per user."""
    def _range(df: pd.DataFrame) -> Dict[str, Any]:
        ts = pd.to_datetime(df["timestamp"], unit="s")
        return {"ratings": int(len(df)), "users": int(df["user_id"].nunique()),
                "from": str(ts.min().date()), "to": str(ts.max().date())}

    last_train = train_df.groupby("user_id")["timestamp"].max()
    first_test = test_df.groupby("user_id")["timestamp"].min()
    common = last_train.index.intersection(first_test.index)
    no_leak = bool((last_train.loc[common] <= first_test.loc[common]).all())
    return {
        "train": _range(train_df),
        "validation": _range(val_df),
        "test": _range(test_df),
        "per_user_temporal_order_ok": no_leak,
    }


def evaluation_users(test_df: pd.DataFrame, sample_users: Optional[int] = None,
                     seed: int = 42) -> np.ndarray:
    """Sorted ids of the users to evaluate: all test users, or a seeded sample of them."""
    users = np.sort(test_df["user_id"].unique())
    if sample_users is None or int(sample_users) >= len(users):
        return users
    rng = np.random.default_rng(int(seed))
    return np.sort(rng.choice(users, size=int(sample_users), replace=False))
