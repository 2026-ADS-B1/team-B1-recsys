"""Tests for the casual vs superuser analysis (US2.2 t3)."""
import numpy as np
import pandas as pd
import pytest

from src.models.segments import (
    assign_segments,
    paired_bootstrap_ci,
    segment_report,
    segment_table,
)


@pytest.fixture
def history():
    # user u has u * 10 ratings -> users 1..10 with activity 10..100
    rows = [(u, m) for u in range(1, 11) for m in range(u * 10)]
    return pd.DataFrame(rows, columns=["user_id", "movie_id"])


def test_assign_segments_uses_activity_quantiles(history):
    seg, info = assign_segments(history, casual_quantile=0.2, super_quantile=0.8)
    assert info["casual_max_ratings"] == pytest.approx(np.quantile(np.arange(10, 101, 10), 0.2))
    assert seg[1] == "casual" and seg[2] == "casual"
    assert seg[10] == "super" and seg[9] == "super"
    assert set(seg[[4, 5, 6]]) == {"regular"}


def test_assign_segments_validates_quantiles(history):
    with pytest.raises(ValueError):
        assign_segments(history, casual_quantile=0.9, super_quantile=0.5)


def test_paired_bootstrap_ci():
    lo, hi = paired_bootstrap_ci(np.full(50, 0.1))
    assert lo == pytest.approx(0.1) and hi == pytest.approx(0.1)
    lo, hi = paired_bootstrap_ci(np.r_[np.full(50, 1.0), np.full(50, -1.0)])
    assert lo < 0 < hi
    assert paired_bootstrap_ci(np.array([])) == (0.0, 0.0)


def _per_user(values):
    return pd.DataFrame({"user_id": list(values), "precision": list(values.values()),
                         "recall": list(values.values()), "ndcg": list(values.values())})


def test_segment_report_compares_with_baseline():
    segments = pd.Series({1: "casual", 2: "casual", 3: "casual", 4: "super", 5: "super", 6: "super"})
    per_user = {
        "popularity": _per_user({1: 0.2, 2: 0.2, 3: 0.2, 4: 0.1, 5: 0.1, 6: 0.1}),
        "ease": _per_user({1: 0.1, 2: 0.1, 3: 0.1, 4: 0.5, 5: 0.5, 6: 0.5}),
    }
    rep = segment_report(per_user, segments, k=10, n_boot=200)
    assert rep["casual"]["n_users"] == 3 and rep["regular"]["n_users"] == 0
    assert rep["super"]["best_model"] == "ease"
    assert rep["casual"]["best_model"] == "popularity"
    sup = rep["super"]["vs_popularity"]["ease"]
    assert sup["ndcg_diff"] == pytest.approx(0.4)
    assert sup["significantly_better"] and not sup["significantly_worse"]
    assert sup["share_users_better"] == 1.0
    assert rep["casual"]["vs_popularity"]["ease"]["significantly_worse"]
    table = segment_table(rep)
    assert set(table["model"]) == {"popularity", "ease"}
    assert {"segment", "n_users", "ndcg_at_10"} <= set(table.columns)


def test_pipeline_reports_segments(tmp_path):
    from tests.models.test_ranking_eval import _synthetic_ratings
    from src.models.train_ranking import run_ranking_comparison

    params = tmp_path / "params.yaml"
    params.write_text(
        """
models:
  split: {val_size: 0.1, test_size: 0.2, random_state: 42, stratified_by_user: true,
          min_user_ratings: 5, temporal: true}
  evaluation: {k: 5, threshold: 4.0}
  baselines: {popularity: {min_ratings: 1}}
  ranking_tuning:
    ease: {l2_reg: [1.0]}
  segments: {casual_quantile: 0.25, super_quantile: 0.9, bootstrap_samples: 100}
"""
    )
    df = _synthetic_ratings(n_users=40)
    # make activity differ between users: drop half of the history of users 1-10
    df = df[~((df.user_id <= 10) & (df.movie_id % 2 == 0))]
    report = run_ranking_comparison(config_path=params, models=["popularity", "ease"],
                                    ratings_df=df, enable_tracking=False, output_dir=tmp_path)
    seg = report["segments"]
    assert set(seg["results"]) == {"casual", "regular", "super"}
    assert sum(r["n_users"] for r in seg["results"].values()) == df.user_id.nunique()
    assert "ease" in seg["results"]["casual"]["vs_popularity"]
    assert seg["definition"]["casual_max_ratings"] < seg["definition"]["super_min_ratings"]
