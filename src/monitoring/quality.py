"""Period-by-period recommendation quality monitoring (Epic 5 / US5.1).

    python -m src.monitoring.quality                        # champion from MLflow, logs to MLflow
    python -m src.monitoring.quality --no-tracking          # local report only
    python -m src.monitoring.quality --period-freq Q        # override period frequency (Y, Q, M, 90D...)
    python -m src.monitoring.quality --model-source baseline

Protocol:
    1. Load the team's clean MovieLens 32M ratings (US1.3) and apply the exact same
       per-user temporal split used by US2.2 (`src/models/split.py`).
    2. Partition the TEST ratings into consecutive time periods (year, quarter,
       month, or fixed-day window configured in `params.yaml -> monitoring.period_freq`).
    3. Load the model in use (the MLflow Model Registry `champion` by default) and
       compute NDCG@K (plus Precision@K and Recall@K) for every period using the
       shared evaluation functions of US2.2 (`src/models/ranking_eval.py`).
    4. Flag periods with fewer than `monitoring.min_ratings_per_period` ratings as
       unreliable (not used to judge the model, AC2), and log + record a warning
       whenever a reliable period drops below `monitoring.min_ndcg_at_10` (AC4).
    5. Save each period's score together with its start/end dates in MLflow
       (step-indexed metrics for the evolution chart + CSV/JSON period artifacts, AC3)
       and write the report to `reports/monitoring_quality.json`.
"""
from __future__ import annotations

import argparse
import calendar
import csv
import json
import logging
import re
import sys
import tempfile
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple, Union

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import yaml  # noqa: E402

from src.models.clean_data import clean_data_dir, load_clean_ratings  # noqa: E402
from src.models.popularity_ranking import PopularityRanking  # noqa: E402
from src.models.ranking_eval import (  # noqa: E402
    evaluation_users,
    per_user_ranking_metrics,
    recommend_top_k,
    split_summary,
    summarise,
)
from src.models.reference import PopularityReferenceModel  # noqa: E402
from src.models.split import load_split_params, train_val_test_split_ratings  # noqa: E402
from src.registry.champion import current_champion  # noqa: E402
from src.registry.connection import connect, registry_settings  # noqa: E402
from src.tracking.config import TrackingSettings, configure, load_settings  # noqa: E402
from src.tracking.runs import flatten_params, run_model_uri  # noqa: E402
from src.tracking.versions import version_tags  # noqa: E402

logger = logging.getLogger(__name__)

DEFAULT_PERIOD_FREQ = "Y"
DEFAULT_MIN_RATINGS_PER_PERIOD = 500
DEFAULT_MIN_NDCG_AT_10 = 0.08
DEFAULT_REPORT_PATH = "reports/monitoring_quality.json"
MAX_TAG_LENGTH = 5000

STATUS_OK = "ok"
STATUS_INSUFFICIENT_RATINGS = "insufficient_ratings"
STATUS_BELOW_THRESHOLD = "below_threshold"

_WINDOW_RE = re.compile(r"^(\d+)([DW])$")


@dataclass(frozen=True)
class MonitoringSettings:
    """Settings read from `params.yaml -> monitoring`."""

    period_freq: str = DEFAULT_PERIOD_FREQ
    min_ratings_per_period: int = DEFAULT_MIN_RATINGS_PER_PERIOD
    min_ndcg_at_10: float = DEFAULT_MIN_NDCG_AT_10
    report_path: str = DEFAULT_REPORT_PATH
    experiment: Optional[str] = None


@dataclass(frozen=True)
class TimePeriod:
    """One consecutive calendar or fixed-width time window."""

    index: int
    label: str
    start_date: str  # YYYY-MM-DD (UTC, inclusive)
    end_date: str    # YYYY-MM-DD (UTC, inclusive)
    start_ts: int    # Unix epoch seconds (inclusive)
    end_ts: int      # Unix epoch seconds (exclusive upper bound)


