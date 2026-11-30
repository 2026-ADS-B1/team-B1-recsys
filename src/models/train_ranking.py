"""Fair top-N comparison of all recommenders on the clean data (US2.2 t2 + t3).

    python -m src.models.train_ranking                 # all models, logs to MLflow
    python -m src.models.train_ranking --no-tracking   # local only
    python -m src.models.train_ranking --models popularity,ease

Models compared (same data, same temporal split, same metrics):
    popularity  - PopularityReferenceModel (US2.2 baseline)
    svd         - MatrixFactorizationSVDModel (US2.2, rating prediction)
    ease        - EASERecommender (US2.2 t1)
    bpr         - BPRRecommender (US2.2 t1)

Protocol: see src/models/ranking_eval.py. Hyperparameter grids come from
params.yaml -> models.ranking_tuning; the best configuration of each model is chosen
on VALIDATION (NDCG@K) and the final numbers are on TEST.

US2.2 t3: the TEST results are also broken down into casual users, regular users and
superusers (params.yaml -> models.segments) and every model is compared with the
popularity baseline in each segment (paired bootstrap 95 % CI), see segments.py.

Output: reports/ranking_metrics.json (the SVD report of US2.2 stays in
reports/metrics.json, untouched).
"""
from __future__ import annotations

import argparse
import hashlib
import itertools
import json
import logging
import sys
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import pandas as pd
import yaml

from src.models.bpr import BPRRecommender
from src.models.clean_data import load_clean_ratings
from src.models.ease import EASERecommender
from src.models.ranking_eval import evaluate_ranking, split_summary
from src.models.reference import PopularityReferenceModel
from src.models.segments import SEGMENT_ORDER, assign_segments, segment_report
from src.models.split import load_split_params, train_val_test_split_ratings
from src.models.svd import MatrixFactorizationSVDModel

logger = logging.getLogger(__name__)

ALL_MODELS = ("popularity", "svd", "ease", "bpr")
DEFAULT_REPORT = "ranking_metrics.json"


