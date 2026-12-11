"""Tests for period-by-period quality monitoring (Epic 5 / US5.1 Tasks 1 & 2).

Covers:
    - Splitting test ratings into consecutive time periods (Y, Q, M, fixed days, gaps)
    - Computing NDCG@10 of the model in use per period (reusing US2.2 metrics)
    - Loading the champion from a real local MLflow Model Registry (SQLite)
    - Saving each period's score and dates in MLflow (step-indexed chart + artifacts)
    - Reading min_ratings_per_period and min_ndcg_at_10 from params.yaml (AC2, AC4)
    - Flagging unreliable periods (not judged even if score is low, AC2)
    - Logging and saving warnings when a reliable period drops below threshold (AC4)
"""
from __future__ import annotations

import csv
import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest
import yaml

mlflow = pytest.importorskip("mlflow")

from src.models.popularity_ranking import PopularityRanking  # noqa: E402
from src.monitoring.quality import (  # noqa: E402
    STATUS_BELOW_THRESHOLD,
    STATUS_INSUFFICIENT_RATINGS,
    STATUS_OK,
    build_consecutive_periods,
    evaluate_periods,
    judge_periods,
    load_monitoring_settings,
    run_period_monitoring,
    split_test_into_periods,
)
from src.registry.connection import connect  # noqa: E402
from src.tracking.config import TrackingSettings  # noqa: E402
from src.tracking.runs import log_training  # noqa: E402


def _ts(date_str: str) -> int:
    return int(datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp())


def _synthetic_ratings() -> pd.DataFrame:
    """Reproducible multi-year dataset with clear user preferences across 3 years."""
    rows = []
    # 20 users, 10 ratings each spanning 2021..2023 so test ratings land across periods
    for u in range(1, 21):
        # First 8 ratings in 2020-2021 (train + val)
        for j in range(8):
            m = 100 + j + 1
            r = 5.0 if (m <= 104) else 2.0
            ts = _ts("2020-01-15") + j * 30 * 86400
            rows.append((u, m, r, ts))
        # Last 2 ratings go into test: spread across 2021, 2022, 2023 by user group
        year = 2021 + ((u - 1) % 3)
        rows.append((u, 109, 5.0, _ts(f"{year}-04-10")))
        rows.append((u, 110, 4.5, _ts(f"{year}-08-20")))
    return pd.DataFrame(rows, columns=["user_id", "movie_id", "rating", "timestamp"])


class PerfectMovieRecommender:
    """Deterministic recommender that always recommends movies 109 and 110 first."""

    name = "perfect-mock"

    def __init__(self, ranked_movies=None):
        self.ranked_movies = list(ranked_movies or [109, 110, 101, 102, 103])

    def recommend_batch(self, user_ids, n=10, exclude_seen=True):
        return {int(u): self.ranked_movies[:n] for u in user_ids}

    def predict(self, user_id, movie_id):
        if movie_id in self.ranked_movies:
            return float(len(self.ranked_movies) - self.ranked_movies.index(movie_id))
        return 0.0


class GenericPyFuncModel(mlflow.pyfunc.PythonModel):
    """Pure MLflow pyfunc model without recommend_batch (tests the adapter fallback)."""

    def predict(self, context, model_input, params=None):
        return [5.0 if int(m) in (109, 110) else 1.0 for m in model_input["movie_id"]]


@pytest.fixture
def local_mlflow(tmp_path, monkeypatch):
    """Isolated local SQLite MLflow tracking + registry server (zero network calls)."""
    for var in ("MLFLOW_TRACKING_URI", "MLFLOW_TRACKING_USERNAME", "MLFLOW_TRACKING_PASSWORD"):
        monkeypatch.delenv(var, raising=False)
    uri = f"sqlite:///{tmp_path / 'mlflow.db'}"
    settings = TrackingSettings(uri=uri, experiment="monitoring-test")
    client = connect(settings)
    client.create_experiment("monitoring-test", artifact_location=(tmp_path / "artifacts").as_uri())
    yield SimpleNamespace(client=client, settings=settings, uri=uri)
    mlflow.set_tracking_uri(None)


