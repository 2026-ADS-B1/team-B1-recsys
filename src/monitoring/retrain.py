"""One-command model retraining up to a chosen cutoff date (Epic 5 / US5.2).

    python -m src.monitoring.retrain                          # settings from params.yaml
    python -m src.monitoring.retrain --cutoff-date 2022-12-31 # override cutoff date
    python -m src.monitoring.retrain --model popularity       # override model type
    python -m src.monitoring.retrain --dry-run                # register & check, do not move champion
    python -m src.monitoring.retrain --no-tracking            # local train + score only

Protocol (AC1, AC2, AC3, AC4):
    1. Load the team's clean ratings (US1.3) and filter to ratings on or before
       `params.yaml -> retraining.cutoff_date` (no code changes needed to pick a date).
    2. Run the exact US2.2 per-user temporal split (`src/models/split.py`), train
       (optionally tuning on validation), and evaluate on the held-out TEST split
       with `NDCG@10` (`src/models/ranking_eval.py`).
    3. Log the trained model, settings, scores, cutoff date, and code/data versions
       to MLflow (US3.2).
    4. Register the new model version in the MLflow Model Registry (US4.1), run the
       champion gate (US4.2) so a worse model never replaces `@champion`, and record
       the date used plus the score comparison against the previous champion directly
       on the retraining MLflow run (metrics, tags and JSON report artifact).
"""
from __future__ import annotations

import argparse
import json
import logging
import sys
import tempfile
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Optional, Sequence, Tuple, Union

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import pandas as pd  # noqa: E402
import yaml  # noqa: E402

from src.models.clean_data import clean_data_dir, clean_data_info, load_clean_ratings  # noqa: E402
from src.models.ranking_base import resolve_device  # noqa: E402
from src.models.ranking_eval import (  # noqa: E402
    evaluate_ranking,
    evaluation_users,
    split_summary,
)
from src.models.reference import PopularityReferenceModel  # noqa: E402
from src.models.split import load_split_params, train_val_test_split_ratings  # noqa: E402
from src.models.svd import MatrixFactorizationSVDModel  # noqa: E402
from src.models.train_ranking import (  # noqa: E402
    ALL_MODELS,
    RECIPES,
    Context,
    environment_info,
    load_config,
)
from src.registry.champion import (  # noqa: E402
    current_champion,
    is_better,
    promote_if_better,
    version_metric,
)
from src.registry.connection import connect, registry_settings  # noqa: E402
from src.registry.register import register_run  # noqa: E402
from src.tracking.config import TrackingSettings, load_settings  # noqa: E402
from src.tracking.runs import log_training  # noqa: E402

logger = logging.getLogger(__name__)

DEFAULT_MODEL = "ease"
DEFAULT_TUNE = False
DEFAULT_REPORT_PATH = "reports/retraining_report.json"


@dataclass(frozen=True)
class RetrainingSettings:
    """Settings read from `params.yaml -> retraining`."""

    cutoff_date: Optional[str] = None
    model: str = DEFAULT_MODEL
    tune: bool = DEFAULT_TUNE
    report_path: str = DEFAULT_REPORT_PATH


