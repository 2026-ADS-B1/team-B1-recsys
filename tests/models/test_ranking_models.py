"""Unit tests for the ranking models of US2.2 Task4 (EASE and BPR-MF) and the data loader."""
import pickle

import numpy as np
import pandas as pd
import pytest

torch = pytest.importorskip("torch")

from src.models.bpr import BPRRecommender  # noqa: E402
from src.models.clean_data import clean_data_info, file_md5, load_clean_ratings  # noqa: E402
from src.models.ease import EASERecommender  # noqa: E402

needs_gpu = pytest.mark.skipif(not torch.cuda.is_available(), reason="no GPU")


@pytest.fixture
def two_taste_df():
    """Two groups of users with opposite tastes.

    Group A (users 1-6) watches movies 1-5, group B (users 7-12) watches 6-10.
    Every user misses ONE movie of their group: a good ranking model must recommend it.
    """
    rows = []
    for u in range(1, 7):
        for m in range(1, 6):
            if m != (u % 5) + 1:
                rows.append((u, m, 5.0, 1000 + m))
    for u in range(7, 13):
        for m in range(6, 11):
            if m != (u % 5) + 6:
                rows.append((u, m, 5.0, 1000 + m))
    # one low rating, used by the implicit_min_rating tests
    rows.append((1, 10, 1.0, 2000))
    return pd.DataFrame(rows, columns=["user_id", "movie_id", "rating", "timestamp"])


def _bpr(**kw):
    params = dict(n_factors=8, learning_rate=0.05, reg=1e-4, epochs=150, batch_size=16,
                  random_state=0, init_std=0.1)
    params.update(kw)
    return BPRRecommender(**params)


@pytest.fixture(params=["ease", "bpr"])
def model(request):
    if request.param == "ease":
        return EASERecommender(l2_reg=1.0)
    return _bpr()


def test_recommends_missing_movie_of_own_group(model, two_taste_df):
    model.fit(two_taste_df)
    for u in [2, 3, 8, 9]:
        missing = (u % 5) + 1 if u <= 6 else (u % 5) + 6
        top1 = model.recommend(user_id=u, n=1)["movie_id"].iloc[0]
        assert top1 == missing


def test_recommend_excludes_seen_and_has_contract(model, two_taste_df):
    model.fit(two_taste_df)
    recs = model.recommend(user_id=2, n=5, exclude_seen=True)
    assert list(recs.columns) == ["rank", "movie_id", "score"]
    assert recs["rank"].tolist() == list(range(1, len(recs) + 1))
    seen = set(two_taste_df.loc[two_taste_df.user_id == 2, "movie_id"])
    assert not seen & set(recs["movie_id"])
    assert recs["score"].is_monotonic_decreasing


def test_recommend_batch_matches_single(model, two_taste_df):
    model.fit(two_taste_df)
    batch = model.recommend_batch([2, 8, 999], n=3)
    for u in [2, 8]:
        assert batch[u] == model.recommend(user_id=u, n=3)["movie_id"].tolist()
    # unknown user -> popularity fallback, still n items
    assert len(batch[999]) == 3


def test_unknown_user_gets_popularity(model, two_taste_df):
    model.fit(two_taste_df)
    recs = model.recommend(user_id=12345, n=3, exclude_seen=True)
    assert len(recs) == 3


def test_predict_batch_shape(model, two_taste_df):
    model.fit(two_taste_df)
    rows = pd.DataFrame({"user_id": [1, 7, 999], "movie_id": [2, 7, 12345]})
    scores = model.predict_batch(rows)
    assert scores.shape == (3,)
    assert scores[2] == 0.0  # unknown movie
    assert scores[0] == pytest.approx(model.predict(1, 2))


def test_pickle_roundtrip_keeps_recommendations(model, two_taste_df):
    model.fit(two_taste_df)
    clone = pickle.loads(pickle.dumps(model))
    assert clone.device == "cpu" and clone._cache == {}
    assert clone.recommend_batch([2, 8], n=3) == model.recommend_batch([2, 8], n=3)