# --------------------------------------------------------------------- config
def load_config(config_path: str | Path = "params.yaml") -> Dict[str, Any]:
    with open(config_path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def expand_grid(grid: Optional[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """{'a': [1, 2], 'b': 3} -> [{'a': 1, 'b': 3}, {'a': 2, 'b': 3}]."""
    if not grid:
        return [{}]
    keys = list(grid)
    values = [v if isinstance(v, list) else [v] for v in grid.values()]
    return [dict(zip(keys, combo)) for combo in itertools.product(*values)]


# ----------------------------------------------------------- model "recipes"
# Each recipe knows how to (a) build + fit a model on TRAIN using VALIDATION,
# returning the params to reuse, and (b) refit those params on TRAIN+VALIDATION.

def _popularity_candidates(cfg: Dict[str, Any], config_path: str | Path) -> List[Dict[str, Any]]:
    return [{"min_ratings": PopularityReferenceModel.from_config(config_path).min_ratings}]


def _fit_popularity(params: Dict[str, Any], train: pd.DataFrame, val: Optional[pd.DataFrame]):
    return PopularityReferenceModel(min_ratings=int(params["min_ratings"])).fit(train), params


def _svd_candidates(cfg: Dict[str, Any], config_path: str | Path) -> List[Dict[str, Any]]:
    m = MatrixFactorizationSVDModel.from_config(config_path)
    return [{
        "n_factors": m.n_factors, "learning_rate": m.learning_rate, "reg": m.reg,
        "epochs": m.epochs, "random_state": m.random_state,
        "early_stopping": m.early_stopping, "patience": m.patience,
    }]


def _fit_svd(params: Dict[str, Any], train: pd.DataFrame, val: Optional[pd.DataFrame]):
    if val is None:  # final refit: train exactly the number of epochs chosen on validation
        p = {**params, "epochs": int(params.get("best_epoch") or params["epochs"]), "early_stopping": False}
        p.pop("best_epoch", None)
        return MatrixFactorizationSVDModel(**p).fit(train), params
    model = MatrixFactorizationSVDModel(**params).fit(train, val_df=val)
    return model, {**params, "best_epoch": int(model.best_epoch)}


def _ease_candidates(cfg: Dict[str, Any], config_path: str | Path) -> List[Dict[str, Any]]:
    grid = cfg.get("models", {}).get("ranking_tuning", {}).get("ease")
    if grid:
        return expand_grid(grid)
    m = EASERecommender.from_config(config_path)
    return [{"l2_reg": m.l2_reg, "implicit_min_rating": m.implicit_min_rating}]


def _fit_ease(params: Dict[str, Any], train: pd.DataFrame, val: Optional[pd.DataFrame]):
    return EASERecommender(**params).fit(train), params


def _bpr_candidates(cfg: Dict[str, Any], config_path: str | Path) -> List[Dict[str, Any]]:
    base = dict(cfg.get("models", {}).get("bpr", {}) or {})
    grid = cfg.get("models", {}).get("ranking_tuning", {}).get("bpr")
    return [{**base, **combo} for combo in expand_grid(grid)]


def _fit_bpr(params: Dict[str, Any], train: pd.DataFrame, val: Optional[pd.DataFrame]):
    if val is None:
        p = {**params, "epochs": int(params.get("best_epoch") or params["epochs"])}
        p.pop("best_epoch", None)
        return BPRRecommender(**p).fit(train), params
    p = {k: v for k, v in params.items() if k != "best_epoch"}
    model = BPRRecommender(**p).fit(train, val_df=val)
    return model, {**p, "best_epoch": int(model.best_epoch)}


RECIPES: Dict[str, Dict[str, Callable]] = {
    "popularity": {"candidates": _popularity_candidates, "fit": _fit_popularity},
    "svd": {"candidates": _svd_candidates, "fit": _fit_svd},
    "ease": {"candidates": _ease_candidates, "fit": _fit_ease},
    "bpr": {"candidates": _bpr_candidates, "fit": _fit_bpr},
}


# ------------------------------------------------------------------ pipeline
def run_ranking_comparison(
    config_path: str | Path = "params.yaml",
    models: Sequence[str] = ALL_MODELS,
    ratings_df: Optional[pd.DataFrame] = None,
    enable_tracking: bool = True,
    output_dir: str | Path = "reports",
    report_name: str = DEFAULT_REPORT,
) -> Dict[str, Any]:
    """Tune on validation, score on test, save the report. Returns the report dict.

    The returned dict also has a "_per_user" entry (not saved to JSON) with the
    per-user TEST metrics of each model, used by the segment analysis of US2.2 t3.
    """
    unknown = set(models) - set(ALL_MODELS)
    if unknown:
        raise ValueError(f"Unknown models {sorted(unknown)}; choose from {ALL_MODELS}")

    cfg = load_config(config_path)
    eval_cfg = cfg.get("models", {}).get("evaluation", {}) or {}
    k = int(eval_cfg.get("k", 10))
    threshold = float(eval_cfg.get("threshold", 4.0))
    split_cfg = load_split_params(config_path)
    ndcg_key = f"ndcg_at_{k}"

    # 1. Clean data + temporal split
    df = ratings_df if ratings_df is not None else load_clean_ratings(config_path)
    # split.py mixes positional (groupby().indices) and label (.loc) indexing, so it
    # needs a 0..n-1 index; a filtered DataFrame would otherwise raise KeyError.
    df = df.reset_index(drop=True)
    train, val, test = train_val_test_split_ratings(
        df,
        val_size=split_cfg["val_size"],
        test_size=split_cfg["test_size"],
        random_state=split_cfg["random_state"],
        stratified_by_user=split_cfg["stratified_by_user"],
        min_user_ratings=split_cfg["min_user_ratings"],
        temporal=split_cfg["temporal"],
    )
    train_val = pd.concat([train, val], ignore_index=True)
    n_movies = int(df["movie_id"].nunique())
    logger.info("Split: train=%d val=%d test=%d", len(train), len(val), len(test))

    data_info = {
        "source": "clean ratings (US1.3, data/processed)",
        "ratings": int(len(df)),
        "users": int(df["user_id"].nunique()),
        "movies": n_movies,
        "cleaning_min_ratings": (cfg.get("data") or {}).get("min_ratings"),
        # Fingerprint of the exact rows used (independent of the file format), so a
        # run can be checked against the data even when DVC is not available.
        "ratings_content_md5": hashlib.md5(
            pd.util.hash_pandas_object(df[["user_id", "movie_id", "rating", "timestamp"]],
                                       index=False).values.tobytes()
        ).hexdigest(),
    }
    report: Dict[str, Any] = {
        "data": data_info,
        "split_config": split_cfg,
        "split_summary": split_summary(train, val, test),
        "evaluation_config": {"k": k, "threshold": threshold, "users": "all test users",
                              "exclude_seen": True, "selection_metric": ndcg_key},
        "tuning": {},
        "test": {},
    }
    per_user: Dict[str, pd.DataFrame] = {}
    final_models: Dict[str, Any] = {}

    for name in models:
        recipe = RECIPES[name]
        # 2. Tuning: every candidate trained on TRAIN, scored on VALIDATION
        trials = []
        for params in recipe["candidates"](cfg, config_path):
            t0 = time.time()
            model, used = recipe["fit"](params, train, val)
            val_metrics = evaluate_ranking(model, val, k=k, threshold=threshold)["metrics"]
            trials.append({"params": used, "validation": val_metrics,
                           "train_seconds": round(time.time() - t0, 1)})
            logger.info("[%s] %s -> val %s=%.4f", name, used, ndcg_key, val_metrics[ndcg_key])
        best = max(trials, key=lambda t: t["validation"][ndcg_key])
        report["tuning"][name] = {"trials": trials, "best_params": best["params"]}

        # 3. Final: refit best params on TRAIN+VALIDATION, score on TEST
        model, _ = recipe["fit"](best["params"], train_val, None)
        res = evaluate_ranking(model, test, k=k, threshold=threshold, n_movies=n_movies)
        report["test"][name] = {"params": best["params"], "metrics": res["metrics"]}
        per_user[name] = res["per_user"]
        final_models[name] = model
        logger.info("[%s] TEST %s", name, res["metrics"])

    # 4. Leaderboard and improvement over the popularity baseline
    board = sorted(report["test"], key=lambda n: report["test"][n]["metrics"][ndcg_key], reverse=True)
    report["leaderboard"] = [
        {"model": n, **{m: report["test"][n]["metrics"][m]
                        for m in (f"precision_at_{k}", f"recall_at_{k}", ndcg_key)}}
        for n in board
    ]
    report["best_model"] = board[0] if board else None
    if "popularity" in report["test"]:
        base = report["test"]["popularity"]["metrics"]
        report["improvement_vs_popularity_percent"] = {
            n: {m: round((report["test"][n]["metrics"][m] - base[m]) / base[m] * 100, 1) if base[m] else None
                for m in (f"precision_at_{k}", f"recall_at_{k}", ndcg_key)}
            for n in report["test"] if n != "popularity"
        }

    # 5. Casual users vs superusers (US2.2 t3), compared with the popularity baseline
    seg_cfg = cfg.get("models", {}).get("segments", {}) or {}
    segments, seg_info = assign_segments(
        train_val,
        casual_quantile=float(seg_cfg.get("casual_quantile", 0.25)),
        super_quantile=float(seg_cfg.get("super_quantile", 0.90)),
    )
    report["segments"] = {
        "definition": seg_info,
        "results": segment_report(per_user, segments, k=k, baseline="popularity",
                                  n_boot=int(seg_cfg.get("bootstrap_samples", 1000))),
    }

    # 6. MLflow (optional): one run per final model, with code + data versions
    report["tracking_runs"] = _log_to_mlflow(final_models, report, split_cfg, test) if enable_tracking else {}

    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)
    with open(out / report_name, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    logger.info("Report saved to %s", out / report_name)

    report["_per_user"] = per_user
    report["_final_models"] = final_models
    report["_splits"] = {"train": train, "validation": val, "test": test}
    return report


def _log_to_mlflow(final_models: Dict[str, Any], report: Dict[str, Any],
                   split_cfg: Dict[str, Any], test: pd.DataFrame) -> Dict[str, str]:
    runs: Dict[str, str] = {}
    try:
        from src.tracking.runs import log_training
    except Exception as exc:  # mlflow not installed
        logger.warning("MLflow tracking skipped: %s", exc)
        return runs
    for name, model in final_models.items():
        params = {k: v for k, v in report["test"][name]["params"].items()}
        metrics = {k: float(v) for k, v in report["test"][name]["metrics"].items()
                   if isinstance(v, (int, float))}
        try:
            runs[name] = log_training(
                model,
                model_name=f"ranking-{name}",
                params={**params, "split": split_cfg},
                seed=int(params.get("random_state", split_cfg["random_state"])),
                metrics=metrics,
                example=test[["user_id", "movie_id"]].head(5),
                tags={"user_story": "US2.2", "evaluation": "temporal-test-train+val",
                      "data.clean_ratings_md5": report["data"]["ratings_content_md5"],
                      "data.clean_ratings_rows": str(report["data"]["ratings"]),
                      "data.cleaning_min_ratings": str(report["data"]["cleaning_min_ratings"])},
                data_paths=["data/raw/ml-1m", "data/processed"],
            )
        except Exception as exc:
            logger.warning("MLflow logging failed for %s: %s (local report is kept)", name, exc)
    return runs


def print_leaderboard(report: Dict[str, Any]) -> None:
    k = report["evaluation_config"]["k"]
    print("\n" + "=" * 66)
    print(f"  TEST leaderboard (temporal split, clean data, all users, K={k})")
    print("=" * 66)
    print(f"  {'model':<12}{'Precision':>12}{'Recall':>12}{'NDCG':>12}{'Coverage':>12}")
    for row in report["leaderboard"]:
        cov = report["test"][row["model"]]["metrics"].get(f"coverage_at_{k}", float("nan"))
        print(f"  {row['model']:<12}{row[f'precision_at_{k}']:>12.4f}{row[f'recall_at_{k}']:>12.4f}"
              f"{row[f'ndcg_at_{k}']:>12.4f}{cov:>12.4f}")
    print("=" * 66)

    seg = report.get("segments")
    if not seg:
        return
    d = seg["definition"]
    print(f"\n  NDCG@{k} by user segment (casual <= {d['casual_max_ratings']:.0f} ratings, "
          f"super >= {d['super_min_ratings']:.0f})")
    models = [row["model"] for row in report["leaderboard"]]
    print("  " + f"{'segment':<10}{'users':>7}" + "".join(f"{m:>12}" for m in models))
    for name in SEGMENT_ORDER:
        data = seg["results"][name]
        vals = "".join(f"{data['models'][m][f'ndcg_at_{k}']:>12.4f}" for m in models)
        print(f"  {name:<10}{data['n_users']:>7}{vals}")
    print("\n  vs popularity (NDCG diff, 95% CI, * = significant)")
    for name in SEGMENT_ORDER:
        vs = seg["results"][name].get("vs_popularity", {})
        parts = [f"{m}: {v['ndcg_diff']:+.4f} [{v['ndcg_diff_ci95'][0]:+.4f},{v['ndcg_diff_ci95'][1]:+.4f}]"
                 f"{'*' if v['significantly_better'] or v['significantly_worse'] else ''}"
                 for m, v in vs.items()]
        print(f"  {name:<10}" + "  ".join(parts))
    print("=" * 66)


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Fair top-N comparison of recommenders (US2.2).")
    parser.add_argument("--config", default="params.yaml")
    parser.add_argument("--models", default=",".join(ALL_MODELS),
                        help=f"comma-separated subset of {ALL_MODELS}")
    parser.add_argument("--no-tracking", action="store_true", help="do not log runs to MLflow")
    parser.add_argument("--output-dir", default="reports")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    report = run_ranking_comparison(
        config_path=args.config,
        models=[m.strip() for m in args.models.split(",") if m.strip()],
        enable_tracking=not args.no_tracking,
        output_dir=args.output_dir,
    )
    print_leaderboard(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
