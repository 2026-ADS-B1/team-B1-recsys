"""Tests for choosing the model with environment variables (issue #26).

MLflow is replaced by a small fake module, so these tests run anywhere
(locally and in CI) without a registry and without installing mlflow.

New contract (E6): model.predict receives a DataFrame with [user_id, movie_id]
and returns one score per row.  The fake model below honours this.
"""

import sys
import types

import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from api.model_loader import ModelLoadError, load_model
from api.service import RecommenderService


@pytest.fixture(autouse=True)
def isolated_mlflow_settings(monkeypatch):
    """Same settings on every computer: no real server, no real DagsHub login."""
    for var in ("MLFLOW_TRACKING_URI", "MODEL_NAME", "MODEL_ALIAS", "PARAMS_PATH"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("MLFLOW_TRACKING_USERNAME", "test-user")
    monkeypatch.setenv("MLFLOW_TRACKING_PASSWORD", "test-token")


def install_fake_mlflow(monkeypatch, version="3", scores=None):
    """Put a fake `mlflow` module in place. It records which model was asked for.

    The fake model's predict(df) now receives a DataFrame with [user_id, movie_id]
    (the new contract) and still returns one score per row.
    """
    asked = {}

    class FakeModel:
        def predict(self, df):
            # df has columns [user_id, movie_id] – new contract
            # Default: the higher the movie_id, the better the score
            return (
                [scores.get(m, 0.0) for m in df["movie_id"]]
                if scores
                else list(df["movie_id"] * 1.0)
            )

    class FakeClient:
        def get_model_version_by_alias(self, name, alias):
            asked["name"], asked["alias"] = name, alias
            return types.SimpleNamespace(version=version)

    def fake_load_model(uri):
        asked["uri"] = uri
        return FakeModel()

    fake = types.ModuleType("mlflow")
    fake.MlflowClient = FakeClient
    fake.pyfunc = types.SimpleNamespace(load_model=fake_load_model)
    fake.set_tracking_uri = lambda uri: asked.setdefault("tracking_uri", uri)
    monkeypatch.setitem(sys.modules, "mlflow", fake)
    return asked


def test_baseline_has_no_predict_callable(monkeypatch, ratings, movies):
    """Baseline sets predict=None so the service uses the popularity fallback."""
    monkeypatch.delenv("MODEL_SOURCE", raising=False)
    model = load_model(ratings, movies, min_ratings=3)
    assert model.predict is None


def test_mlflow_model_has_a_predict_callable(monkeypatch, ratings, movies):
    """An MLflow model exposes a predict(df) callable with the new contract."""
    install_fake_mlflow(monkeypatch, version="1")
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")
    model = load_model(ratings, movies, min_ratings=3)
    assert callable(model.predict)


def test_mlflow_predict_receives_user_id_and_movie_id(monkeypatch, ratings, movies):
    """model.predict must be called with a DataFrame that has both user_id and movie_id."""

    received = {}

    class FakeModel:
        def predict(self, df):
            received["columns"] = list(df.columns)
            return list(df["movie_id"] * 1.0)

    class FakeClient:
        def get_model_version_by_alias(self, name, alias):
            return types.SimpleNamespace(version="1")

    fake = types.ModuleType("mlflow")
    fake.MlflowClient = FakeClient
    fake.set_tracking_uri = lambda uri: None
    fake.pyfunc = types.SimpleNamespace(load_model=lambda uri: FakeModel())
    monkeypatch.setitem(sys.modules, "mlflow", fake)
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")

    service = RecommenderService(ratings, movies, min_ratings=3)
    service.recommend(user_id=1, n=3)  # triggers _score_for_user → predict

    assert "user_id" in received["columns"], "predict must receive user_id"
    assert "movie_id" in received["columns"], "predict must receive movie_id"


def test_two_users_get_different_lists_with_personalized_model(
    monkeypatch, ratings, movies
):
    """Core E6 requirement: two users receive a different personalised ranking."""
    # User 1 → prefers low movie_ids; user 2 → prefers high movie_ids
    def _user_aware_scores(df):
        result = []
        for _, row in df.iterrows():
            if row["user_id"] == 1:
                # User 1 prefers lower movie_ids (score = 1000 - movie_id)
                result.append(1000.0 - row["movie_id"])
            else:
                # User 2 prefers higher movie_ids (score = movie_id * 1.0)
                result.append(row["movie_id"] * 1.0)
        return result

    class PersonalizedModel:
        def predict(self, df):
            return _user_aware_scores(df)

    class FakeClient:
        def get_model_version_by_alias(self, name, alias):
            return types.SimpleNamespace(version="99")

    fake = types.ModuleType("mlflow")
    fake.MlflowClient = FakeClient
    fake.set_tracking_uri = lambda uri: None
    fake.pyfunc = types.SimpleNamespace(
        load_model=lambda uri: PersonalizedModel()
    )
    monkeypatch.setitem(sys.modules, "mlflow", fake)
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")

    service = RecommenderService(ratings, movies, min_ratings=3)

    recs_user1 = [m["movie_id"] for m in service.recommend(user_id=1, n=5)]
    recs_user2 = [m["movie_id"] for m in service.recommend(user_id=2, n=5)]

    # They must be different (personalised)
    assert recs_user1 != recs_user2, "Two users must receive different recommendations"
    # User 1 should prefer lower movie_ids → their top movie_id < user 2's top movie_id
    assert recs_user1[0] < recs_user2[0], (
        "User 1 should prefer lower movie_ids, user 2 higher ones"
    )


def test_guest_user_always_gets_popularity_fallback(monkeypatch, ratings, movies):
    """A guest (user_id=None) always gets the popularity list, even with MLflow loaded."""
    install_fake_mlflow(monkeypatch, version="5", scores={1: 100.0, 2: 90.0})
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")

    service = RecommenderService(ratings, movies, min_ratings=3)

    # Guest request (no user_id) → popularity fallback, not personalized
    recs = service.recommend(user_id=None, n=5)
    assert len(recs) == 5
    # Scores must be in descending order
    scores = [r["score"] for r in recs]
    assert scores == sorted(scores, reverse=True)


def test_baseline_is_the_default(monkeypatch, ratings, movies):
    monkeypatch.delenv("MODEL_SOURCE", raising=False)
    model = load_model(ratings, movies, min_ratings=3)
    assert model.info["source"] == "baseline"
    assert model.label == "popularity-baseline"


def test_model_name_and_alias_come_from_environment(monkeypatch, ratings, movies):
    asked = install_fake_mlflow(monkeypatch, version="7")
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")
    monkeypatch.setenv("MODEL_NAME", "my-recommender")
    monkeypatch.setenv("MODEL_ALIAS", "challenger")

    model = load_model(ratings, movies, min_ratings=3)

    assert asked["uri"] == "models:/my-recommender@challenger"
    assert model.info == {
        "source": "mlflow",
        "name": "my-recommender",
        "alias": "challenger",
        "version": "7",
    }


def test_health_shows_the_loaded_model(monkeypatch, ratings, movies):
    install_fake_mlflow(monkeypatch, version="3")
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")
    service = RecommenderService(ratings, movies, min_ratings=3)

    with TestClient(create_app(service)) as client:
        body = client.get("/health").json()

    assert body["status"] == "ok"
    assert body["model"]["version"] == "3"
    assert body["model"]["alias"] == "champion"


def test_a_new_model_changes_the_answers_without_code_changes(
    monkeypatch, ratings, movies
):
    # Same code, two "restarts" with a different model version in the registry
    install_fake_mlflow(monkeypatch, version="1", scores={1: 9.0, 2: 8.0})
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")
    first = RecommenderService(ratings, movies, min_ratings=3)

    install_fake_mlflow(monkeypatch, version="2", scores={20: 9.0, 19: 8.0})
    second = RecommenderService(ratings, movies, min_ratings=3)

    top_first = [m["movie_id"] for m in first.recommend(user_id=1, n=20)]
    top_second = [m["movie_id"] for m in second.recommend(user_id=1, n=20)]
    assert top_first != top_second
    assert second.model_info["version"] == "2"


def test_the_answer_says_which_model_was_used(monkeypatch, ratings, movies):
    install_fake_mlflow(monkeypatch, version="4")
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")
    service = RecommenderService(ratings, movies, min_ratings=3)
    with TestClient(create_app(service)) as client:
        body = client.post("/recommend", json={"user_id": 1}).json()
    assert body["source"] == "recommender@champion v4"
    assert body["model_name"] == "recommender"
    assert body["model_version"] == "4"


def test_known_user_gets_personal_source_with_mlflow(monkeypatch, ratings, movies):
    install_fake_mlflow(monkeypatch, version="4")
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")
    service = RecommenderService(ratings, movies, min_ratings=3)
    with TestClient(create_app(service)) as client:
        body = client.post("/recommend", json={"user_id": 1}).json()
    assert body["recommendations"]
    assert all(m["source"] == "personal" for m in body["recommendations"])


def test_guest_gets_popular_source_even_with_mlflow(monkeypatch, ratings, movies):
    install_fake_mlflow(monkeypatch, version="4")
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")
    service = RecommenderService(ratings, movies, min_ratings=3)
    with TestClient(create_app(service)) as client:
        body = client.post("/recommend", json={}).json()
    assert body["model_name"] == "recommender"
    assert body["model_version"] == "4"
    assert body["recommendations"]
    assert all(m["source"] == "popular" for m in body["recommendations"])


def test_baseline_gets_popular_source_and_local_version(monkeypatch, ratings, movies):
    monkeypatch.delenv("MODEL_SOURCE", raising=False)
    service = RecommenderService(ratings, movies, min_ratings=3)
    with TestClient(create_app(service)) as client:
        body = client.post("/recommend", json={"user_id": 1}).json()
    assert body["model_name"] == "popularity-baseline"
    assert body["model_version"] == "local"
    assert body["recommendations"]
    assert all(m["source"] == "popular" for m in body["recommendations"])


def test_unknown_source_gives_a_clear_error(monkeypatch, ratings, movies):
    monkeypatch.setenv("MODEL_SOURCE", "magic")
    with pytest.raises(ModelLoadError, match="Unknown MODEL_SOURCE"):
        load_model(ratings, movies, min_ratings=3)


def test_registry_problems_give_a_clear_error(monkeypatch, ratings, movies):
    fake = types.ModuleType("mlflow")

    class BrokenClient:
        def get_model_version_by_alias(self, name, alias):
            raise RuntimeError("registry not reachable")

    fake.MlflowClient = BrokenClient

    fake.set_tracking_uri = lambda uri: None
    fake.pyfunc = types.SimpleNamespace(load_model=lambda uri: None)
    monkeypatch.setitem(sys.modules, "mlflow", fake)
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")

    with pytest.raises(ModelLoadError, match="models:/recommender@champion"):
        load_model(ratings, movies, min_ratings=3)


def test_mlflow_server_comes_from_params_yaml(monkeypatch, ratings, movies, tmp_path):
    """Issue #206: the MLflow address is read from params.yaml, not typed by hand."""
    params = tmp_path / "params.yaml"
    params.write_text(
        "serving:\n  min_ratings: 3\n"
        "tracking:\n  uri: https://mlflow.example.org\n  experiment: e\n"
        "registry:\n  model_name: team-model\n  champion_alias: best\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("PARAMS_PATH", str(params))
    asked = install_fake_mlflow(monkeypatch, version="2")
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")

    model = load_model(ratings, movies, min_ratings=3)

    assert asked["tracking_uri"] == "https://mlflow.example.org"
    assert asked["uri"] == "models:/team-model@best"
    assert model.info["name"] == "team-model"
    assert model.info["alias"] == "best"


def test_mlflow_tracking_uri_variable_wins_over_params_yaml(monkeypatch, ratings, movies):
    asked = install_fake_mlflow(monkeypatch)
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")
    monkeypatch.setenv("MLFLOW_TRACKING_URI", "http://localhost:5000")

    load_model(ratings, movies, min_ratings=3)

    assert asked["tracking_uri"] == "http://localhost:5000"