def test_implicit_min_rating_drops_low_ratings_but_keeps_them_seen(two_taste_df):
    m = EASERecommender(l2_reg=1.0, implicit_min_rating=4.0).fit(two_taste_df)
    u1, m10 = m.user_to_idx[1], m.movie_to_idx[10]
    assert m.X[u1, m10] == 0          # the 1-star rating is not a positive
    recs = m.recommend(user_id=1, n=9)
    assert 10 not in set(recs["movie_id"])  # but it is never recommended again


# ------------------------------------------------------------------------ EASE
def test_ease_diagonal_is_zero_and_solution_is_accurate(two_taste_df):
    m = EASERecommender(l2_reg=1.0).fit(two_taste_df)
    assert np.allclose(np.diag(m.B), 0.0)
    assert m.fit_info["residual_max"] < 1e-8


def test_ease_matches_closed_form(two_taste_df):
    m = EASERecommender(l2_reg=2.0).fit(two_taste_df)
    X = m.X.toarray().astype(np.float64)
    P = np.linalg.inv(X.T @ X + 2.0 * np.eye(X.shape[1]))
    B = -P / np.diag(P)
    np.fill_diagonal(B, 0.0)
    np.testing.assert_allclose(m.B, B, rtol=1e-5, atol=1e-6)


def test_ease_pruning_keeps_k_per_movie(two_taste_df):
    dense = EASERecommender(l2_reg=1.0).fit(two_taste_df)
    pruned = EASERecommender(l2_reg=1.0, topk_neighbors=3).fit(two_taste_df)
    nnz_per_col = np.diff(pruned.B.tocsc().indptr)
    assert nnz_per_col.max() <= 3
    # the kept weights are the largest |B_ij| of each column
    for j in range(dense.B.shape[1]):
        kept = pruned.B.tocsc()[:, j].toarray().ravel()
        top = np.sort(np.abs(dense.B[:, j]))[::-1][:3]
        np.testing.assert_allclose(np.sort(np.abs(kept[kept != 0]))[::-1], top[: (kept != 0).sum()], rtol=1e-5)
    # pruning with K >= n_items - 1 changes nothing
    full = EASERecommender(l2_reg=1.0, topk_neighbors=len(dense.idx_to_movie)).fit(two_taste_df)
    assert full.recommend_batch([2, 8], n=3) == dense.recommend_batch([2, 8], n=3)


def test_ease_solve_reuses_gram(two_taste_df):
    m = EASERecommender(l2_reg=1.0)
    m.X = m.build_matrix(two_taste_df)
    G = m.compute_gram(m.X)
    m.solve(G, l2_reg=5.0)
    ref = EASERecommender(l2_reg=5.0).fit(two_taste_df)
    np.testing.assert_allclose(m.B, ref.B, rtol=1e-6)


def test_ease_rejects_bad_params():
    with pytest.raises(ValueError):
        EASERecommender(l2_reg=0)
    with pytest.raises(ValueError):
        EASERecommender(topk_neighbors=0)


# ------------------------------------------------------------------------- BPR
def test_bpr_is_reproducible(two_taste_df):
    a = _bpr(epochs=20).fit(two_taste_df)
    b = _bpr(epochs=20).fit(two_taste_df)
    np.testing.assert_array_equal(a.P, b.P)
    np.testing.assert_array_equal(a.Q, b.Q)
    np.testing.assert_array_equal(a.b, b.b)
    assert a.loss_history == b.loss_history


def test_bpr_seed_changes_the_model(two_taste_df):
    a = _bpr(epochs=5, random_state=1).fit(two_taste_df)
    b = _bpr(epochs=5, random_state=2).fit(two_taste_df)
    assert not np.array_equal(a.Q, b.Q)


def test_bpr_loss_decreases(two_taste_df):
    m = _bpr(epochs=40).fit(two_taste_df)
    assert m.loss_history[-1] < m.loss_history[0]


