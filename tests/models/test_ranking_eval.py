"""Tests for the temporal top-N evaluation and comparison pipeline (US2.2 t2)."""
import json

import numpy as np
import pandas as pd
import pytest

from src.models.ranking_eval import (
    catalogue_coverage,
    evaluate_ranking,
    per_user_ranking_metrics,
    recommend_top_k,
    split_summary,
)
from src.models.popularity_ranking import PopularityRanking
from src.models.ranking_eval import evaluation_users
from src.models.reference import PopularityReferenceModel
from src.models.split import train_val_test_split_ratings
from src.models.train_ranking import expand_grid, run_ranking_comparison


class FixedModel:
    """Recommends a fixed list per user (only the per-user `recommend` API)."""

    def __init__(self, recs):
        self.recs = recs

    def recommend(self, user_id, n=10, exclude_seen=True):
        ids = self.recs.get(user_id, [])[:n]
        return pd.DataFrame({"rank": range(1, len(ids) + 1), "movie_id": ids, "score": 1.0})


@pytest.fixture
def test_df():
    # user 1 liked 10 and 11 (>=4), disliked 12; user 2 liked nothing
    return pd.DataFrame(
        [(1, 10, 5.0), (1, 11, 4.0), (1, 12, 2.0), (2, 20, 3.0)],
        columns=["user_id", "movie_id", "rating"],
    )


def test_per_user_metrics_known_values(test_df):
    model = FixedModel({1: [10, 99, 11, 98], 2: [20]})
    pu = per_user_ranking_metrics(model, test_df, k=4, threshold=4.0).set_index("user_id")
    assert pu.loc[1, "precision"] == pytest.approx(2 / 4)
    assert pu.loc[1, "recall"] == pytest.approx(1.0)
    # DCG = 2/log2(2) + 1/log2(4) ; IDCG = 2/log2(2) + 1/log2(3)
    expected = (2 + 1 / 2) / (2 + 1 / np.log2(3))
    assert pu.loc[1, "ndcg"] == pytest.approx(expected)
    # user 2 has no relevant movie: counts with zeros
    assert pu.loc[2, "precision"] == 0.0 and pu.loc[2, "n_relevant"] == 0


def test_evaluate_ranking_averages_all_users(test_df):
    model = FixedModel({1: [10, 11], 2: [21]})
    res = evaluate_ranking(model, test_df, k=2, threshold=4.0, n_movies=10)
    m = res["metrics"]
    assert m["n_users"] == 2
    assert m["precision_at_2"] == pytest.approx((1.0 + 0.0) / 2)
    assert m["coverage_at_2"] == pytest.approx(3 / 10)
    assert len(res["per_user"]) == 2


def test_recommend_top_k_prefers_batch_api():
    class BatchModel:
        def recommend_batch(self, users, n, exclude_seen):
            return {u: [u * 100] for u in users}

        def recommend(self, *a, **k):  # pragma: no cover - must not be used
            raise AssertionError("per-user path used")

    assert recommend_top_k(BatchModel(), [1, 2], k=5) == {1: [100], 2: [200]}


def test_catalogue_coverage():
    assert catalogue_coverage({1: [1, 2], 2: [2, 3]}, n_movies=6) == pytest.approx(0.5)
    assert catalogue_coverage({}, n_movies=0) == 0.0


def test_expand_grid():
    assert expand_grid({"a": [1, 2], "b": 3}) == [{"a": 1, "b": 3}, {"a": 2, "b": 3}]
    assert expand_grid(None) == [{}]


def _synthetic_ratings(n_users=30, seed=0):
    """Two taste groups over 20 movies, with increasing timestamps per user."""
    rng = np.random.default_rng(seed)
    rows = []
    for u in range(1, n_users + 1):
        liked = range(1, 11) if u % 2 else range(11, 21)
        other = range(11, 21) if u % 2 else range(1, 11)
        movies = list(liked) + list(rng.permutation(list(other))[:3])
        for t, m in enumerate(rng.permutation(movies)):
            rows.append((u, int(m), 5.0 if m in liked else 1.0, 1000 * u + t))
    return pd.DataFrame(rows, columns=["user_id", "movie_id", "rating", "timestamp"])


def test_split_summary_checks_temporal_order():
    df = _synthetic_ratings()
    tr, va, te = train_val_test_split_ratings(df, 0.1, 0.1, 42, True, 5, True)
    s = split_summary(tr, va, te)
    assert s["per_user_temporal_order_ok"] is True
    assert s["train"]["ratings"] + s["validation"]["ratings"] + s["test"]["ratings"] == len(df)


@pytest.fixture
def small_params(tmp_path):
    p = tmp_path / "params.yaml"
    p.write_text(
        """
models:
  split: {val_size: 0.1, test_size: 0.2, random_state: 42, stratified_by_user: true,
          min_user_ratings: 5, temporal: true}
  evaluation: {k: 5, threshold: 4.0, sample_users: null, sample_seed: 42}
  baselines: {popularity: {min_ratings: 1}}
  svd: {n_factors: 4, learning_rate: 0.05, reg: 0.02, epochs: 5, random_state: 42,
        early_stopping: true, patience: 2}
  compute: {device: cpu}
  ease: {l2_reg: 10.0, implicit_min_rating: null, topk_neighbors: 5}
  bpr: {n_factors: 4, learning_rate: 0.05, reg: 0.0001, epochs: 10, batch_size: 32,
        random_state: 42, eval_every: 2, patience: 2, init_std: 0.1}
  ranking_tuning:
    ease: {l2_reg: [1.0, 10.0], implicit_min_rating: [null, 4.0]}
    bpr: {n_factors: [4]}
  comparison: {models: [popularity, ease, bpr]}
"""
    )
    return p


