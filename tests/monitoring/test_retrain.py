"""Tests for one-command retraining pipeline with cutoff date (Epic 5 / US5.2 Task 1).

Covers:
    - Reading retraining cutoff date and settings from params.yaml (AC2)
    - Filtering ratings strictly up to the configured cutoff date (AC2)
    - Running the full pipeline from data to scores in one command (AC1)
    - Registering the new model in MLflow Model Registry and running the US4.2 champion
      gate so a worse model never replaces the champion (AC3)
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import pandas as pd
import pytest
import yaml

mlflow = pytest.importorskip("mlflow")

from src.monitoring.retrain import (  # noqa: E402
    filter_ratings_until_date,
    load_retraining_settings,
    parse_cutoff_date,
    run_retraining_pipeline,
)
from src.registry.champion import current_champion  # noqa: E402
from src.registry.connection import connect  # noqa: E402
from src.tracking.config import TrackingSettings  # noqa: E402


def _ts(date_str: str) -> int:
    return int(datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp())


def _synthetic_ratings() -> pd.DataFrame:
    """Multi-year synthetic dataset where movies 109 & 110 are popular in train and appear in test."""
    rows = []
    for u in range(1, 21):
        if u <= 10:
            # First 10 users watch 109 & 110 early with 5.0 -> makes them the most popular in train
            order = [109, 110, 101, 102, 103, 104, 105, 106, 107, 108]
        else:
            # Next 10 users watch 109 & 110 last -> land in test, unseen in their train history
            order = [101, 102, 103, 104, 105, 106, 107, 108, 109, 110]
        for j, m in enumerate(order):
            r = 5.0 if m in (109, 110) else 2.0
            ts = _ts("2021-01-10") + j * 45 * 86400
            rows.append((u, m, r, ts))
        # Extra 2023 ratings (excluded when cutoff_date = "2022-12-31")
        rows.append((u, 201, 5.0, _ts("2023-05-01")))
        rows.append((u, 202, 4.5, _ts("2023-09-15")))
    return pd.DataFrame(rows, columns=["user_id", "movie_id", "rating", "timestamp"])


class DummyPyFunc(mlflow.pyfunc.PythonModel):
    def predict(self, context, model_input, params=None):
        return [1.0] * len(model_input)


@pytest.fixture
def local_mlflow(tmp_path, monkeypatch):
    """Isolated local SQLite MLflow tracking + registry server (zero network calls)."""
    for var in ("MLFLOW_TRACKING_URI", "MLFLOW_TRACKING_USERNAME", "MLFLOW_TRACKING_PASSWORD"):
        monkeypatch.delenv(var, raising=False)
    uri = f"sqlite:///{tmp_path / 'mlflow.db'}"
    settings = TrackingSettings(uri=uri, experiment="retrain-test")
    client = connect(settings)
    exp_id = client.create_experiment("retrain-test", artifact_location=(tmp_path / "artifacts").as_uri())

    def seed_champion(ndcg: float) -> str:
        with mlflow.start_run(experiment_id=exp_id, run_name="ranking-seed") as run:
            mlflow.log_metrics({"ndcg_at_10": ndcg})
            mlflow.set_tags(
                {
                    "code.git_commit": "1111111111111111111111111111111111111111",
                    "code.git_branch": "Epic5",
                    "code.git_dirty": "false",
                    "dataset": "movielens-32m-clean",
                    "evaluation": "temporal-test-train+val",
                    "model_name": "ranking-seed",
                }
            )
            info = mlflow.pyfunc.log_model(name="model", python_model=DummyPyFunc())
            mlflow.set_tag("model_uri", info.model_uri)
        mv = mlflow.register_model(info.model_uri, "recommender", tags={"run_id": run.info.run_id})
        client.set_registered_model_alias("recommender", "champion", mv.version)
        return str(mv.version)

    yield SimpleNamespace(client=client, settings=settings, seed_champion=seed_champion)
    mlflow.set_tracking_uri(None)


def _write_params(
    tmp_path: Path,
    *,
    cutoff_date: str | None = "2022-12-31",
    model: str = "popularity",
    tune: bool = False,
) -> Path:
    params_file = tmp_path / "params.yaml"
    cfg = {
        "tracking": {"uri": "http://unused", "experiment": "retrain-test"},
        "registry": {
            "model_name": "recommender",
            "champion_alias": "champion",
            "previous_alias": "previous-champion",
            "metric": "ndcg_at_10",
            "higher_is_better": True,
            "min_improvement": 0.0,
            "comparable_tags": ["dataset", "evaluation"],
        },
        "models": {
            "compute": {"device": "cpu"},
            "split": {
                "val_size": 0.1,
                "test_size": 0.2,
                "random_state": 42,
                "stratified_by_user": True,
                "min_user_ratings": 5,
                "temporal": True,
            },
            "evaluation": {"k": 10, "threshold": 4.0, "sample_users": None, "sample_seed": 42},
            "baselines": {"popularity": {"min_ratings": 1}},
        },
        "retraining": {
            "cutoff_date": cutoff_date,
            "model": model,
            "tune": tune,
            "report_path": str(tmp_path / "reports" / "retraining_report.json"),
        },
    }
    params_file.write_text(yaml.safe_dump(cfg, sort_keys=False), encoding="utf-8")
    return params_file


# ------------------------------------------------------- config & date filter
def test_load_retraining_settings_from_project_params():
    settings = load_retraining_settings("params.yaml")
    assert settings.model == "ease"
    assert settings.cutoff_date == "2023-10-13"
    assert settings.report_path.endswith(".json")


def test_parse_and_filter_ratings_until_cutoff_date():
    df = _synthetic_ratings()
    assert len(df) == 20 * 12

    filtered = filter_ratings_until_date(df, "2022-12-31")
    assert len(filtered) == 20 * 10
    assert int(filtered["timestamp"].max()) < _ts("2023-01-01")

    # Inclusive of exact boundary date
    _, upper = parse_cutoff_date("2023-05-01")
    same_day = filter_ratings_until_date(df, "2023-05-01")
    assert 201 in set(same_day["movie_id"])
    assert 202 not in set(same_day["movie_id"])
    assert upper == _ts("2023-05-02")

    # None keeps everything
    assert len(filter_ratings_until_date(df, None)) == len(df)


def test_filter_ratings_rejects_invalid_or_empty_cutoff():
    df = _synthetic_ratings()
    with pytest.raises(ValueError, match="Invalid cutoff_date"):
        filter_ratings_until_date(df, "not-a-date")
    with pytest.raises(ValueError, match="No ratings remain"):
        filter_ratings_until_date(df, "1990-01-01")


# -------------------------------------------- end-to-end retraining (AC1-AC3)
def test_retraining_reads_cutoff_from_params_registers_and_promotes_if_better(
    tmp_path, local_mlflow
):
    # Existing champion has very low score (0.0001) so the retrained model beats it
    old_champ = local_mlflow.seed_champion(ndcg=0.0001)
    params_file = _write_params(tmp_path, cutoff_date="2022-12-31", model="popularity")
    ratings_df = _synthetic_ratings()

    report = run_retraining_pipeline(
        config_path=params_file,
        ratings_df=ratings_df,
        enable_tracking=True,
        enable_registry=True,
        allow_dirty=True,
        tracking_settings=local_mlflow.settings,
    )

    # AC2: date read from params.yaml and ratings after 2022-12-31 excluded
    assert report["retraining_config"]["cutoff_date"] == "2022-12-31"
    assert report["data"]["ratings_before_filter"] == 240
    assert report["data"]["ratings_used"] == 200
    assert report["split_summary"]["test"]["to"] <= "2022-12-31"
    assert report["test_metrics"]["ndcg_at_10"] > 0.1

    # AC1 + AC3: run logged, registered as new version, promoted to champion
    assert report["mlflow_run_id"] is not None
    reg = report["registry"]
    assert reg is not None
    assert reg["created"] is True
    assert reg["champion_before"] == old_champ
    assert reg["promoted"] is True
    assert reg["champion_after"] == reg["version"]

    champ = current_champion(local_mlflow.client, "recommender", "champion")
    assert str(champ.version) == reg["version"]

    # Local JSON report written
    saved = json.loads((tmp_path / "reports" / "retraining_report.json").read_text(encoding="utf-8"))
    assert saved["mlflow_run_id"] == report["mlflow_run_id"]
    assert saved["registry"]["promoted"] is True


def test_retraining_never_promotes_worse_model_than_champion(tmp_path, local_mlflow):
    # Existing champion has unreachable score (0.9999) -> retrained model must be registered but rejected
    old_champ = local_mlflow.seed_champion(ndcg=0.9999)
    params_file = _write_params(tmp_path, cutoff_date="2023-12-31", model="popularity")

    report = run_retraining_pipeline(
        config_path=params_file,
        ratings_df=_synthetic_ratings(),
        enable_tracking=True,
        enable_registry=True,
        allow_dirty=True,
        tracking_settings=local_mlflow.settings,
    )

    reg = report["registry"]
    assert reg["created"] is True
    assert reg["promoted"] is False
    assert reg["champion_before"] == old_champ
    assert reg["champion_after"] == old_champ

    champ = current_champion(local_mlflow.client, "recommender", "champion")
    assert str(champ.version) == old_champ


def test_retraining_local_no_tracking_with_tuning_flag(tmp_path):
    params_file = _write_params(tmp_path, cutoff_date="2022-12-31", model="popularity", tune=True)

    report = run_retraining_pipeline(
        config_path=params_file,
        ratings_df=_synthetic_ratings(),
        enable_tracking=False,
    )

    assert report["mlflow_run_id"] is None
    assert report["registry"] is None
    assert len(report["tuning"]["trials"]) == 1
    assert report["test_metrics"]["ndcg_at_10"] >= 0.0
