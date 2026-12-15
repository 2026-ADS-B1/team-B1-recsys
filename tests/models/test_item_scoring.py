"""US2.3 Task1: recommend from a list of (movie, rating) pairs with the movie-to-movie matrix."""
import pickle
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from src.models.item_scoring import ItemMatrix, latest_ratings, liked_threshold_from_params

torch = pytest.importorskip("torch")

from src.models.ease import EASERecommender  # noqa: E402


@pytest.fixture(scope="module")
def ratings_df():
    """Group A (users 1-6) likes movies 1-5, group B (users 7-12) likes 6-10; each user
    misses one movie of their group. User 1 also disliked movie 10."""
    rows = []
    for u in range(1, 7):
        rows += [(u, m, 5.0) for m in range(1, 6) if m != (u % 5) + 1]
    for u in range(7, 13):
        rows += [(u, m, 4.0) for m in range(6, 11) if m != (u % 5) + 6]
    rows.append((1, 10, 1.0))
    return pd.DataFrame(rows, columns=["user_id", "movie_id", "rating"])


@pytest.fixture(scope="module")
def model(ratings_df):
    return EASERecommender(l2_reg=1.0, implicit_min_rating=4.0).fit(ratings_df)


@pytest.fixture(scope="module")
def matrix(model):
    return model.item_matrix()


# ------------------------------------------------------------- AC1: no user id needed
def test_new_user_gets_recommendations_from_a_list_of_ratings(model):
    # somebody never seen in training who liked three movies of group A
    recs = model.recommend_from_ratings([(1, 5.0), (2, 4.5), (3, 4.0)], n=2)
    assert [m for m, _ in recs] == [4, 5] or [m for m, _ in recs] == [5, 4]
    assert all(m in (4, 5) for m, _ in recs)
    assert recs[0][1] >= recs[1][1] > 0


def test_same_scores_as_the_trained_user(model, ratings_df):
    """A training user given as a list of ratings is scored like by user id."""
    user = 3
    own = ratings_df[ratings_df.user_id == user]
    from_list = model.score_ratings(list(zip(own.movie_id, own.rating)))
    by_id = model._scores_for([user])[0]
    unrated = np.isfinite(from_list)
    np.testing.assert_allclose(from_list[unrated], by_id[unrated], rtol=1e-5, atol=1e-6)
    by_list = [m for m, _ in model.recommend_from_ratings(list(zip(own.movie_id, own.rating)), n=3)]
    assert by_list == model.recommend(user_id=user, n=3)["movie_id"].tolist()


# ------------------------------------------- AC2: only liked count, rated never shown
def test_ratings_below_the_threshold_do_not_add_to_the_scores(matrix):
    liked = [(1, 5.0), (2, 4.0)]
    with_disliked = liked + [(6, 3.5), (7, 1.0)]
    a = matrix.score_ratings(liked, 4.0)
    b = matrix.score_ratings(with_disliked, 4.0)
    others = [i for i, m in enumerate(matrix.idx_to_movie) if m not in (1, 2, 6, 7)]
    np.testing.assert_array_equal(a[others], b[others])


def test_rated_movies_get_no_score_and_are_never_recommended(matrix):
    ratings = [(1, 5.0), (2, 4.0), (6, 2.0)]
    scores = matrix.score_ratings(ratings, 4.0)
    for movie in (1, 2, 6):  # liked or not
        assert scores[matrix.movie_to_idx[movie]] == -np.inf
    recommended = {m for m, _ in matrix.recommend_from_ratings(ratings, n=50, liked_threshold=4.0)}
    assert recommended == set(range(1, 11)) - {1, 2, 6}


def test_threshold_is_inclusive_and_configurable(matrix):
    assert len(matrix.liked_indices([(1, 4.0)], 4.0)) == 1
    assert len(matrix.liked_indices([(1, 3.5)], 4.0)) == 0
    assert len(matrix.liked_indices([(1, 3.5)], 3.5)) == 1


def test_nothing_liked_gives_no_personal_recommendations(matrix):
    assert matrix.recommend_from_ratings([(1, 2.0), (2, 3.0)], n=5, liked_threshold=4.0) == []
    assert matrix.recommend_from_ratings([], n=5) == []
    assert matrix.recommend_from_ratings([(999, 5.0)], n=5) == []  # movie the model does not know


def test_unknown_movies_are_ignored(matrix):
    a = matrix.recommend_from_ratings([(1, 5.0), (2, 5.0)], n=5)
    b = matrix.recommend_from_ratings([(1, 5.0), (2, 5.0), (12345, 5.0)], n=5)
    assert a == b


def test_a_movie_rated_twice_keeps_the_last_rating(matrix):
    assert latest_ratings([(1, 5.0), (1, 2.0)]) == {1: 2.0}
    assert matrix.recommend_from_ratings([(1, 5.0), (1, 2.0)], n=5) == []
    assert matrix.recommend_from_ratings([(1, 2.0), (1, 5.0)], n=5) != []


def test_allowed_movies_filter(matrix):
    recs = matrix.recommend_from_ratings([(1, 5.0), (2, 5.0)], n=10, allowed_movie_ids=[3, 4, 6, 1])
    assert {m for m, _ in recs} == {3, 4, 6}  # 1 is rated