def test_run_ranking_comparison_end_to_end(small_params, tmp_path):
    report = run_ranking_comparison(
        config_path=small_params,
        ratings_df=_synthetic_ratings(),
        enable_tracking=False,
        output_dir=tmp_path / "reports",
    )
    saved = json.loads((tmp_path / "reports" / "ranking_metrics.json").read_text())
    # default models come from models.comparison (no SVD)
    assert set(saved["test"]) == {"popularity", "ease", "bpr"}
    # 2 l2_reg x 2 implicit_min_rating, best one chosen on validation
    trials = saved["tuning"]["ease"]["trials"]
    assert len(trials) == 4
    best = max(trials, key=lambda t: t["validation"]["ndcg_at_5"])
    assert saved["test"]["ease"]["params"]["l2_reg"] == best["params"]["l2_reg"]
    assert saved["test"]["ease"]["params"]["topk_neighbors"] == 5
    assert "validation_pruned" in saved["tuning"]["ease"]["pruning"]
    assert "best_epoch" in saved["test"]["bpr"]["params"]
    ndcgs = [row["ndcg_at_5"] for row in saved["leaderboard"]]
    assert ndcgs == sorted(ndcgs, reverse=True)
    assert saved["best_model"] == saved["leaderboard"][0]["model"]
    assert set(saved["improvement_vs_popularity_percent"]) == {"ease", "bpr"}
    assert saved["split_summary"]["per_user_temporal_order_ok"] is True
    assert saved["evaluation_config"]["users_evaluated"] == saved["evaluation_config"]["users_with_test_ratings"]
    assert saved["environment"]["device"] == "cpu"
    # per-user results are returned for the segment analysis but not saved
    assert "_per_user" not in saved and set(report["_per_user"]) == set(saved["test"])
    # on this clearly structured data the personalised model beats popularity
    assert saved["test"]["ease"]["metrics"]["ndcg_at_5"] > saved["test"]["popularity"]["metrics"]["ndcg_at_5"]


def test_run_ranking_comparison_with_svd_and_sample(small_params, tmp_path):
    text = small_params.read_text().replace("sample_users: null", "sample_users: 10")
    small_params.write_text(text)
    report = run_ranking_comparison(config_path=small_params, models=["popularity", "svd"],
                                    ratings_df=_synthetic_ratings(), enable_tracking=False,
                                    output_dir=tmp_path)
    assert report["evaluation_config"]["users_evaluated"] == 10
    assert all(len(pu) == 10 for pu in report["_per_user"].values())
    assert "best_epoch" in report["test"]["svd"]["params"]


def test_run_ranking_comparison_rejects_unknown_model(small_params, tmp_path):
    with pytest.raises(ValueError):
        run_ranking_comparison(config_path=small_params, models=["foo"],
                               ratings_df=_synthetic_ratings(), enable_tracking=False,
                               output_dir=tmp_path)


def test_evaluation_users_sample_is_fixed():
    test = pd.DataFrame({"user_id": np.repeat(np.arange(100), 2), "movie_id": 1, "rating": 4.0})
    a = evaluation_users(test, sample_users=20, seed=42)
    b = evaluation_users(test, sample_users=20, seed=42)
    assert len(a) == 20 and np.array_equal(a, b)
    assert not np.array_equal(a, evaluation_users(test, sample_users=20, seed=7))
    assert len(evaluation_users(test)) == 100


def test_popularity_ranking_matches_team_baseline():
    """Same recommendations as PopularityReferenceModel (US2.2) on data without ties."""
    rng = np.random.default_rng(0)
    rows = [(u, m, round(float(rng.uniform(1, 5)), 3), u * 100 + m)
            for u in range(1, 41) for m in rng.choice(np.arange(1, 31), size=15, replace=False)]
    df = pd.DataFrame(rows, columns=["user_id", "movie_id", "rating", "timestamp"])
    ref = PopularityReferenceModel(min_ratings=5).fit(df)
    assert ref.ranked_movies["score"].is_unique  # no ties -> order fully defined
    fast = PopularityRanking(min_ratings=5).fit(df)
    batch = fast.recommend_batch(list(range(1, 41)) + [999], n=5)
    for u in list(range(1, 41)) + [999]:
        expected = ref.recommend(user_id=u, n=5, exclude_seen=True)["movie_id"].astype(int).tolist()
        assert batch[u] == expected
        assert fast.recommend(user_id=u, n=5)["movie_id"].tolist() == expected
    assert fast.predict(1, int(ref.ranked_movies["movie_id"].iloc[0])) == pytest.approx(
        ref.predict(1, int(ref.ranked_movies["movie_id"].iloc[0])))