# --------------------------------------------------------------------- config
def load_monitoring_settings(params_path: Union[str, Path] = "params.yaml") -> MonitoringSettings:
    """Read the `monitoring` section of params.yaml merged over defaults."""
    cfg: Dict[str, Any] = {}
    path = Path(params_path)
    if path.exists():
        with open(path, "r", encoding="utf-8") as f:
            cfg = (yaml.safe_load(f) or {}).get("monitoring", {}) or {}

    min_ratings = int(cfg.get("min_ratings_per_period", DEFAULT_MIN_RATINGS_PER_PERIOD))
    min_score = float(cfg.get("min_ndcg_at_10", DEFAULT_MIN_NDCG_AT_10))
    if min_ratings < 0:
        raise ValueError(f"monitoring.min_ratings_per_period must be >= 0, got {min_ratings}")
    if not (0.0 <= min_score <= 1.0):
        raise ValueError(f"monitoring.min_ndcg_at_10 must be in [0, 1], got {min_score}")

    return MonitoringSettings(
        period_freq=str(cfg.get("period_freq", DEFAULT_PERIOD_FREQ)).strip(),
        min_ratings_per_period=min_ratings,
        min_ndcg_at_10=min_score,
        report_path=str(cfg.get("report_path", DEFAULT_REPORT_PATH)),
        experiment=cfg.get("experiment"),
    )


