"""A real, local MLflow tracking server + Model Registry (SQLite) for the Epic 4 tests.

No DagsHub access: every test gets its own empty registry in a temporary folder.
"""
from types import SimpleNamespace

import pytest

mlflow = pytest.importorskip("mlflow")

from src.registry.connection import connect  # noqa: E402
from src.tracking.config import TrackingSettings  # noqa: E402


class ConstantModel(mlflow.pyfunc.PythonModel):
    """Smallest pyfunc model: one score per (user_id, movie_id) row."""

    def predict(self, context, model_input, params=None):
        return [1.0] * len(model_input)


BASE_TAGS = {
    "code.git_commit": "1d99bd97bec041ed6f7065db1265b2d458172dc7",
    "code.git_branch": "126-us22---task6",
    "code.git_dirty": "false",
    "data.version.data/processed": "bd31c1d7b3a54224fcf2bccd5607ecbd.dir",
    "dataset": "movielens-32m-clean",
    "evaluation": "temporal-test-train+val",
}


# Kept before the fixture below replaces it.
from src.registry import promote  # noqa: E402

_REAL_PUBLISH = promote.publish_online


@pytest.fixture(autouse=True)
def published(tmp_path, monkeypatch):
    """No test builds or uploads real files: keeps the versions the command would publish.

    The bucket is also pointed to a temporary folder, so nothing can reach the team's one.
    """
    monkeypatch.setenv("BUCKET_ENDPOINT_URL", f"file://{(tmp_path / 'bucket').as_posix()}")
    calls = []
    monkeypatch.setattr(
        promote, "publish_online",
        lambda version, params_path="params.yaml": calls.append(version) or {"model_version": version},
    )
    return calls


@pytest.fixture
def real_publish():
    return _REAL_PUBLISH


@pytest.fixture
def registry(tmp_path, monkeypatch):
    for var in ("MLFLOW_TRACKING_URI", "MLFLOW_TRACKING_USERNAME", "MLFLOW_TRACKING_PASSWORD"):
        monkeypatch.delenv(var, raising=False)
    uri = f"sqlite:///{tmp_path / 'mlflow.db'}"
    settings = TrackingSettings(uri=uri, experiment="test")
    client = connect(settings)
    exp_id = client.create_experiment("test", artifact_location=(tmp_path / "artifacts").as_uri())

    def make_run(metrics=None, tags=None, name="ranking-ease"):
        """A finished training run with metrics, version tags and a logged model."""
        with mlflow.start_run(experiment_id=exp_id, run_name=name) as run:
            mlflow.log_metrics(metrics or {"ndcg_at_10": 0.1})
            mlflow.set_tags({**BASE_TAGS, "model_name": name, **(tags or {})})
            info = mlflow.pyfunc.log_model(name="model", python_model=ConstantModel())
            mlflow.set_tag("model_uri", info.model_uri)
        return run.info.run_id

    yield SimpleNamespace(client=client, settings=settings, make_run=make_run, uri=uri)
    mlflow.set_tracking_uri(None)