# --------------------------------------------------- AC6: same ratings, same answer
def test_same_ratings_give_the_same_list_in_the_same_order(matrix):
    ratings = [(1, 5.0), (2, 4.0), (3, 4.5), (8, 1.0)]
    first = matrix.recommend_from_ratings(ratings, n=10)
    assert matrix.recommend_from_ratings(ratings, n=10) == first
    assert matrix.recommend_from_ratings(list(reversed(ratings)), n=10) == first  # order of the list
    assert matrix.recommend_from_ratings(ratings + [(2, 4.0)], n=10) == first     # repeated rating


def test_equal_scores_keep_the_order_of_the_model():
    B = sp.csr_matrix(np.array([[0, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], dtype=np.float32))
    m = ItemMatrix(B=B, idx_to_movie=[40, 30, 20, 10])
    assert [mid for mid, _ in m.recommend_from_ratings([(40, 5.0)], n=3)] == [30, 20, 10]


def test_same_answer_after_saving_and_loading_the_matrix(matrix, tmp_path):
    """Any computer: the matrix saved to a file gives bit-for-bit the same scores."""
    sp.save_npz(tmp_path / "B.npz", matrix.B)
    again = ItemMatrix(B=sp.load_npz(tmp_path / "B.npz"), idx_to_movie=matrix.idx_to_movie)
    ratings = [(1, 5.0), (3, 4.0), (9, 4.5)]
    np.testing.assert_array_equal(again.score_ratings(ratings), matrix.score_ratings(ratings))
    assert again.recommend_from_ratings(ratings, n=10) == matrix.recommend_from_ratings(ratings, n=10)


# ------------------------------------------------------- threshold from params.yaml
def test_liked_threshold_comes_from_params_yaml(tmp_path):
    assert liked_threshold_from_params("params.yaml") == 4.0  # same as training
    p = tmp_path / "params.yaml"
    p.write_text("models:\n  ease:\n    implicit_min_rating: 3.5\n")
    assert liked_threshold_from_params(p) == 3.5
    assert liked_threshold_from_params(tmp_path / "missing.yaml") == 4.0


def test_model_uses_its_training_threshold(ratings_df):
    m = EASERecommender(l2_reg=1.0, implicit_min_rating=5.0).fit(ratings_df)
    assert m.liked_threshold() == 5.0
    assert m.recommend_from_ratings([(6, 4.0), (7, 4.0)], n=3) == []  # 4.0 is not "liked" for it
    assert m.recommend_from_ratings([(6, 4.0), (7, 4.0)], n=3, liked_threshold=4.0) != []


# ----------------------------------- the champion saved in MLflow, without retraining
def test_works_with_a_model_saved_before_this_code(model):
    """Only the stored attributes are read, so an old pickled model works as it is."""
    old = SimpleNamespace(_B=model.B, idx_to_movie=model.idx_to_movie)
    ratings = [(1, 5.0), (2, 4.0)]
    assert ItemMatrix.from_model(old).recommend_from_ratings(ratings, n=5) == \
        model.recommend_from_ratings(ratings, n=5)
    clone = pickle.loads(pickle.dumps(model))
    assert clone.recommend_from_ratings(ratings, n=5) == model.recommend_from_ratings(ratings, n=5)


def test_model_without_a_matrix_is_refused():
    with pytest.raises(ValueError, match="no movie-to-movie matrix"):
        ItemMatrix.from_model(SimpleNamespace(popularity=[1, 2]))
    with pytest.raises(ValueError, match="does not match"):
        ItemMatrix(B=sp.csr_matrix((3, 3)), idx_to_movie=[1, 2])


def test_champion_loaded_from_mlflow_recommends_from_ratings(model, tmp_path, monkeypatch):
    """Log the model, register it, give it the champion alias, load models:/...@champion."""
    mlflow = pytest.importorskip("mlflow")
    from src.tracking.config import TrackingSettings
    from src.tracking.runs import log_training

    for var in ("MLFLOW_TRACKING_URI", "MLFLOW_TRACKING_USERNAME", "MLFLOW_TRACKING_PASSWORD"):
        monkeypatch.delenv(var, raising=False)
    settings = TrackingSettings(uri=f"sqlite:///{tmp_path / 'mlflow.db'}", experiment="us23")
    mlflow.set_tracking_uri(settings.uri)
    client = mlflow.MlflowClient()
    client.create_experiment("us23", artifact_location=(tmp_path / "artifacts").as_uri())
    try:
        run_id = log_training(
            model, model_name="ranking-ease", params=model.get_params(), seed=42,
            metrics={"ndcg_at_10": 0.1}, example=pd.DataFrame({"user_id": [1], "movie_id": [2]}),
            settings=settings,
        )
        uri = client.get_run(run_id).data.tags["model_uri"]
        version = mlflow.register_model(uri, "recommender").version
        client.set_registered_model_alias("recommender", "champion", version)

        champion = mlflow.pyfunc.load_model("models:/recommender@champion")
        matrix = ItemMatrix.from_pyfunc(champion)
        ratings = [(6, 5.0), (7, 4.0), (1, 1.0)]
        assert matrix.recommend_from_ratings(ratings, n=5) == model.recommend_from_ratings(ratings, n=5)
    finally:
        mlflow.set_tracking_uri(None)


# ------------------------------------------- US2.3 Task3: "Because you liked X" (AC4)
@pytest.fixture
def hand_matrix():
    """B[i, j]: what liking movie i adds to movie j. Movies 10, 20, 30, 40, 50."""
    B = np.array([
        # 10   20   30   40   50
        [0.0, 0.1, 0.9, 0.2, 0.0],   # liking 10
        [0.0, 0.0, 0.3, 0.7, 0.0],   # liking 20
        [0.5, 0.5, 0.0, 0.7, -0.2],  # liking 30
        [0.0, 0.0, 0.0, 0.0, 0.0],   # liking 40
        [0.0, 0.0, 0.0, 0.0, 0.0],   # liking 50
    ], dtype=np.float32)
    return ItemMatrix(B=sp.csr_matrix(B), idx_to_movie=[10, 20, 30, 40, 50])


def test_explain_returns_the_liked_movie_that_added_most(hand_matrix):
    ratings = [(10, 5.0), (20, 4.0)]
    why = hand_matrix.explain(ratings, [30, 40])
    assert why[30][0] == 10 and why[30][1] == pytest.approx(0.9)   # 0.9 from 10 vs 0.3 from 20
    assert why[40][0] == 20 and why[40][1] == pytest.approx(0.7)   # 0.7 from 20 vs 0.2 from 10


def test_explain_only_uses_liked_movies(hand_matrix):
    # 30 would add most to 40 (0.7, tie with 20) but it was rated below the threshold
    why = hand_matrix.explain([(10, 5.0), (30, 2.0)], [40])
    assert why[40][0] == 10


def test_explain_ties_take_the_first_movie_of_the_model(hand_matrix):
    why = hand_matrix.explain([(30, 5.0), (20, 5.0)], [40])  # both add 0.7
    assert why[40][0] == 20
    assert hand_matrix.explain([(20, 5.0), (30, 5.0)], [40]) == why


def test_explain_gives_no_reason_when_nothing_adds_to_the_score(hand_matrix):
    why = hand_matrix.explain([(30, 5.0)], [50, 999])
    assert why == {50: None, 999: None}       # negative contribution / unknown movie
    assert hand_matrix.explain([(10, 1.0)], [30]) == {30: None}   # nothing liked


def test_every_personal_recommendation_has_a_reason_among_the_liked_movies(matrix):
    ratings = [(1, 5.0), (2, 4.0), (3, 4.5), (9, 1.0)]
    recs = matrix.recommend_from_ratings(ratings, n=5)
    why = matrix.explain(ratings, [m for m, _ in recs])
    for movie_id, score in recs:
        if score > 0:
            assert why[movie_id] is not None and why[movie_id][0] in (1, 2, 3)


# ------------------------------------------------ US2.3 Task4: similar movies (AC5)
def test_similar_movies_use_both_directions_best_first(hand_matrix):
    # similarity with 30: 10 -> 0.9 + 0.5, 20 -> 0.3 + 0.5, 40 -> 0.0 + 0.7, 50 -> 0 - 0.2
    similar = hand_matrix.similar_movies(30, n=10)
    assert [m for m, _ in similar] == [10, 20, 40]          # 50 is not similar (<= 0)
    assert [s for _, s in similar] == pytest.approx([1.4, 0.8, 0.7])


def test_similar_movies_are_symmetric(hand_matrix):
    a = dict(hand_matrix.similar_movies(10, n=10))
    b = dict(hand_matrix.similar_movies(30, n=10))
    assert a[30] == pytest.approx(b[10])


def test_similar_movies_n_and_never_itself(hand_matrix, matrix):
    assert len(hand_matrix.similar_movies(30, n=2)) == 2
    assert hand_matrix.similar_movies(30, n=0) == []
    for movie in (1, 6):
        ids = [m for m, _ in matrix.similar_movies(movie, n=20)]
        assert movie not in ids and len(ids) == len(set(ids))


def test_similar_movies_follow_the_taste_groups(matrix):
    """In the training data movies 1-5 are liked together, and 6-10 together."""
    assert {m for m, _ in matrix.similar_movies(1, n=4)} == {2, 3, 4, 5}
    assert {m for m, _ in matrix.similar_movies(8, n=4)} == {6, 7, 9, 10}


def test_similar_movies_same_answer_and_unknown_movie(hand_matrix):
    assert hand_matrix.similar_movies(30, n=5) == hand_matrix.similar_movies(30, n=5)
    equal = ItemMatrix(B=sp.csr_matrix(np.array([[0, 1, 1], [0, 0, 0], [0, 0, 0]], dtype=np.float32)),
                       idx_to_movie=[7, 5, 3])
    assert [m for m, _ in equal.similar_movies(7)] == [5, 3]  # ties: order of the model
    with pytest.raises(KeyError):
        hand_matrix.similar_movies(999)
