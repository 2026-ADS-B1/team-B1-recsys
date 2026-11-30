"""Casual users vs superusers: who benefits from each model? (US2.2 Task6)

Users are grouped by how many movies they rated BEFORE the test period
(train + validation, i.e. the history the final model saw):

    casual   activity <= quantile `casual_quantile`  (default: 25 % least active)
    super    activity >= quantile `super_quantile`   (default: 10 % most active,
             the "superusers" of the EDA, notebooks/eda_ratings.ipynb section 5)
    regular  everyone in between

For every segment and model we report Precision/Recall/NDCG@K and the difference
with the popularity baseline, with a 95 % paired-bootstrap confidence interval
(the same users are compared, resampled 1000 times) so that small differences are
not over-interpreted.
"""
from __future__ import annotations

from typing import Any, Dict, Tuple

import numpy as np
import pandas as pd

SEGMENT_ORDER = ("casual", "regular", "super")


def assign_segments(
    history_df: pd.DataFrame,
    casual_quantile: float = 0.25,
    super_quantile: float = 0.90,
) -> Tuple[pd.Series, Dict[str, Any]]:
    """Segment of each user (index user_id) and the activity thresholds used."""
    if not 0.0 < casual_quantile < super_quantile < 1.0:
        raise ValueError("Need 0 < casual_quantile < super_quantile < 1")
    activity = history_df.groupby("user_id").size()
    casual_max = float(activity.quantile(casual_quantile))
    super_min = float(activity.quantile(super_quantile))
    seg = pd.Series("regular", index=activity.index, name="segment")
    seg[activity <= casual_max] = "casual"
    seg[activity >= super_min] = "super"
    info = {
        "activity": "number of ratings in train + validation",
        "casual_quantile": casual_quantile,
        "super_quantile": super_quantile,
        "casual_max_ratings": casual_max,
        "super_min_ratings": super_min,
    }
    return seg, info


def paired_bootstrap_ci(diff: np.ndarray, n_boot: int = 1000, seed: int = 42) -> Tuple[float, float]:
    """95 % CI of the mean of paired per-user differences."""
    diff = np.asarray(diff, dtype=float)
    if len(diff) == 0:
        return (0.0, 0.0)
    rng = np.random.default_rng(seed)
    # In blocks of resamples: with ~130k users one pass would need ~1 GB of indices.
    block = max(1, int(2e7 // len(diff)))
    means = np.concatenate([
        diff[rng.integers(0, len(diff), size=(min(block, n_boot - start), len(diff)))].mean(axis=1)
        for start in range(0, n_boot, block)
    ])
    lo, hi = np.percentile(means, [2.5, 97.5])
    return (round(float(lo), 4), round(float(hi), 4))


def segment_report(
    per_user: Dict[str, pd.DataFrame],
    segments: pd.Series,
    k: int = 10,
    baseline: str = "popularity",
    n_boot: int = 1000,
) -> Dict[str, Any]:
    """Metrics per segment and model, and the comparison with the baseline.

    Args:
        per_user: {model_name: DataFrame[user_id, precision, recall, ndcg]} on TEST.
        segments: user_id -> "casual" | "regular" | "super".
    """
    out: Dict[str, Any] = {}
    for seg_name in SEGMENT_ORDER:
        users = segments.index[segments == seg_name]
        seg_out: Dict[str, Any] = {"n_users": int(len(users)), "models": {}}
        frames = {m: df.set_index("user_id").reindex(users).dropna(subset=["ndcg"])
                  for m, df in per_user.items()}
        for model, df in frames.items():
            seg_out["models"][model] = {
                f"precision_at_{k}": round(float(df["precision"].mean()), 4) if len(df) else 0.0,
                f"recall_at_{k}": round(float(df["recall"].mean()), 4) if len(df) else 0.0,
                f"ndcg_at_{k}": round(float(df["ndcg"].mean()), 4) if len(df) else 0.0,
            }
        if seg_out["models"]:
            seg_out["best_model"] = max(seg_out["models"], key=lambda m: seg_out["models"][m][f"ndcg_at_{k}"])
        if baseline in frames:
            base = frames[baseline]["ndcg"]
            vs: Dict[str, Any] = {}
            for model, df in frames.items():
                if model == baseline:
                    continue
                common = df.index.intersection(base.index)
                diff = (df.loc[common, "ndcg"] - base.loc[common]).to_numpy()
                lo, hi = paired_bootstrap_ci(diff, n_boot=n_boot)
                base_mean = float(base.loc[common].mean()) if len(common) else 0.0
                vs[model] = {
                    f"ndcg_diff": round(float(diff.mean()), 4) if len(diff) else 0.0,
                    "ndcg_diff_ci95": [lo, hi],
                    "ndcg_lift_percent": round(float(diff.mean()) / base_mean * 100, 1) if base_mean else None,
                    "significantly_better": bool(lo > 0),
                    "significantly_worse": bool(hi < 0),
                    "share_users_better": round(float((diff > 0).mean()), 3) if len(diff) else 0.0,
                }
            seg_out[f"vs_{baseline}"] = vs
        out[seg_name] = seg_out
    return out


def segment_table(seg_report: Dict[str, Any], k: int = 10) -> pd.DataFrame:
    """Flat table segment x model with NDCG@K (for printing / notebooks)."""
    rows = []
    for seg, data in seg_report.items():
        for model, m in data["models"].items():
            rows.append({"segment": seg, "model": model, "n_users": data["n_users"], **m})
    return pd.DataFrame(rows)