def _write_params(
    tmp_path: Path,
    period_freq: str = "Y",
    min_ratings_per_period: int = 1,
    min_ndcg_at_10: float = 0.08,
) -> Path:
    params_file = tmp_path / "params.yaml"
    cfg = {
        "tracking": {"uri": "http://unused", "experiment": "monitoring-test"},
        "registry": {"model_name": "recommender", "champion_alias": "champion"},
        "models": {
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
        "monitoring": {
            "period_freq": period_freq,
            "min_ratings_per_period": min_ratings_per_period,
            "min_ndcg_at_10": min_ndcg_at_10,
            "report_path": str(tmp_path / "reports" / "monitoring_quality.json"),
        },
    }
    params_file.write_text(yaml.safe_dump(cfg, sort_keys=False), encoding="utf-8")
    return params_file


# ------------------------------------------------------------ period splitting
def test_build_consecutive_periods_yearly_quarterly_monthly_and_days():
    yearly = build_consecutive_periods(_ts("2021-05-01"), _ts("2023-02-10"), period_freq="Y")
    assert [p.label for p in yearly] == ["2021", "2022", "2023"]
    assert yearly[0].start_date == "2021-01-01"
    assert yearly[0].end_date == "2021-12-31"
    assert [p.index for p in yearly] == [1, 2, 3]

    quarterly = build_consecutive_periods(_ts("2023-02-15"), _ts("2023-11-01"), period_freq="Q")
    assert [p.label for p in quarterly] == ["2023-Q1", "2023-Q2", "2023-Q3", "2023-Q4"]
    assert quarterly[1].start_date == "2023-04-01"
    assert quarterly[1].end_date == "2023-06-30"

    monthly = build_consecutive_periods(_ts("2024-01-10"), _ts("2024-03-05"), period_freq="M")
    assert [p.label for p in monthly] == ["2024-01", "2024-02", "2024-03"]
    assert monthly[1].end_date == "2024-02-29"  # leap year handled accurately

    fixed = build_consecutive_periods(_ts("2023-01-01"), _ts("2023-01-25"), period_freq="10D")
    assert len(fixed) == 3
    assert fixed[0].start_date == "2023-01-01"
    assert fixed[0].end_date == "2023-01-10"
    assert fixed[2].start_date == "2023-01-21"
    assert fixed[2].end_date == "2023-01-30"


def test_build_consecutive_periods_rejects_invalid_frequency():
    with pytest.raises(ValueError, match="Unsupported period_freq"):
        build_consecutive_periods(_ts("2023-01-01"), _ts("2023-06-01"), period_freq="INVALID")


def test_split_test_into_periods_partitions_all_rows_including_empty_gap():
    test_df = pd.DataFrame(
        {
            "user_id": [1, 2, 3],
            "movie_id": [10, 20, 30],
            "rating": [5.0, 4.0, 5.0],
            "timestamp": [_ts("2021-06-01"), _ts("2021-09-15"), _ts("2023-03-10")],
        }
    )
    sliced = split_test_into_periods(test_df, period_freq="Y")
    assert [p.label for p, _ in sliced] == ["2021", "2022", "2023"]
    assert [len(df) for _, df in sliced] == [2, 0, 1]
    assert sum(len(df) for _, df in sliced) == len(test_df)


# ----------------------------------------------------------- period evaluation
def test_evaluate_periods_computes_ndcg_per_period_and_handles_empty_periods():
    test_df = pd.DataFrame(
        {
            "user_id": [1, 1, 2, 2],
            "movie_id": [109, 110, 109, 110],
            "rating": [5.0, 4.5, 5.0, 4.5],
            "timestamp": [
                _ts("2021-03-01"),
                _ts("2021-07-01"),
                _ts("2023-04-01"),
                _ts("2023-09-01"),
            ],
        }
    )
    model = PerfectMovieRecommender([109, 110])
    result = evaluate_periods(model, test_df, period_freq="Y", k=10, threshold=4.0)

    periods = result["periods"]
    assert len(periods) == 3
    assert periods[0]["period_label"] == "2021"
    assert periods[0]["ndcg_at_10"] == pytest.approx(1.0)
    assert periods[1]["period_label"] == "2022"
    assert periods[1]["n_ratings"] == 0
    assert periods[1]["ndcg_at_10"] is None
    assert periods[2]["period_label"] == "2023"
    assert periods[2]["ndcg_at_10"] == pytest.approx(1.0)
    assert result["summary"]["n_periods"] == 3
    assert result["summary"]["n_evaluated_periods"] == 2
    assert result["summary"]["overall_ndcg_at_10"] == pytest.approx(1.0)


def test_load_monitoring_settings_from_project_params():
    settings = load_monitoring_settings("params.yaml")
    assert settings.period_freq in ("Y", "Q", "M") or settings.period_freq.endswith(("D", "W"))
    assert settings.min_ratings_per_period >= 1
    assert 0.0 < settings.min_ndcg_at_10 <= 1.0
    assert settings.report_path.endswith(".json")


def test_load_monitoring_settings_validates_thresholds(tmp_path):
    bad_ratings = _write_params(tmp_path, min_ratings_per_period=-5)
    with pytest.raises(ValueError, match="min_ratings_per_period"):
        load_monitoring_settings(bad_ratings)

    bad_score = _write_params(tmp_path, min_ndcg_at_10=1.5)
    with pytest.raises(ValueError, match="min_ndcg_at_10"):
        load_monitoring_settings(bad_score)


# -------------------------------------------- thresholds & warnings (AC2 + AC4)
def test_unreliable_periods_flagged_and_not_judged_even_with_zero_score(caplog):
    raw_periods = [
        {
            "period_index": 1,
            "period_label": "2021",
            "start_date": "2021-01-01",
            "end_date": "2021-12-31",
            "n_ratings": 5,  # below minimum -> unreliable
            "n_users": 2,
            "ndcg_at_10": 0.0,  # would fail min_score if judged, but must NOT warn!
        },
        {
            "period_index": 2,
            "period_label": "2022",
            "start_date": "2022-01-01",
            "end_date": "2022-12-31",
            "n_ratings": 0,  # empty gap -> unreliable
            "n_users": 0,
            "ndcg_at_10": None,
        },
        {
            "period_index": 3,
            "period_label": "2023",
            "start_date": "2023-01-01",
            "end_date": "2023-12-31",
            "n_ratings": 100,
            "n_users": 50,
            "ndcg_at_10": 0.12,
        },
    ]

    with caplog.at_level(logging.WARNING, logger="src.monitoring.quality"):
        judged, warnings_list = judge_periods(
            raw_periods, k=10, min_ratings_per_period=20, min_score=0.08
        )

    assert judged[0]["reliable"] is False
    assert judged[0]["status"] == STATUS_INSUFFICIENT_RATINGS
    assert judged[0]["below_threshold"] is False
    assert judged[0]["warning"] is None

    assert judged[1]["reliable"] is False
    assert judged[1]["status"] == STATUS_INSUFFICIENT_RATINGS

    assert judged[2]["reliable"] is True
    assert judged[2]["status"] == STATUS_OK
    assert judged[2]["below_threshold"] is False

    assert warnings_list == []
    assert caplog.records == []


def test_reliable_period_below_min_score_logs_warning_and_writes_to_report(tmp_path, caplog):
    ratings_df = _synthetic_ratings()
    # Recommender that predicts completely wrong movies -> NDCG@10 = 0.0
    bad_model = PerfectMovieRecommender([901, 902, 903, 904, 905])
    # In _synthetic_ratings, 2021 has 14 test ratings (7 users x 2), 2022 has 14, 2023 has 12.
    # Setting min_ratings_per_period=13 makes 2021 & 2022 reliable (drop!) and 2023 unreliable.
    params_file = _write_params(
        tmp_path,
        period_freq="Y",
        min_ratings_per_period=13,
        min_ndcg_at_10=0.08,
    )

    with caplog.at_level(logging.WARNING, logger="src.monitoring.quality"):
        report = run_period_monitoring(
            config_path=params_file,
            ratings_df=ratings_df,
            model=bad_model,
            enable_tracking=False,
        )

    assert report["summary"]["n_reliable_periods"] == 2
    assert report["summary"]["n_unreliable_periods"] == 1
    assert report["summary"]["n_warnings"] == 2
    assert report["summary"]["quality_drop_detected"] is True

    by_label = {p["period_label"]: p for p in report["periods"]}
    assert by_label["2021"]["status"] == STATUS_BELOW_THRESHOLD
    assert by_label["2021"]["below_threshold"] is True
    assert by_label["2022"]["status"] == STATUS_BELOW_THRESHOLD
    assert by_label["2023"]["status"] == STATUS_INSUFFICIENT_RATINGS
    assert by_label["2023"]["reliable"] is False
    assert by_label["2023"]["below_threshold"] is False

    # Warnings recorded both in logs and in saved JSON report
    warning_messages = [r.message for r in caplog.records if r.levelno == logging.WARNING]
    assert len(warning_messages) == 2
    assert "2021" in warning_messages[0]
    assert "2022" in warning_messages[1]

    saved = json.loads((tmp_path / "reports" / "monitoring_quality.json").read_text(encoding="utf-8"))
    assert len(saved["warnings"]) == 2
    assert {w["period_label"] for w in saved["warnings"]} == {"2021", "2022"}
    assert saved["monitoring_config"]["min_ratings_per_period"] == 13
    assert saved["monitoring_config"]["min_ndcg_at_10"] == pytest.approx(0.08)


def test_mlflow_run_records_drop_tags_and_thresholds(tmp_path, local_mlflow, caplog):
    ratings_df = _synthetic_ratings()
    params_file = _write_params(
        tmp_path,
        period_freq="Y",
        min_ratings_per_period=10,
        min_ndcg_at_10=0.5,
    )
    bad_model = PerfectMovieRecommender([901, 902, 903])

    with caplog.at_level(logging.WARNING, logger="src.monitoring.quality"):
        report = run_period_monitoring(
            config_path=params_file,
            ratings_df=ratings_df,
            model=bad_model,
            enable_tracking=True,
            tracking_settings=local_mlflow.settings,
        )

    run = local_mlflow.client.get_run(report["mlflow_run_id"])
    assert run.data.params["min_ratings_per_period"] == "10"
    assert run.data.params["min_ndcg_at_10"] == "0.5"
    assert run.data.tags["monitoring.quality_drop_detected"] == "true"
    assert run.data.tags["monitoring.warnings_count"] == "3"
    assert run.data.metrics["n_warnings"] == 3.0
    assert run.data.metrics["n_reliable_periods"] == 3.0


# -------------------------------------------------- MLflow end-to-end (AC1+AC3)
def test_run_period_monitoring_loads_champion_and_logs_time_series_to_mlflow(
    tmp_path, local_mlflow
):
    params_file = _write_params(tmp_path, period_freq="Y")
    ratings_df = _synthetic_ratings()

    # 1. Train & log a recommender model using the team's US3.2 helper, then register as champion
    trained = PerfectMovieRecommender([109, 110, 101, 102, 103])
    example = ratings_df[["user_id", "movie_id"]].head(5)
    train_run_id = log_training(
        trained,
        model_name="ranking-mock",
        params={"kind": "mock"},
        seed=42,
        metrics={"ndcg_at_10": 0.99},
        example=example,
        settings=local_mlflow.settings,
    )
    model_uri = local_mlflow.client.get_run(train_run_id).data.tags["model_uri"]
    mv = mlflow.register_model(model_uri=model_uri, name="recommender")
    local_mlflow.client.set_registered_model_alias("recommender", "champion", mv.version)

    # 2. Run period monitoring against the registered champion
    report = run_period_monitoring(
        config_path=params_file,
        ratings_df=ratings_df,
        model_source="mlflow",
        enable_tracking=True,
        tracking_settings=local_mlflow.settings,
    )

    # Verify report structure and scores
    assert report["model"]["source"] == "mlflow"
    assert report["model"]["name"] == "recommender"
    assert report["model"]["alias"] == "champion"
    assert report["model"]["version"] == str(mv.version)
    assert len(report["periods"]) == 3
    assert [p["period_label"] for p in report["periods"]] == ["2021", "2022", "2023"]
    for p in report["periods"]:
        assert p["n_ratings"] > 0
        assert p["ndcg_at_10"] == pytest.approx(1.0)

    # Verify local JSON report written
    out_file = tmp_path / "reports" / "monitoring_quality.json"
    assert out_file.exists()
    saved_report = json.loads(out_file.read_text(encoding="utf-8"))
    assert saved_report["mlflow_run_id"] == report["mlflow_run_id"]

    # Verify MLflow run has step-indexed NDCG@10 series + period dates + artifacts (AC3)
    run_id = report["mlflow_run_id"]
    assert run_id is not None
    run = local_mlflow.client.get_run(run_id)
    assert run.data.tags["purpose"] == "quality-monitoring"
    assert run.data.tags["user_story"] == "US5.1"
    assert run.data.tags["monitoring.model_version"] == str(mv.version)
    assert "monitoring.period_dates" in run.data.tags
    period_dates = json.loads(run.data.tags["monitoring.period_dates"])
    assert period_dates == {
        "1": "2021-01-01..2021-12-31",
        "2": "2022-01-01..2022-12-31",
        "3": "2023-01-01..2023-12-31",
    }

    history = local_mlflow.client.get_metric_history(run_id, "period_ndcg_at_10")
    assert [(m.step, m.value) for m in history] == [(1, 1.0), (2, 1.0), (3, 1.0)]
    assert run.data.metrics["overall_ndcg_at_10"] == pytest.approx(1.0)
    assert run.data.metrics["n_periods"] == 3.0

    # Verify CSV and JSON artifacts stored in the MLflow run with dates & scores
    artifacts_dir = Path(mlflow.artifacts.download_artifacts(run_id=run_id, artifact_path="monitoring"))
    csv_file = artifacts_dir / "monitoring_periods.csv"
    assert csv_file.exists()
    with open(csv_file, encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    assert len(rows) == 3
    assert rows[0]["start_date"] == "2021-01-01"
    assert rows[0]["end_date"] == "2021-12-31"
    assert float(rows[0]["ndcg_at_10"]) == pytest.approx(1.0)


def test_run_period_monitoring_supports_generic_pyfunc_champion(tmp_path, local_mlflow):
    params_file = _write_params(tmp_path, period_freq="Y")
    ratings_df = _synthetic_ratings()

    # Log a raw MLflow pyfunc model without recommend_batch
    mlflow.set_experiment("monitoring-test")
    with mlflow.start_run(run_name="generic-pyfunc"):
        info = mlflow.pyfunc.log_model(name="model", python_model=GenericPyFuncModel())
    mv = mlflow.register_model(model_uri=info.model_uri, name="recommender")
    local_mlflow.client.set_registered_model_alias("recommender", "champion", mv.version)

    report = run_period_monitoring(
        config_path=params_file,
        ratings_df=ratings_df,
        model_source="mlflow",
        enable_tracking=False,
        tracking_settings=local_mlflow.settings,
    )
    assert len(report["periods"]) == 3
    assert all(p["ndcg_at_10"] is not None and p["ndcg_at_10"] >= 0.0 for p in report["periods"])


def test_run_period_monitoring_baseline_fallback_and_sample_users(tmp_path):
    params_file = _write_params(tmp_path, period_freq="Y")
    ratings_df = _synthetic_ratings()

    report = run_period_monitoring(
        config_path=params_file,
        ratings_df=ratings_df,
        model_source="baseline",
        sample_users=10,
        enable_tracking=False,
    )
    assert report["model"]["source"] == "baseline"
    assert report["evaluation_config"]["users_evaluated"] == 10
    assert report["summary"]["n_periods"] >= 1
    assert isinstance(PopularityRanking(min_ratings=1), PopularityRanking)
    assert np.isfinite(report["summary"]["overall_ndcg_at_10"])