# --------------------------------------------------------------------- config
def parse_cutoff_date(cutoff_date: Optional[str]) -> Tuple[Optional[str], Optional[int]]:
    """Parse `cutoff_date` into (canonical_iso_str, exclusive_upper_timestamp_utc).

    - None or "" -> (None, None) (keep all ratings).
    - "YYYY-MM-DD" -> inclusive through 23:59:59 UTC of that calendar date.
    - ISO datetime (e.g. "YYYY-MM-DDTHH:MM:SS") -> inclusive through that exact second.
    """
    if cutoff_date is None:
        return None, None
    raw = str(cutoff_date).strip()
    if not raw or raw.lower() == "none":
        return None, None

    # Calendar date YYYY-MM-DD: include the entire UTC day
    if len(raw) == 10:
        try:
            dt = datetime.strptime(raw, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        except ValueError as exc:
            raise ValueError(
                f"Invalid cutoff_date '{cutoff_date}'. Expected 'YYYY-MM-DD' or ISO datetime."
            ) from exc
        next_day = dt + timedelta(days=1)
        return raw, int(next_day.timestamp())

    # Full ISO datetime
    try:
        normalized = raw[:-1] + "+00:00" if raw.endswith("Z") else raw
        dt = datetime.fromisoformat(normalized)
    except ValueError as exc:
        raise ValueError(
            f"Invalid cutoff_date '{cutoff_date}'. Expected 'YYYY-MM-DD' or ISO datetime."
        ) from exc
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.isoformat(timespec="seconds"), int(dt.timestamp()) + 1


def load_retraining_settings(params_path: Union[str, Path] = "params.yaml") -> RetrainingSettings:
    """Read the `retraining` section of params.yaml merged over defaults."""
    cfg: Dict[str, Any] = {}
    path = Path(params_path)
    if path.exists():
        with open(path, "r", encoding="utf-8") as f:
            cfg = (yaml.safe_load(f) or {}).get("retraining", {}) or {}

    model = str(cfg.get("model", DEFAULT_MODEL)).strip().lower()
    if model not in ALL_MODELS:
        raise ValueError(f"Unknown retraining.model '{model}'; choose from {ALL_MODELS}")

    raw_date = cfg.get("cutoff_date")
    canonical_date, _ = parse_cutoff_date(None if raw_date is None else str(raw_date))

    return RetrainingSettings(
        cutoff_date=canonical_date,
        model=model,
        tune=bool(cfg.get("tune", DEFAULT_TUNE)),
        report_path=str(cfg.get("report_path", DEFAULT_REPORT_PATH)),
    )


# -------------------------------------------------------------- date filtering
def filter_ratings_until_date(
    ratings_df: pd.DataFrame,
    cutoff_date: Optional[str],
) -> pd.DataFrame:
    """Return ratings on or before `cutoff_date` (UTC), preserving columns."""
    if ratings_df is None or ratings_df.empty:
        raise ValueError("ratings_df cannot be empty or None")
    if "timestamp" not in ratings_df.columns:
        raise ValueError("ratings_df must contain a 'timestamp' column")

    canonical, upper_excl = parse_cutoff_date(cutoff_date)
    if upper_excl is None:
        return ratings_df.reset_index(drop=True)

    filtered = ratings_df[ratings_df["timestamp"] < upper_excl].copy().reset_index(drop=True)
    if filtered.empty:
        raise ValueError(
            f"No ratings remain on or before cutoff_date '{canonical}'."
        )
    logger.info(
        "Filtered ratings up to %s: kept %s / %s rows (%d users, %d movies)",
        canonical,
        f"{len(filtered):,}",
        f"{len(ratings_df):,}",
        filtered["user_id"].nunique(),
        filtered["movie_id"].nunique(),
    )
    return filtered


# ---------------------------------------------------------- model configuration
def _default_model_params(model_name: str, cfg: Dict[str, Any], config_path: Union[str, Path]) -> Dict[str, Any]:
    """Read configured hyperparameters for `model_name` from params.yaml."""
    models_cfg = cfg.get("models", {}) or {}
    if model_name == "popularity":
        return {"min_ratings": PopularityReferenceModel.from_config(config_path).min_ratings}
    if model_name == "ease":
        base = dict(models_cfg.get("ease", {}) or {})
        return {
            "l2_reg": float(base.get("l2_reg", 1000.0)),
            "implicit_min_rating": base.get("implicit_min_rating", 4.0),
            "topk_neighbors": base.get("topk_neighbors", 200),
        }
    if model_name == "bpr":
        return {k: v for k, v in (models_cfg.get("bpr", {}) or {}).items() if k != "device"}
    if model_name == "svd":
        m = MatrixFactorizationSVDModel.from_config(config_path)
        return {
            "n_factors": m.n_factors,
            "learning_rate": m.learning_rate,
            "reg": m.reg,
            "epochs": m.epochs,
            "random_state": m.random_state,
            "early_stopping": m.early_stopping,
            "patience": m.patience,
        }
    raise ValueError(f"Unknown model '{model_name}'; choose from {ALL_MODELS}")


# -------------------------------------------------- champion comparison (AC4)
def get_champion_snapshot(
    client: Any,
    model_name: str,
    alias: str,
    *,
    metric_names: Sequence[str],
) -> Optional[Dict[str, Any]]:
    """Capture the current champion's version, run id and scores before promotion."""
    champ = current_champion(client, model_name, alias)
    if champ is None:
        return None
    metrics: Dict[str, float] = {}
    for metric in metric_names:
        val = version_metric(client, champ, metric)
        if val is not None:
            metrics[metric] = float(val)
    return {
        "version": str(champ.version),
        "run_id": champ.run_id or (champ.tags or {}).get("run_id"),
        "model_type": (champ.tags or {}).get("model_type"),
        "metrics": metrics,
    }


def build_champion_comparison(
    candidate_metrics: Dict[str, Any],
    previous_champion: Optional[Dict[str, Any]],
    *,
    cutoff_date: Optional[str],
    effective_max_date: str,
    primary_metric: str = "ndcg_at_10",
    higher_is_better: bool = True,
    min_improvement: float = 0.0,
    registry_result: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Compare retrained model scores against the previous best model (US5.2 AC4)."""
    prev_metrics = (previous_champion or {}).get("metrics", {})
    metric_diffs: Dict[str, Dict[str, Any]] = {}

    for metric_name, cand_raw in candidate_metrics.items():
        if not isinstance(cand_raw, (int, float)) or metric_name == "n_users":
            continue
        cand_val = float(cand_raw)
        prev_val = prev_metrics.get(metric_name)
        entry: Dict[str, Any] = {
            "candidate": round(cand_val, 6),
            "previous_champion": None if prev_val is None else round(float(prev_val), 6),
            "delta": None,
            "relative_change_percent": None,
        }
        if prev_val is not None:
            delta = cand_val - float(prev_val)
            entry["delta"] = round(delta, 6)
            if float(prev_val) != 0.0:
                entry["relative_change_percent"] = round((delta / float(prev_val)) * 100.0, 2)
        metric_diffs[metric_name] = entry

    cand_primary = candidate_metrics.get(primary_metric)
    prev_primary = prev_metrics.get(primary_metric)
    beats_prev: Optional[bool] = None
    if cand_primary is not None:
        beats_prev = is_better(
            float(cand_primary),
            None if prev_primary is None else float(prev_primary),
            higher_is_better=higher_is_better,
            min_improvement=min_improvement,
        )

    if registry_result is not None:
        if registry_result["dry_run"]:
            decision = "dry_run_promoted" if registry_result["promoted"] else "dry_run_rejected"
        else:
            decision = "promoted" if registry_result["promoted"] else "rejected"
        reason = registry_result["reason"]
    elif previous_champion is None:
        decision = "comparison_only"
        reason = "no previous champion in registry"
    elif prev_primary is None:
        decision = "comparison_only"
        reason = f"previous champion v{previous_champion['version']} has no {primary_metric}"
    else:
        delta = float(cand_primary) - float(prev_primary)
        decision = "comparison_only"
        verb = "beats" if beats_prev else "does not beat"
        reason = (
            f"{primary_metric} {float(cand_primary):.4f} {verb} previous champion "
            f"v{previous_champion['version']} ({float(prev_primary):.4f}, {delta:+.4f})"
        )

    return {
        "cutoff_date": cutoff_date or "all",
        "effective_max_date": effective_max_date,
        "has_previous_champion": previous_champion is not None,
        "previous_champion_version": None if previous_champion is None else previous_champion["version"],
        "previous_champion_run_id": None if previous_champion is None else previous_champion["run_id"],
        "primary_metric": primary_metric,
        "beats_previous_champion": beats_prev,
        "decision": decision,
        "reason": reason,
        "metrics": metric_diffs,
    }


def record_comparison_on_run(
    client: Any,
    run_id: str,
    comparison: Dict[str, Any],
    report: Dict[str, Any],
) -> None:
    """Persist retraining date and comparison with previous champion onto the MLflow run."""
    prev_ver = comparison["previous_champion_version"] or "none"
    prev_run = comparison["previous_champion_run_id"] or "none"
    beats = comparison["beats_previous_champion"]

    tags = {
        "retraining.cutoff_date": str(comparison["cutoff_date"]),
        "retraining.effective_max_date": str(comparison["effective_max_date"]),
        "retraining.previous_champion_version": str(prev_ver),
        "retraining.previous_champion_run_id": str(prev_run),
        "retraining.comparison_metric": str(comparison["primary_metric"]),
        "retraining.comparison_decision": str(comparison["decision"]),
        "retraining.comparison_reason": str(comparison["reason"]),
        "retraining.beats_previous_champion": "none" if beats is None else str(bool(beats)).lower(),
    }
    for key, value in tags.items():
        client.set_tag(run_id, key, value)

    for metric_name, vals in comparison["metrics"].items():
        if vals["previous_champion"] is not None:
            client.log_metric(run_id, f"prev_champion_{metric_name}", float(vals["previous_champion"]))
        if vals["delta"] is not None:
            client.log_metric(run_id, f"delta_{metric_name}", float(vals["delta"]))

    reg = report.get("registry")
    if reg is not None:
        client.log_metric(run_id, "retraining_promoted", 1.0 if reg["promoted"] else 0.0)

    with tempfile.TemporaryDirectory() as tmp:
        artifact_file = Path(tmp) / "retraining_report.json"
        artifact_file.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
        client.log_artifact(run_id, str(artifact_file), artifact_path="retraining")


# ------------------------------------------------------------------ pipeline
def run_retraining_pipeline(
    config_path: Union[str, Path] = "params.yaml",
    *,
    ratings_df: Optional[pd.DataFrame] = None,
    cutoff_date: Optional[str] = None,
    use_config_cutoff: bool = True,
    model_name: Optional[str] = None,
    tune: Optional[bool] = None,
    sample_users: Optional[int] = None,
    enable_tracking: bool = True,
    enable_registry: bool = True,
    allow_dirty: bool = False,
    dry_run: bool = False,
    note: Optional[str] = None,
    tracking_settings: Optional[TrackingSettings] = None,
    report_path: Optional[Union[str, Path]] = None,
    repo_root: str = ".",
) -> Dict[str, Any]:
    """Run end-to-end retraining up to `cutoff_date`, log to MLflow, register & check champion."""
    t_start = time.time()
    cfg = load_config(config_path)
    retrain_cfg = load_retraining_settings(config_path)
    split_cfg = load_split_params(config_path)
    eval_cfg = cfg.get("models", {}).get("evaluation", {}) or {}

    chosen_model = (model_name or retrain_cfg.model).strip().lower()
    if chosen_model not in ALL_MODELS:
        raise ValueError(f"Unknown model '{chosen_model}'; choose from {ALL_MODELS}")

    chosen_cutoff_raw = cutoff_date if cutoff_date is not None else (
        retrain_cfg.cutoff_date if use_config_cutoff else None
    )
    chosen_cutoff, _ = parse_cutoff_date(chosen_cutoff_raw)
    do_tune = retrain_cfg.tune if tune is None else bool(tune)

    k = int(eval_cfg.get("k", 10))
    threshold = float(eval_cfg.get("threshold", 4.0))
    effective_sample = sample_users if sample_users is not None else eval_cfg.get("sample_users")
    sample_seed = int(eval_cfg.get("sample_seed", 42))
    device = resolve_device(cfg.get("models", {}).get("compute", {}).get("device", "auto"))

    timings: Dict[str, float] = {}

    # 1. Load clean data & filter up to cutoff_date (AC1, AC2)
    t0 = time.time()
    raw_df = ratings_df if ratings_df is not None else load_clean_ratings(config_path)
    total_before = int(len(raw_df))
    df = filter_ratings_until_date(raw_df, chosen_cutoff)

    train_df, val_df, test_df = train_val_test_split_ratings(
        df,
        val_size=split_cfg["val_size"],
        test_size=split_cfg["test_size"],
        random_state=split_cfg["random_state"],
        stratified_by_user=split_cfg["stratified_by_user"],
        min_user_ratings=split_cfg["min_user_ratings"],
        temporal=split_cfg["temporal"],
    )
    train_val = pd.concat([train_df, val_df], ignore_index=True)
    timings["load_filter_split"] = round(time.time() - t0, 2)

    if test_df.empty:
        raise ValueError(
            f"Temporal split produced an empty test set after filtering to cutoff_date='{chosen_cutoff}'."
        )

    n_movies = int(df["movie_id"].nunique())
    users = evaluation_users(test_df, effective_sample, sample_seed)
    val_eval = val_df[val_df["user_id"].isin(users)]
    test_eval = test_df[test_df["user_id"].isin(users)]

    ctx = Context(
        cfg=cfg,
        config_path=config_path,
        k=k,
        threshold=threshold,
        device=device,
        train=train_df,
        val=val_df,
        val_eval=val_eval,
    )

    # 2. Train (optionally tune on validation) and evaluate on TEST (AC1)
    tune_fn, refit_fn = RECIPES[chosen_model]
    tuning_summary: Dict[str, Any] = {}
    if do_tune:
        t0 = time.time()
        trials, chosen_params, extra = tune_fn(ctx)
        timings["tuning"] = round(time.time() - t0, 2)
        tuning_summary = {"trials": trials, "best_params": chosen_params, **extra}
    else:
        chosen_params = _default_model_params(chosen_model, cfg, config_path)

    t0 = time.time()
    model = refit_fn(chosen_params, train_val, ctx)
    timings["fit"] = round(time.time() - t0, 2)

    t0 = time.time()
    eval_res = evaluate_ranking(model, test_eval, k=k, threshold=threshold, n_movies=n_movies)
    test_metrics = eval_res["metrics"]
    timings["evaluate"] = round(time.time() - t0, 2)
    logger.info("[%s] Retrained TEST metrics (cutoff=%s): %s", chosen_model, chosen_cutoff or "all", test_metrics)

    # 3. Log to MLflow (US3.2) + Register (US4.1) + Champion check (US4.2) + AC4 metadata
    run_id: Optional[str] = None
    registry_result: Optional[Dict[str, Any]] = None
    previous_champion: Optional[Dict[str, Any]] = None
    effective_max_date = datetime.fromtimestamp(
        int(df["timestamp"].max()), tz=timezone.utc
    ).strftime("%Y-%m-%d")
    reg_cfg = registry_settings(config_path)
    primary_metric = str(reg_cfg["metric"])
    compared_metrics = list(
        dict.fromkeys([primary_metric, f"ndcg_at_{k}", f"precision_at_{k}", f"recall_at_{k}"])
    )
    mlflow_client = None

    if enable_tracking:
        resolved_tracking = tracking_settings or load_settings(config_path)
        mlflow_client = connect(resolved_tracking)
        previous_champion = get_champion_snapshot(
            mlflow_client,
            str(reg_cfg["model_name"]),
            str(reg_cfg["champion_alias"]),
            metric_names=compared_metrics,
        )

        env = environment_info(device)
        data_paths = [str(clean_data_dir(config_path))] if ratings_df is None else None
        data_info = clean_data_info(config_path) if ratings_df is None else {}

        log_metrics = {
            key: float(val) for key, val in test_metrics.items() if isinstance(val, (int, float))
        }
        tags: Dict[str, str] = {
            "purpose": "retraining",
            "user_story": "US5.2",
            "dataset": "movielens-32m-clean",
            "evaluation": "temporal-test-train+val",
            "device": str(env.get("gpu") or env.get("device")),
            "retraining.cutoff_date": chosen_cutoff or "all",
            "retraining.effective_max_date": effective_max_date,
            "retraining.tune": str(do_tune).lower(),
            "data.clean_ratings_rows": str(len(df)),
        }
        if data_info.get("ratings_parquet_md5"):
            tags["data.ratings_parquet_md5"] = str(data_info["ratings_parquet_md5"])

        run_id = log_training(
            model,
            model_name=f"ranking-{chosen_model}",
            params={
                **chosen_params,
                "split": split_cfg,
                "evaluation.users": int(len(users)),
                "retraining.cutoff_date": chosen_cutoff or "all",
                "retraining.effective_max_date": effective_max_date,
                "retraining.previous_champion_version": (
                    "none" if previous_champion is None else previous_champion["version"]
                ),
                "retraining.tune": do_tune,
            },
            seed=int(chosen_params.get("random_state", split_cfg["random_state"])),
            metrics=log_metrics,
            example=test_eval[["user_id", "movie_id"]].head(5),
            tags=tags,
            data_paths=data_paths,
            settings=resolved_tracking,
            repo_root=repo_root,
        )
        logger.info("Logged retraining run %s to MLflow", run_id)

        if enable_registry:
            reg_note = note or f"Retrained {chosen_model} up to {chosen_cutoff or 'latest data'} (US5.2)"
            mv, created = register_run(
                run_id,
                client=mlflow_client,
                note=reg_note,
                allow_dirty=allow_dirty,
                params_path=config_path,
            )
            decision = promote_if_better(
                mv.version,
                client=mlflow_client,
                params_path=config_path,
                dry_run=dry_run,
            )
            champ_after = current_champion(
                mlflow_client, str(reg_cfg["model_name"]), str(reg_cfg["champion_alias"])
            )
            registry_result = {
                "model_name": reg_cfg["model_name"],
                "version": str(mv.version),
                "created": bool(created),
                "metric": decision.metric,
                "candidate_value": decision.candidate_value,
                "champion_before": decision.champion,
                "champion_value_before": decision.champion_value,
                "champion_after": None if champ_after is None else str(champ_after.version),
                "promoted": bool(decision.promoted),
                "dry_run": bool(decision.dry_run),
                "reason": decision.reason,
            }

    comparison = build_champion_comparison(
        test_metrics,
        previous_champion,
        cutoff_date=chosen_cutoff,
        effective_max_date=effective_max_date,
        primary_metric=primary_metric,
        higher_is_better=bool(reg_cfg["higher_is_better"]),
        min_improvement=float(reg_cfg["min_improvement"]),
        registry_result=registry_result,
    )

    timings["total"] = round(time.time() - t_start, 2)

    report: Dict[str, Any] = {
        "retraining_config": {
            "cutoff_date": chosen_cutoff,
            "effective_max_date": effective_max_date,
            "model": chosen_model,
            "tune": do_tune,
            "dry_run": dry_run,
        },
        "data": {
            "ratings_before_filter": total_before,
            "ratings_used": int(len(df)),
            "users": int(df["user_id"].nunique()),
            "movies": n_movies,
        },
        "split_config": split_cfg,
        "split_summary": split_summary(train_df, val_df, test_df),
        "evaluation_config": {
            "k": k,
            "threshold": threshold,
            "users_evaluated": int(len(users)),
            "sample_users": effective_sample,
            "sample_seed": sample_seed,
        },
        "model_params": chosen_params,
        "tuning": tuning_summary,
        "test_metrics": test_metrics,
        "comparison_with_previous_champion": comparison,
        "mlflow_run_id": run_id,
        "registry": registry_result,
        "timings_seconds": timings,
    }

    if enable_tracking and mlflow_client is not None and run_id is not None:
        record_comparison_on_run(mlflow_client, run_id, comparison, report)

    out_path = Path(report_path or retrain_cfg.report_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    logger.info("Retraining report saved to %s", out_path)

    return report


def print_retraining_summary(report: Dict[str, Any]) -> None:
    """Print a concise summary of the retraining execution and registry decision."""
    cfg = report["retraining_config"]
    k = int(report["evaluation_config"]["k"])
    m = report["test_metrics"]
    reg = report.get("registry")
    comp = report.get("comparison_with_previous_champion") or {}

    print("\n" + "=" * 74)
    print(
        f"  MODEL RETRAINING SUMMARY — {cfg['model']} "
        f"(cutoff: {cfg['cutoff_date'] or 'all'}, max data: {cfg.get('effective_max_date', 'n/a')})"
    )
    print("=" * 74)
    print(
        f"  Ratings used : {report['data']['ratings_used']:,} / "
        f"{report['data']['ratings_before_filter']:,} "
        f"({report['data']['users']:,} users, {report['data']['movies']:,} movies)"
    )
    print(
        f"  Test scores  : NDCG@{k}={m[f'ndcg_at_{k}']:.4f} | "
        f"Precision@{k}={m[f'precision_at_{k}']:.4f} | Recall@{k}={m[f'recall_at_{k}']:.4f}"
    )
    if comp.get("has_previous_champion"):
        primary = comp.get("primary_metric", f"ndcg_at_{k}")
        p_info = comp.get("metrics", {}).get(primary, {})
        delta = p_info.get("delta")
        delta_str = "n/a" if delta is None else f"{delta:+.4f}"
        print(
            f"  vs Champion  : v{comp['previous_champion_version']} "
            f"({primary}: {p_info.get('previous_champion')} -> {p_info.get('candidate')}, "
            f"delta {delta_str})"
        )
    if report.get("mlflow_run_id"):
        print(f"  MLflow run   : {report['mlflow_run_id']}")
    if reg:
        status = "PROMOTED" if reg["promoted"] else "kept current champion"
        if reg["dry_run"]:
            status += " (dry run)"
        print(f"  Registry     : {reg['model_name']} v{reg['version']} -> {status}")
        print(f"  Decision     : {reg['reason']}")
        print(f"  Champion now : {'none' if not reg['champion_after'] else 'v' + reg['champion_after']}")
    print("=" * 74)


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Retrain the recommender up to a cutoff date and run US4.1-US4.2 checks (US5.2)."
    )
    parser.add_argument("--config", default="params.yaml", help="Path to params.yaml")
    parser.add_argument(
        "--cutoff-date",
        default=None,
        help="Train only with ratings on or before this UTC date (YYYY-MM-DD, overrides params.yaml)",
    )
    parser.add_argument(
        "--model",
        default=None,
        choices=list(ALL_MODELS),
        help="Model to retrain (overrides params.yaml -> retraining.model)",
    )
    tune_group = parser.add_mutually_exclusive_group()
    tune_group.add_argument("--tune", dest="tune", action="store_true", help="Tune hyperparameters on validation")
    tune_group.add_argument("--no-tune", dest="tune", action="store_false", help="Use configured model defaults")
    parser.set_defaults(tune=None)
    parser.add_argument("--sample-users", type=int, default=None, help="Evaluate a seeded sample of test users")
    parser.add_argument("--note", default=None, help="Registration note stored on the model version")
    parser.add_argument("--allow-dirty", action="store_true", help="Allow registering runs with uncommitted changes")
    parser.add_argument("--dry-run", action="store_true", help="Check champion comparison without moving aliases")
    parser.add_argument("--no-tracking", action="store_true", help="Skip MLflow logging and Model Registry")
    parser.add_argument("--no-registry", action="store_true", help="Log run to MLflow without registering/promoting")
    parser.add_argument("--output", default=None, help="Output JSON report path")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    report = run_retraining_pipeline(
        config_path=args.config,
        cutoff_date=args.cutoff_date,
        model_name=args.model,
        tune=args.tune,
        sample_users=args.sample_users,
        enable_tracking=not args.no_tracking,
        enable_registry=not args.no_registry,
        allow_dirty=args.allow_dirty,
        dry_run=args.dry_run,
        note=args.note,
        report_path=args.output,
    )
    print_retraining_summary(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