def test_bpr_early_stopping_restores_best(two_taste_df):
    scores = iter([0.1, 0.5, 0.2, 0.2, 0.2, 0.2])
    m = _bpr(n_factors=4, epochs=30, eval_every=1, patience=3)
    m.fit(two_taste_df, val_callback=lambda _m: next(scores))
    assert m.best_epoch == 2
    assert len(m.loss_history) == 5  # stopped after 3 evaluations without improvement


def test_from_config_reads_params_yaml():
    ease = EASERecommender.from_config("params.yaml")
    bpr = BPRRecommender.from_config("params.yaml")
    assert ease.l2_reg > 0 and ease.topk_neighbors
    assert bpr.n_factors > 0 and bpr.epochs > 0


def test_fit_rejects_empty():
    with pytest.raises(ValueError):
        EASERecommender().fit(pd.DataFrame(columns=["user_id", "movie_id", "rating"]))


# ------------------------------------------------------------------------ GPU
def test_ties_are_broken_by_movie_index(two_taste_df):
    # Unknown users get the popularity ranking: movies 1,3,4,5,6,7,9 all have 5 interactions.
    m = EASERecommender(l2_reg=1.0).fit(two_taste_df)
    assert m.recommend_batch([999], n=3)[999] == [10, 1, 3]
    assert m.recommend(user_id=999, n=3)["movie_id"].tolist() == [10, 1, 3]


@needs_gpu
def test_gpu_scoring_matches_cpu(two_taste_df):
    cpu = EASERecommender(l2_reg=1.0).fit(two_taste_df)
    gpu = EASERecommender(l2_reg=1.0, device="cuda").fit(two_taste_df)
    idx = np.arange(len(cpu.user_ids))
    np.testing.assert_allclose(gpu._score_users_torch(torch.as_tensor(idx, device="cuda")).cpu().numpy(),
                               cpu._score_users(idx), rtol=1e-4, atol=1e-5)
    # clear winners and exact ties (popularity of unknown users) give the same lists
    assert gpu.recommend_batch([2, 3, 8, 9], n=1) == cpu.recommend_batch([2, 3, 8, 9], n=1)
    assert gpu.recommend_batch([999], n=3) == cpu.recommend_batch([999], n=3) == {999: [10, 1, 3]}


@needs_gpu
def test_bpr_is_reproducible_on_gpu(two_taste_df):
    a = _bpr(epochs=10, device="cuda").fit(two_taste_df)
    b = _bpr(epochs=10, device="cuda").fit(two_taste_df)
    np.testing.assert_array_equal(a.P, b.P)
    np.testing.assert_array_equal(a.Q, b.Q)


# ------------------------------------------------------------------ data loader
def test_load_clean_ratings_has_no_silent_fallback(tmp_path):
    with pytest.raises(FileNotFoundError, match="dvc pull"):
        load_clean_ratings(processed_dir=tmp_path / "missing")


def test_load_clean_ratings_and_info(tmp_path):
    df = pd.DataFrame({"user_id": [1, 2], "movie_id": [10, 20], "rating": [4.5, 3.0],
                       "timestamp": [1, 2], "extra": [0, 0]})
    df.to_parquet(tmp_path / "ratings.parquet", index=False)
    (tmp_path / "cleaning_report.json").write_text(
        '{"filtering_summary": {"clean_ratings": 2, "clean_users": 2, "clean_movies": 2}}'
    )
    out = load_clean_ratings(processed_dir=tmp_path)
    assert list(out.columns) == ["user_id", "movie_id", "rating", "timestamp"]
    info = clean_data_info(processed_dir=tmp_path)
    assert info["ratings_parquet_md5"] == file_md5(tmp_path / "ratings.parquet")
    assert info["clean_ratings"] == 2


def test_bpr_does_not_keep_the_interaction_matrix(two_taste_df):
    m = _bpr(epochs=3).fit(two_taste_df)
    assert m.X is None and m._seen is not None
    assert len(m.recommend_batch([2], n=3)[2]) == 3


def test_unfitted_model_raises():
    with pytest.raises(RuntimeError):
        _bpr().recommend_batch([1], n=3)
