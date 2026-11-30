"""Unit tests for the ranking models of US2.2 t1 (EASE and BPR-MF)."""
import numpy as np
import pandas as pd
import pytest

from src.models.bpr import BPRRecommender
from src.models.clean_data import load_clean_ratings
from src.models.ease import EASERecommender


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


@pytest.fixture(params=["ease", "bpr"])
def model(request):
    if request.param == "ease":
        return EASERecommender(l2_reg=1.0)
    return BPRRecommender(n_factors=8, learning_rate=0.1, reg=0.001, epochs=150,
                          batch_size=16, random_state=0)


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


def test_implicit_min_rating_drops_low_ratings_but_keeps_them_seen(two_taste_df):
    m = EASERecommender(l2_reg=1.0, implicit_min_rating=4.0).fit(two_taste_df)
    u1, m10 = m.user_to_idx[1], m.movie_to_idx[10]
    assert m.X[u1, m10] == 0          # the 1-star rating is not a positive
    recs = m.recommend(user_id=1, n=9)
    assert 10 not in set(recs["movie_id"])  # but it is never recommended again


def test_ease_diagonal_is_zero(two_taste_df):
    m = EASERecommender(l2_reg=1.0).fit(two_taste_df)
    assert np.allclose(np.diag(m.B), 0.0)


def test_ease_rejects_bad_reg():
    with pytest.raises(ValueError):
        EASERecommender(l2_reg=0)


def test_bpr_is_reproducible(two_taste_df):
    kw = dict(n_factors=4, epochs=5, batch_size=8, random_state=7)
    a = BPRRecommender(**kw).fit(two_taste_df)
    b = BPRRecommender(**kw).fit(two_taste_df)
    np.testing.assert_allclose(a.Q, b.Q)


def test_bpr_loss_decreases(two_taste_df):
    m = BPRRecommender(n_factors=8, learning_rate=0.1, epochs=40, batch_size=16).fit(two_taste_df)
    assert m.loss_history[-1] < m.loss_history[0]


def test_bpr_early_stopping_restores_best(two_taste_df):
    scores = iter([0.1, 0.5, 0.2, 0.2, 0.2, 0.2])
    m = BPRRecommender(n_factors=4, epochs=30, batch_size=8, eval_every=1, patience=3)
    m.fit(two_taste_df, val_callback=lambda _m: next(scores))
    assert m.best_epoch == 2
    assert len(m.loss_history) == 5  # stopped after 3 evaluations without improvement


def test_from_config_reads_params_yaml():
    ease = EASERecommender.from_config("params.yaml")
    bpr = BPRRecommender.from_config("params.yaml")
    assert ease.l2_reg > 0
    assert bpr.n_factors > 0 and bpr.epochs > 0


def test_fit_rejects_empty():
    with pytest.raises(ValueError):
        EASERecommender().fit(pd.DataFrame(columns=["user_id", "movie_id", "rating"]))


def test_load_clean_ratings_runs_cleaning_from_raw(tmp_path):
    """No processed data -> the US1.3 cleaning is run on the raw .dat files."""
    raw = tmp_path / "raw"
    raw.mkdir()
    lines = [f"{u}::{m}::{1 + (u + m) % 5}::{1000 + m}" for u in range(1, 16) for m in range(1, 16)]
    (raw / "ratings.dat").write_text("\n".join(lines) + "\n")
    (raw / "movies.dat").write_text(
        "\n".join(f"{m}::Movie {m} (2000)::Drama" for m in range(1, 16)) + "\n",
        encoding="latin-1",
    )
    params = tmp_path / "params.yaml"
    params.write_text(
        f"data:\n  min_ratings: 10\n  raw_dir: {raw}\n  processed_dir: {tmp_path/'proc'}\n"
        f"  report_path: {tmp_path/'proc'/'report.json'}\n"
    )
    df = load_clean_ratings(processed_dir=tmp_path / "proc", raw_dir=raw, params_path=params)
    assert list(df.columns) == ["user_id", "movie_id", "rating", "timestamp"]
    assert len(df) == 15 * 15
    assert (tmp_path / "proc" / "ratings.parquet").exists()


def test_load_clean_ratings_missing_everything(tmp_path):
    with pytest.raises(FileNotFoundError):
        load_clean_ratings(processed_dir=tmp_path / "p", raw_dir=tmp_path / "r")