def _load_full_config(params_path: Union[str, Path] = "params.yaml") -> Dict[str, Any]:
    path = Path(params_path)
    if not path.exists():
        return {}
    with open(path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


# ------------------------------------------------------------ period splitting
def _utc_epoch(dt: datetime) -> int:
    return int(dt.replace(tzinfo=timezone.utc).timestamp())


def build_consecutive_periods(
    min_ts: int,
    max_ts: int,
    period_freq: str = DEFAULT_PERIOD_FREQ,
) -> List[TimePeriod]:
    """Build consecutive, non-overlapping UTC time periods covering [min_ts, max_ts].

    Supported `period_freq` values:
        - "Y", "YS", "YE" : consecutive calendar years
        - "Q", "QS", "QE" : consecutive calendar quarters
        - "M", "MS", "ME" : consecutive calendar months
        - "<N>D", "<N>W"  : consecutive N-day or N-week windows starting at min_ts date
    """
    if max_ts < min_ts:
        raise ValueError(f"max_ts ({max_ts}) must be >= min_ts ({min_ts})")

    freq = str(period_freq).strip().upper()
    start_dt = datetime.fromtimestamp(int(min_ts), tz=timezone.utc)
    end_dt = datetime.fromtimestamp(int(max_ts), tz=timezone.utc)
    periods: List[TimePeriod] = []

    if freq in ("Y", "YS", "YE"):
        idx = 1
        for year in range(start_dt.year, end_dt.year + 1):
            p_start = datetime(year, 1, 1, tzinfo=timezone.utc)
            p_next = datetime(year + 1, 1, 1, tzinfo=timezone.utc)
            periods.append(
                TimePeriod(
                    index=idx,
                    label=f"{year}",
                    start_date=f"{year:04d}-01-01",
                    end_date=f"{year:04d}-12-31",
                    start_ts=_utc_epoch(p_start),
                    end_ts=_utc_epoch(p_next),
                )
            )
            idx += 1
        return periods

    if freq in ("Q", "QS", "QE"):
        y, q = start_dt.year, (start_dt.month - 1) // 3 + 1
        end_yq = (end_dt.year, (end_dt.month - 1) // 3 + 1)
        idx = 1
        while (y, q) <= end_yq:
            m_start = (q - 1) * 3 + 1
            m_end = m_start + 2
            last_day = calendar.monthrange(y, m_end)[1]
            p_start = datetime(y, m_start, 1, tzinfo=timezone.utc)
            ny, nm = (y + 1, 1) if m_end == 12 else (y, m_end + 1)
            p_next = datetime(ny, nm, 1, tzinfo=timezone.utc)
            periods.append(
                TimePeriod(
                    index=idx,
                    label=f"{y:04d}-Q{q}",
                    start_date=f"{y:04d}-{m_start:02d}-01",
                    end_date=f"{y:04d}-{m_end:02d}-{last_day:02d}",
                    start_ts=_utc_epoch(p_start),
                    end_ts=_utc_epoch(p_next),
                )
            )
            idx += 1
            y, q = (y + 1, 1) if q == 4 else (y, q + 1)
        return periods

    if freq in ("M", "MS", "ME"):
        y, m = start_dt.year, start_dt.month
        end_ym = (end_dt.year, end_dt.month)
        idx = 1
        while (y, m) <= end_ym:
            last_day = calendar.monthrange(y, m)[1]
            p_start = datetime(y, m, 1, tzinfo=timezone.utc)
            ny, nm = (y + 1, 1) if m == 12 else (y, m + 1)
            p_next = datetime(ny, nm, 1, tzinfo=timezone.utc)
            periods.append(
                TimePeriod(
                    index=idx,
                    label=f"{y:04d}-{m:02d}",
                    start_date=f"{y:04d}-{m:02d}-01",
                    end_date=f"{y:04d}-{m:02d}-{last_day:02d}",
                    start_ts=_utc_epoch(p_start),
                    end_ts=_utc_epoch(p_next),
                )
            )
            idx += 1
            y, m = (y + 1, 1) if m == 12 else (y, m + 1)
        return periods

    match = _WINDOW_RE.match(freq)
    if match:
        amount = int(match.group(1))
        unit = match.group(2)
        if amount <= 0:
            raise ValueError(f"period_freq window must be positive, got '{period_freq}'")
        delta = timedelta(days=amount * (7 if unit == "W" else 1))
        cur = datetime(start_dt.year, start_dt.month, start_dt.day, tzinfo=timezone.utc)
        idx = 1
        while _utc_epoch(cur) <= int(max_ts):
            nxt = cur + delta
            inclusive_end = nxt - timedelta(days=1)
            s_str = cur.strftime("%Y-%m-%d")
            e_str = inclusive_end.strftime("%Y-%m-%d")
            periods.append(
                TimePeriod(
                    index=idx,
                    label=f"{s_str}..{e_str}",
                    start_date=s_str,
                    end_date=e_str,
                    start_ts=_utc_epoch(cur),
                    end_ts=_utc_epoch(nxt),
                )
            )
            idx += 1
            cur = nxt
        return periods

    raise ValueError(
        f"Unsupported period_freq '{period_freq}'. Use 'Y', 'Q', 'M', or '<N>D'/'<N>W' (e.g. '90D')."
    )


def split_test_into_periods(
    test_df: pd.DataFrame,
    period_freq: str = DEFAULT_PERIOD_FREQ,
) -> List[Tuple[TimePeriod, pd.DataFrame]]:
    """Partition `test_df` into consecutive time periods ordered chronologically."""
    if test_df is None or test_df.empty:
        raise ValueError("test_df cannot be empty or None")
    if "timestamp" not in test_df.columns:
        raise ValueError("test_df must contain a 'timestamp' column")

    ts = test_df["timestamp"].to_numpy(dtype=np.int64)
    periods = build_consecutive_periods(int(ts.min()), int(ts.max()), period_freq=period_freq)
    edges = np.array([p.start_ts for p in periods] + [periods[-1].end_ts], dtype=np.int64)
    # bin_idx in [0, len(periods) - 1]
    bin_idx = np.searchsorted(edges, ts, side="right") - 1
    bin_idx = np.clip(bin_idx, 0, len(periods) - 1)

    grouped: List[Tuple[TimePeriod, pd.DataFrame]] = []
    for i, period in enumerate(periods):
        mask = bin_idx == i
        slice_df = test_df.loc[mask].copy().reset_index(drop=True)
        grouped.append((period, slice_df))
    return grouped


# --------------------------------------------------------------- model loading
class _PyFuncTopKAdapter:
    """Wrap any MLflow PyFuncModel exposing `.predict(df)` into `recommend_batch`."""

    def __init__(
        self,
        pyfunc_model: Any,
        candidate_movies: Sequence[int],
        seen_by_user: Optional[Dict[int, set[int]]] = None,
    ) -> None:
        self.pyfunc_model = pyfunc_model
        self.candidate_movies = [int(m) for m in sorted(set(candidate_movies))]
        self.seen_by_user = seen_by_user or {}

    def recommend_batch(
        self,
        user_ids: Iterable[int],
        n: int = 10,
        exclude_seen: bool = True,
    ) -> Dict[int, List[int]]:
        out: Dict[int, List[int]] = {}
        for uid in user_ids:
            u = int(uid)
            seen = self.seen_by_user.get(u, set()) if exclude_seen else set()
            candidates = [m for m in self.candidate_movies if m not in seen]
            if not candidates:
                out[u] = []
                continue
            pairs = pd.DataFrame({"user_id": [u] * len(candidates), "movie_id": candidates})
            raw = self.pyfunc_model.predict(pairs)
            if isinstance(raw, pd.DataFrame):
                scores = raw.iloc[:, 0].to_numpy(dtype=float)
            else:
                scores = np.asarray(raw, dtype=float)
            # Stable descending sort with deterministic movie_id tie-break
            order = sorted(range(len(candidates)), key=lambda i: (-scores[i], candidates[i]))
            out[u] = [candidates[i] for i in order[:n]]
        return out


def _unwrap_pyfunc_model(loaded: Any) -> Any:
    """Return the underlying recommender saved by src.tracking.runs when available."""
    impl = getattr(loaded, "_model_impl", None)
    py_model = getattr(impl, "python_model", None)
    inner = getattr(py_model, "model", None)
    if inner is not None and (hasattr(inner, "recommend_batch") or hasattr(inner, "recommend")):
        return inner
    return loaded


def _seen_movies_map(train_val_df: Optional[pd.DataFrame]) -> Dict[int, set[int]]:
    if train_val_df is None or train_val_df.empty:
        return {}
    return {
        int(uid): set(group["movie_id"].astype(int).tolist())
        for uid, group in train_val_df.groupby("user_id")
    }


def load_model_in_use(
    params_path: Union[str, Path] = "params.yaml",
    *,
    model_source: str = "mlflow",
    train_val_df: Optional[pd.DataFrame] = None,
    tracking_settings: Optional[TrackingSettings] = None,
) -> Tuple[Any, Dict[str, Any]]:
    """Load the model currently in use (MLflow champion by default, or baseline)."""
    source = model_source.strip().lower()
    if source == "baseline":
        if train_val_df is None or train_val_df.empty:
            raise ValueError("train_val_df is required when model_source='baseline'")
        min_ratings = PopularityReferenceModel.from_config(params_path).min_ratings
        model = PopularityRanking(min_ratings=min_ratings, device="cpu").fit(train_val_df)
        info = {
            "source": "baseline",
            "name": "popularity-baseline",
            "alias": None,
            "version": "local",
            "run_id": None,
        }
        return model, info

    if source != "mlflow":
        raise ValueError(f"Unknown model_source '{model_source}'. Use 'mlflow' or 'baseline'.")

    import mlflow.pyfunc

    reg_cfg = registry_settings(params_path)
    model_name = str(reg_cfg["model_name"])
    alias = str(reg_cfg["champion_alias"])
    client = connect(tracking_settings or load_settings(params_path))
    champ = current_champion(client, model_name, alias)
    if champ is None:
        raise RuntimeError(
            f"No model version has alias '{alias}' for '{model_name}' in MLflow. "
            "Register and promote a model first (US4.1 / US4.2)."
        )

    uri = f"models:/{model_name}@{alias}"
    try:
        loaded = mlflow.pyfunc.load_model(uri)
    except Exception:
        fallback_uri = run_model_uri(champ.run_id) if champ.run_id else champ.source
        loaded = mlflow.pyfunc.load_model(fallback_uri)
        uri = fallback_uri

    model = _unwrap_pyfunc_model(loaded)
    if not (hasattr(model, "recommend_batch") or hasattr(model, "recommend")):
        candidates = (
            train_val_df["movie_id"].unique().tolist()
            if train_val_df is not None and not train_val_df.empty
            else []
        )
        model = _PyFuncTopKAdapter(model, candidates, seen_by_user=_seen_movies_map(train_val_df))

    info = {
        "source": "mlflow",
        "name": model_name,
        "alias": alias,
        "version": str(champ.version),
        "run_id": champ.run_id,
        "model_uri": uri,
        "model_type": (champ.tags or {}).get("model_type"),
    }
    return model, info


# ----------------------------------------------------------- period evaluation
def judge_periods(
    periods: Sequence[Dict[str, Any]],
    *,
    k: int = 10,
    min_ratings_per_period: int = DEFAULT_MIN_RATINGS_PER_PERIOD,
    min_score: float = DEFAULT_MIN_NDCG_AT_10,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Flag unreliable periods (AC2) and emit warnings on quality drops (AC4).

    - Periods with `n_ratings < min_ratings_per_period` (or no score) are marked
      `reliable=False`, `status="insufficient_ratings"`, and are never judged as a
      quality drop.
    - Reliable periods with `ndcg_at_{k} < min_score` are marked
      `status="below_threshold"`, `below_threshold=True`, emit a `WARNING` log, and
      append a structured warning entry to the returned `warnings` list.
    """
    if min_ratings_per_period < 0:
        raise ValueError(f"min_ratings_per_period must be >= 0, got {min_ratings_per_period}")
    if not (0.0 <= min_score <= 1.0):
        raise ValueError(f"min_score must be in [0, 1], got {min_score}")

    ndcg_key = f"ndcg_at_{k}"
    judged: List[Dict[str, Any]] = []
    warnings_list: List[Dict[str, Any]] = []

    for period in periods:
        entry = dict(period)
        n_ratings = int(entry.get("n_ratings", 0))
        score = entry.get(ndcg_key)
        label = entry["period_label"]
        start_date = entry["start_date"]
        end_date = entry["end_date"]

        if score is None or n_ratings < min_ratings_per_period:
            entry["reliable"] = False
            entry["status"] = STATUS_INSUFFICIENT_RATINGS
            entry["below_threshold"] = False
            entry["warning"] = None
            logger.info(
                "Period %s (%s..%s) flagged as unreliable: %d ratings < minimum %d (not judged).",
                label,
                start_date,
                end_date,
                n_ratings,
                min_ratings_per_period,
            )
        elif float(score) < min_score:
            msg = (
                f"Quality drop detected in period {label} ({start_date}..{end_date}): "
                f"{ndcg_key}={float(score):.4f} < minimum {min_score:.4f} "
                f"(n_ratings={n_ratings})"
            )
            entry["reliable"] = True
            entry["status"] = STATUS_BELOW_THRESHOLD
            entry["below_threshold"] = True
            entry["warning"] = msg
            logger.warning(msg)
            warnings_list.append(
                {
                    "period_index": int(entry["period_index"]),
                    "period_label": label,
                    "start_date": start_date,
                    "end_date": end_date,
                    "metric": ndcg_key,
                    "score": float(score),
                    "min_score": float(min_score),
                    "n_ratings": n_ratings,
                    "message": msg,
                }
            )
        else:
            entry["reliable"] = True
            entry["status"] = STATUS_OK
            entry["below_threshold"] = False
            entry["warning"] = None

        judged.append(entry)

    return judged, warnings_list


def evaluate_periods(
    model: Any,
    test_df: pd.DataFrame,
    *,
    period_freq: str = DEFAULT_PERIOD_FREQ,
    k: int = 10,
    threshold: float = 4.0,
    min_ratings_per_period: int = 0,
    min_score: float = 0.0,
) -> Dict[str, Any]:
    """Compute NDCG@K per consecutive test period and judge against thresholds."""
    period_slices = split_test_into_periods(test_df, period_freq=period_freq)
    all_users = test_df["user_id"].unique()
    recommendations = recommend_top_k(model, all_users, k=k)

    overall_per_user = per_user_ranking_metrics(
        model, test_df, k=k, threshold=threshold, recommendations=recommendations
    )
    overall_metrics = summarise(overall_per_user, k=k)

    ndcg_key = f"ndcg_at_{k}"
    prec_key = f"precision_at_{k}"
    rec_key = f"recall_at_{k}"

    raw_results: List[Dict[str, Any]] = []
    for period, p_df in period_slices:
        entry: Dict[str, Any] = {
            "period_index": period.index,
            "period_label": period.label,
            "start_date": period.start_date,
            "end_date": period.end_date,
            "n_ratings": int(len(p_df)),
            "n_users": int(p_df["user_id"].nunique()) if not p_df.empty else 0,
        }
        if p_df.empty:
            entry[ndcg_key] = None
            entry[prec_key] = None
            entry[rec_key] = None
        else:
            p_per_user = per_user_ranking_metrics(
                model, p_df, k=k, threshold=threshold, recommendations=recommendations
            )
            p_summary = summarise(p_per_user, k=k)
            entry[ndcg_key] = p_summary[ndcg_key]
            entry[prec_key] = p_summary[prec_key]
            entry[rec_key] = p_summary[rec_key]
        raw_results.append(entry)

    results, warnings_list = judge_periods(
        raw_results,
        k=k,
        min_ratings_per_period=min_ratings_per_period,
        min_score=min_score,
    )

    evaluated_scores = [r[ndcg_key] for r in results if r[ndcg_key] is not None]
    reliable_scores = [r[ndcg_key] for r in results if r["reliable"] and r[ndcg_key] is not None]
    unreliable_count = sum(1 for r in results if not r["reliable"])

    summary: Dict[str, Any] = {
        "n_periods": len(results),
        "n_evaluated_periods": len(evaluated_scores),
        "n_reliable_periods": len(reliable_scores),
        "n_unreliable_periods": unreliable_count,
        "n_warnings": len(warnings_list),
        "quality_drop_detected": len(warnings_list) > 0,
        f"overall_{ndcg_key}": overall_metrics[ndcg_key],
        f"overall_{prec_key}": overall_metrics[prec_key],
        f"overall_{rec_key}": overall_metrics[rec_key],
        "overall_n_users": overall_metrics["n_users"],
    }
    if evaluated_scores:
        summary[f"mean_period_{ndcg_key}"] = round(float(np.mean(evaluated_scores)), 4)
        summary[f"min_period_{ndcg_key}"] = round(float(np.min(evaluated_scores)), 4)
        summary[f"max_period_{ndcg_key}"] = round(float(np.max(evaluated_scores)), 4)
    if reliable_scores:
        summary[f"mean_reliable_period_{ndcg_key}"] = round(float(np.mean(reliable_scores)), 4)
        summary[f"min_reliable_period_{ndcg_key}"] = round(float(np.min(reliable_scores)), 4)
        summary[f"max_reliable_period_{ndcg_key}"] = round(float(np.max(reliable_scores)), 4)

    return {
        "periods": results,
        "warnings": warnings_list,
        "summary": summary,
        "overall": overall_metrics,
    }


# -------------------------------------------------------------- MLflow logging
def _write_periods_csv(periods: Sequence[Dict[str, Any]], path: Path, k: int) -> None:
    ndcg_key = f"ndcg_at_{k}"
    prec_key = f"precision_at_{k}"
    rec_key = f"recall_at_{k}"
    fieldnames = [
        "period_index",
        "period_label",
        "start_date",
        "end_date",
        "n_ratings",
        "n_users",
        ndcg_key,
        prec_key,
        rec_key,
        "reliable",
        "status",
        "below_threshold",
        "warning",
    ]
    with open(path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for row in periods:
            writer.writerow({col: row.get(col) for col in fieldnames})


def log_monitoring_run(
    report: Dict[str, Any],
    *,
    k: int = 10,
    data_paths: Optional[Iterable[str]] = None,
    settings: Optional[TrackingSettings] = None,
    repo_root: str = ".",
) -> str:
    """Save per-period scores and dates as an MLflow run so the UI renders a chart."""
    import mlflow

    tracking = configure(settings or load_settings())
    mlflow.set_experiment(tracking.experiment)

    model_info = report.get("model", {})
    periods = report.get("periods", [])
    summary = report.get("summary", {})
    ndcg_key = f"ndcg_at_{k}"
    prec_key = f"precision_at_{k}"
    rec_key = f"recall_at_{k}"

    run_name = f"monitoring-{model_info.get('name', 'model')}-v{model_info.get('version', 'unknown')}"
    versions = version_tags(data_paths, repo_root=repo_root)

    period_dates_map = {
        str(p["period_index"]): f"{p['start_date']}..{p['end_date']}"
        for p in periods
    }
    period_dates_json = json.dumps(period_dates_map, separators=(",", ":"))

    warnings_list = report.get("warnings", [])
    tags: Dict[str, str] = {
        **versions,
        "purpose": "quality-monitoring",
        "user_story": "US5.1",
        "monitoring.model_name": str(model_info.get("name", "unknown")),
        "monitoring.model_alias": str(model_info.get("alias") or "none"),
        "monitoring.model_version": str(model_info.get("version", "unknown")),
        "monitoring.model_source": str(model_info.get("source", "unknown")),
        "monitoring.period_freq": str(report.get("monitoring_config", {}).get("period_freq", "")),
        "monitoring.quality_drop_detected": str(bool(warnings_list)).lower(),
        "monitoring.warnings_count": str(len(warnings_list)),
    }
    if model_info.get("run_id"):
        tags["monitoring.model_run_id"] = str(model_info["run_id"])
    if len(period_dates_json) <= MAX_TAG_LENGTH:
        tags["monitoring.period_dates"] = period_dates_json

    params_payload = {
        "period_freq": report.get("monitoring_config", {}).get("period_freq"),
        "min_ratings_per_period": report.get("monitoring_config", {}).get("min_ratings_per_period"),
        "min_ndcg_at_10": report.get("monitoring_config", {}).get("min_ndcg_at_10"),
        "k": k,
        "threshold": report.get("evaluation_config", {}).get("threshold"),
        "n_periods": len(periods),
        "first_period_start": periods[0]["start_date"] if periods else "none",
        "last_period_end": periods[-1]["end_date"] if periods else "none",
        "model_name": model_info.get("name"),
        "model_version": model_info.get("version"),
        "split": report.get("split_config", {}),
    }

    with mlflow.start_run(run_name=run_name) as run:
        mlflow.set_tags(tags)
        mlflow.log_params(flatten_params(params_payload))

        # Step-indexed series: MLflow / DagsHub automatically charts these across periods.
        for p in periods:
            step = int(p["period_index"])
            mlflow.log_metric("period_n_ratings", float(p["n_ratings"]), step=step)
            mlflow.log_metric("period_n_users", float(p["n_users"]), step=step)
            mlflow.log_metric("period_reliable", 1.0 if p.get("reliable") else 0.0, step=step)
            if p.get(ndcg_key) is not None:
                mlflow.log_metric(f"period_{ndcg_key}", float(p[ndcg_key]), step=step)
                mlflow.log_metric(f"period_{prec_key}", float(p[prec_key]), step=step)
                mlflow.log_metric(f"period_{rec_key}", float(p[rec_key]), step=step)

        # Summary scalar metrics on the run
        summary_metrics = {
            key: float(val)
            for key, val in summary.items()
            if isinstance(val, (int, float))
        }
        if summary_metrics:
            mlflow.log_metrics(summary_metrics)

        # Structured artifacts with exact start/end dates alongside every score
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            csv_path = tmp_dir / "monitoring_periods.csv"
            json_path = tmp_dir / "monitoring_quality.json"
            _write_periods_csv(periods, csv_path, k=k)
            json_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
            mlflow.log_artifact(str(csv_path), artifact_path="monitoring")
            mlflow.log_artifact(str(json_path), artifact_path="monitoring")

        return run.info.run_id


# ------------------------------------------------------------------ pipeline
def run_period_monitoring(
    config_path: Union[str, Path] = "params.yaml",
    *,
    ratings_df: Optional[pd.DataFrame] = None,
    model: Optional[Any] = None,
    model_info: Optional[Dict[str, Any]] = None,
    model_source: str = "mlflow",
    period_freq: Optional[str] = None,
    min_ratings_per_period: Optional[int] = None,
    min_score: Optional[float] = None,
    sample_users: Optional[int] = None,
    enable_tracking: bool = True,
    tracking_settings: Optional[TrackingSettings] = None,
    report_path: Optional[Union[str, Path]] = None,
) -> Dict[str, Any]:
    """Run period-by-period NDCG@K monitoring on the US2.2 temporal test split."""
    cfg = _load_full_config(config_path)
    mon_cfg = load_monitoring_settings(config_path)
    split_cfg = load_split_params(config_path)
    eval_cfg = cfg.get("models", {}).get("evaluation", {}) or {}

    freq = period_freq or mon_cfg.period_freq
    eff_min_ratings = (
        int(min_ratings_per_period)
        if min_ratings_per_period is not None
        else mon_cfg.min_ratings_per_period
    )
    eff_min_score = (
        float(min_score) if min_score is not None else mon_cfg.min_ndcg_at_10
    )
    k = int(eval_cfg.get("k", 10))
    threshold = float(eval_cfg.get("threshold", 4.0))
    effective_sample = sample_users if sample_users is not None else eval_cfg.get("sample_users")
    sample_seed = int(eval_cfg.get("sample_seed", 42))

    # 1. Load clean data and replicate exact US2.2 per-user temporal split
    df = ratings_df if ratings_df is not None else load_clean_ratings(config_path)
    df = df.reset_index(drop=True)
    train_df, val_df, test_df = train_val_test_split_ratings(
        df,
        val_size=split_cfg["val_size"],
        test_size=split_cfg["test_size"],
        random_state=split_cfg["random_state"],
        stratified_by_user=split_cfg["stratified_by_user"],
        min_user_ratings=split_cfg["min_user_ratings"],
        temporal=split_cfg["temporal"],
    )
    train_val_df = pd.concat([train_df, val_df], ignore_index=True)

    users = evaluation_users(test_df, effective_sample, sample_seed)
    test_eval = test_df[test_df["user_id"].isin(users)].reset_index(drop=True)

    # 2. Resolve model in use
    if model is None:
        model, resolved_info = load_model_in_use(
            config_path,
            model_source=model_source,
            train_val_df=train_val_df,
            tracking_settings=tracking_settings,
        )
    else:
        resolved_info = model_info or {
            "source": "custom",
            "name": getattr(model, "name", type(model).__name__),
            "alias": None,
            "version": "local",
            "run_id": None,
        }

    # 3. Evaluate across consecutive periods and apply reliability/score thresholds
    evaluation = evaluate_periods(
        model,
        test_eval,
        period_freq=freq,
        k=k,
        threshold=threshold,
        min_ratings_per_period=eff_min_ratings,
        min_score=eff_min_score,
    )

    report: Dict[str, Any] = {
        "monitoring_config": {
            "period_freq": freq,
            "min_ratings_per_period": eff_min_ratings,
            "min_ndcg_at_10": eff_min_score,
        },
        "evaluation_config": {
            "k": k,
            "threshold": threshold,
            "sample_users": effective_sample,
            "sample_seed": sample_seed,
            "users_evaluated": int(len(users)),
        },
        "split_config": split_cfg,
        "split_summary": split_summary(train_df, val_df, test_df),
        "model": resolved_info,
        "summary": evaluation["summary"],
        "warnings": evaluation["warnings"],
        "periods": evaluation["periods"],
        "mlflow_run_id": None,
    }

    # 4. Log to MLflow (AC3)
    if enable_tracking:
        resolved_tracking = tracking_settings
        if resolved_tracking is None:
            base_tracking = load_settings(config_path)
            exp = mon_cfg.experiment or base_tracking.experiment
            resolved_tracking = TrackingSettings(uri=base_tracking.uri, experiment=exp)

        data_paths = [str(clean_data_dir(config_path))] if ratings_df is None else None
        run_id = log_monitoring_run(
            report,
            k=k,
            data_paths=data_paths,
            settings=resolved_tracking,
        )
        report["mlflow_run_id"] = run_id

    # 5. Persist local JSON report
    out_path = Path(report_path or mon_cfg.report_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    logger.info("Monitoring report saved to %s", out_path)

    return report


def print_period_table(report: Dict[str, Any]) -> None:
    """Print a compact summary table of per-period quality and threshold alerts."""
    k = int(report.get("evaluation_config", {}).get("k", 10))
    ndcg_key = f"ndcg_at_{k}"
    model_info = report.get("model", {})
    mon_cfg = report.get("monitoring_config", {})

    print("\n" + "=" * 98)
    print(
        f"  QUALITY MONITORING PER PERIOD — {model_info.get('name')} "
        f"v{model_info.get('version')} ({model_info.get('alias') or model_info.get('source')})"
    )
    print(
        f"  Thresholds: min_ratings_per_period={mon_cfg.get('min_ratings_per_period')} | "
        f"min_ndcg_at_{k}={mon_cfg.get('min_ndcg_at_10')}"
    )
    print("=" * 98)
    print(
        f"  {'#':<4} {'Period':<14} {'Dates':<24} {'Ratings':>9} "
        f"{'Users':>8} {f'NDCG@{k}':>10} {'Status':<20}"
    )
    print("-" * 98)
    for p in report.get("periods", []):
        score = p.get(ndcg_key)
        score_str = "n/a" if score is None else f"{score:.4f}"
        dates = f"{p['start_date']}..{p['end_date']}"
        status = p.get("status", STATUS_OK)
        print(
            f"  {p['period_index']:<4} {p['period_label']:<14} {dates:<24} "
            f"{p['n_ratings']:>9,} {p['n_users']:>8,} {score_str:>10} {status:<20}"
        )
    print("-" * 98)
    overall = report.get("summary", {}).get(f"overall_{ndcg_key}")
    if overall is not None:
        print(f"  Overall test NDCG@{k}: {overall:.4f}")
    warnings_list = report.get("warnings", [])
    if warnings_list:
        print(f"  WARNINGS ({len(warnings_list)}):")
        for w in warnings_list:
            print(f"    ! {w['message']}")
    else:
        print("  Status: no quality drops detected on reliable periods.")
    if report.get("mlflow_run_id"):
        print(f"  MLflow run id: {report['mlflow_run_id']}")
    print("=" * 98)


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Evaluate model quality (NDCG@10) across consecutive time periods (US5.1)."
    )
    parser.add_argument("--config", default="params.yaml", help="Path to params.yaml")
    parser.add_argument(
        "--period-freq",
        default=None,
        help="Period frequency: Y (year), Q (quarter), M (month), or <N>D / <N>W (overrides params.yaml)",
    )
    parser.add_argument(
        "--min-ratings",
        type=int,
        default=None,
        help="Minimum test ratings required to judge a period (overrides params.yaml)",
    )
    parser.add_argument(
        "--min-score",
        type=float,
        default=None,
        help="Minimum acceptable NDCG@10 on reliable periods (overrides params.yaml)",
    )
    parser.add_argument(
        "--model-source",
        default="mlflow",
        choices=["mlflow", "baseline"],
        help="Load the MLflow champion (default) or a local popularity baseline",
    )
    parser.add_argument(
        "--sample-users",
        type=int,
        default=None,
        help="Evaluate a seeded sample of test users instead of all users",
    )
    parser.add_argument("--output", default=None, help="Output JSON report path")
    parser.add_argument("--no-tracking", action="store_true", help="Do not log the run to MLflow")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    report = run_period_monitoring(
        config_path=args.config,
        model_source=args.model_source,
        period_freq=args.period_freq,
        min_ratings_per_period=args.min_ratings,
        min_score=args.min_score,
        sample_users=args.sample_users,
        enable_tracking=not args.no_tracking,
        report_path=args.output,
    )
    print_period_table(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
