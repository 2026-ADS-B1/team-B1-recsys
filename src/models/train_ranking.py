"""Fair top-N comparison of the recommenders on the clean MovieLens 32M (US2.2 Task5 + Task6).

    python -m src.models.train_ranking                 # models of params.yaml, logs to MLflow
    python -m src.models.train_ranking --no-tracking   # local only
    python -m src.models.train_ranking --models popularity,ease

Models (same data, same temporal split, same users, same metrics):
    popularity  - PopularityRanking: the US2.2 popularity baseline, vectorised
    ease        - EASERecommender (US2.2 Task4)
    bpr         - BPRRecommender (US2.2 Task4)
    svd         - MatrixFactorizationSVDModel (US2.2), not in the default list with 32M

Protocol (see src/models/ranking_eval.py):
    1. Per-user temporal split (split.py): newest 10 % of each user -> TEST,
       previous 10 % -> VALIDATION, rest -> TRAIN.
    2. Tuning: every configuration of params.yaml -> models.ranking_tuning is trained
       on TRAIN and scored on VALIDATION (NDCG@K).
    3. Retraining with the best: the best configuration is retrained on
       TRAIN + VALIDATION and scored once on TEST.
EASE and BPR run on the GPU when one is available (models.compute.device).

US2.2 Task6: the TEST results are also broken down into casual users, regular users
and superusers (params.yaml -> models.segments) and every model is compared with the
popularity baseline in each segment (paired bootstrap 95 % CI), see segments.py.

Output: reports/ranking_metrics.json and one MLflow run per final model.
"""
from __future__ import annotations

import os

os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")  # deterministic cuBLAS (BPR)

import argparse
import itertools
import json
import logging
import platform
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import pandas as pd  # noqa: E402
import yaml  # noqa: E402

from src.models.bpr import BPRRecommender  # noqa: E402
from src.models.clean_data import clean_data_info, load_clean_ratings  # noqa: E402
from src.models.ease import EASERecommender  # noqa: E402
from src.models.popularity_ranking import PopularityRanking  # noqa: E402
from src.models.ranking_base import resolve_device  # noqa: E402
from src.models.ranking_eval import evaluate_ranking, evaluation_users, split_summary  # noqa: E402
from src.models.reference import PopularityReferenceModel  # noqa: E402
from src.models.segments import SEGMENT_ORDER, assign_segments, segment_report  # noqa: E402
from src.models.split import load_split_params, train_val_test_split_ratings  # noqa: E402
from src.models.svd import MatrixFactorizationSVDModel  # noqa: E402

logger = logging.getLogger(__name__)

ALL_MODELS = ("popularity", "svd", "ease", "bpr")
DEFAULT_MODELS = ("popularity", "ease", "bpr")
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


@dataclass
class Context:
    cfg: Dict[str, Any]
    config_path: str | Path
    k: int
    threshold: float
    device: str
    train: pd.DataFrame
    val: pd.DataFrame          # full validation (SVD early stopping uses RMSE on it)
    val_eval: pd.DataFrame     # validation rows of the evaluated users

    @property
    def ndcg_key(self) -> str:
        return f"ndcg_at_{self.k}"

    def models_cfg(self, key: str) -> Dict[str, Any]:
        return dict(self.cfg.get("models", {}).get(key, {}) or {})

    def evaluate(self, model: Any, df: pd.DataFrame) -> Dict[str, Any]:
        return evaluate_ranking(model, df, k=self.k, threshold=self.threshold)["metrics"]


def _free_gpu() -> None:
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except ImportError:
        pass


# ----------------------------------------------------------- model "recipes"
# tune(ctx)                   -> (trials, best_params, extra)   trained on TRAIN, scored on VALIDATION
# refit(params, data, ctx)    -> model                          retrained on TRAIN + VALIDATION

def _tune_popularity(ctx: Context):
    params = {"min_ratings": PopularityReferenceModel.from_config(ctx.config_path).min_ratings}
    t0 = time.time()
    model = PopularityRanking(device=ctx.device, **params).fit(ctx.train)
    trial = {"params": params, "validation": ctx.evaluate(model, ctx.val_eval),
             "seconds": round(time.time() - t0, 1)}
    return [trial], params, {}


def _refit_popularity(params, data, ctx: Context):
    return PopularityRanking(device=ctx.device, **params).fit(data)


def _tune_svd(ctx: Context):
    m = MatrixFactorizationSVDModel.from_config(ctx.config_path)
    params = {"n_factors": m.n_factors, "learning_rate": m.learning_rate, "reg": m.reg,
              "epochs": m.epochs, "random_state": m.random_state,
              "early_stopping": m.early_stopping, "patience": m.patience}
    t0 = time.time()
    model = MatrixFactorizationSVDModel(**params).fit(ctx.train, val_df=ctx.val)
    params = {**params, "best_epoch": int(model.best_epoch)}
    trial = {"params": params, "validation": ctx.evaluate(model, ctx.val_eval),
             "seconds": round(time.time() - t0, 1)}
    return [trial], params, {}


def _refit_svd(params, data, ctx: Context):
    p = {**params, "epochs": int(params.get("best_epoch") or params["epochs"]), "early_stopping": False}
    p.pop("best_epoch", None)
    return MatrixFactorizationSVDModel(**p).fit(data)


def _tune_ease(ctx: Context):
    base = ctx.models_cfg("ease")
    grid = expand_grid(ctx.models_cfg("ranking_tuning").get("ease")) or [{}]
    grid = [{"l2_reg": float(g.get("l2_reg", base.get("l2_reg", 500.0))),
             "implicit_min_rating": g.get("implicit_min_rating", base.get("implicit_min_rating"))}
            for g in grid]
    trials = []
    # One Gram matrix per implicit_min_rating, re-used for every l2_reg.
    for thr in dict.fromkeys(g["implicit_min_rating"] for g in grid):
        t0 = time.time()
        model = EASERecommender(l2_reg=1.0, implicit_min_rating=thr, topk_neighbors=None, device=ctx.device)
        model.X = model.build_matrix(ctx.train)
        gram = model.compute_gram(model.X)
        gram_seconds = round(time.time() - t0, 1)
        for g in (g for g in grid if g["implicit_min_rating"] == thr):
            t1 = time.time()
            model.solve(gram, l2_reg=g["l2_reg"])
            metrics = ctx.evaluate(model, ctx.val_eval)
            trials.append({"params": dict(g), "validation": metrics,
                           "residual_max": model.fit_info.get("residual_max"),
                           "seconds": round(time.time() - t1, 1), "gram_seconds": gram_seconds})
            logger.info("[ease] %s -> val %s=%.4f", g, ctx.ndcg_key, metrics[ctx.ndcg_key])
        del gram, model
        _free_gpu()
    best = max(trials, key=lambda t: t["validation"][ctx.ndcg_key])
    best_params = {**best["params"], "topk_neighbors": base.get("topk_neighbors")}

    extra: Dict[str, Any] = {}
    if best_params["topk_neighbors"]:
        # The model that is saved is pruned: measure what pruning costs on VALIDATION.
        pruned = EASERecommender(device=ctx.device, **best_params).fit(ctx.train)
        extra["pruning"] = {
            "topk_neighbors": best_params["topk_neighbors"],
            "kept_weights": pruned.fit_info.get("kept_weights"),
            "validation_dense": best["validation"],
            "validation_pruned": ctx.evaluate(pruned, ctx.val_eval),
        }
        del pruned
        _free_gpu()
    return trials, best_params, extra


def _refit_ease(params, data, ctx: Context):
    return EASERecommender(device=ctx.device, **params).fit(data)


def _tune_bpr(ctx: Context):
    base = {k: v for k, v in ctx.models_cfg("bpr").items() if k != "device"}
    trials = []
    for combo in expand_grid(ctx.models_cfg("ranking_tuning").get("bpr")):
        p = {**base, **combo}
        t0 = time.time()
        model = BPRRecommender(device=ctx.device, eval_k=ctx.k, eval_threshold=ctx.threshold, **p)
        model.fit(ctx.train, val_df=ctx.val_eval)
        metrics = ctx.evaluate(model, ctx.val_eval)  # best weights restored
        trials.append({"params": {**p, "best_epoch": int(model.best_epoch)}, "validation": metrics,
                       "validation_history": model.validation_history,
                       "seconds": round(time.time() - t0, 1)})
        logger.info("[bpr] %s -> val %s=%.4f (best epoch %d)", combo, ctx.ndcg_key,
                    metrics[ctx.ndcg_key], model.best_epoch)
        del model
        _free_gpu()
    best = max(trials, key=lambda t: t["validation"][ctx.ndcg_key])
    return trials, best["params"], {}


def _refit_bpr(params, data, ctx: Context):
    # Retrain exactly the number of epochs that was best on validation (no early stop).
    p = {**params, "epochs": int(params.get("best_epoch") or params["epochs"])}
    p.pop("best_epoch", None)
    return BPRRecommender(device=ctx.device, eval_k=ctx.k, eval_threshold=ctx.threshold, **p).fit(data)


RECIPES: Dict[str, Tuple[Callable, Callable]] = {
    "popularity": (_tune_popularity, _refit_popularity),
    "svd": (_tune_svd, _refit_svd),
    "ease": (_tune_ease, _refit_ease),
    "bpr": (_tune_bpr, _refit_bpr),
}


# ------------------------------------------------------------------ pipeline
def environment_info(device: str) -> Dict[str, Any]:
    info: Dict[str, Any] = {"python": platform.python_version(), "device": device,
                            "host": platform.node(), "slurm_job_id": os.getenv("SLURM_JOB_ID")}
    try:
        import torch

        info["torch"] = torch.__version__
        if device.startswith("cuda") and torch.cuda.is_available():
            info["gpu"] = torch.cuda.get_device_name(0)
        info["cublas_workspace_config"] = os.getenv("CUBLAS_WORKSPACE_CONFIG")
    except ImportError:
        pass
    return info


def run_ranking_comparison(
    config_path: str | Path = "params.yaml",
    models: Optional[Sequence[str]] = None,
    ratings_df: Optional[pd.DataFrame] = None,
    enable_tracking: bool = True,
    output_dir: str | Path = "reports",
    report_name: str = DEFAULT_REPORT,
) -> Dict[str, Any]:
    """Tune on validation, retrain the best, score on test, save the report.

    The returned dict also has "_per_user" (per-user TEST metrics of each model) and
    "_final_models"; they are not saved to JSON.
    """
    cfg = load_config(config_path)
    models = list(models or cfg.get("models", {}).get("comparison", {}).get("models") or DEFAULT_MODELS)
    unknown = set(models) - set(ALL_MODELS)
    if unknown:
        raise ValueError(f"Unknown models {sorted(unknown)}; choose from {ALL_MODELS}")

    eval_cfg = cfg.get("models", {}).get("evaluation", {}) or {}
    k = int(eval_cfg.get("k", 10))
    threshold = float(eval_cfg.get("threshold", 4.0))
    device = resolve_device(cfg.get("models", {}).get("compute", {}).get("device", "auto"))
    split_cfg = load_split_params(config_path)
    timings: Dict[str, float] = {}

    # 1. Clean data + per-user temporal split
    t0 = time.time()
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
    timings["load_and_split"] = round(time.time() - t0, 1)
    n_movies = int(df["movie_id"].nunique())
    logger.info("Split: train=%d val=%d test=%d (%.0fs)", len(train), len(val), len(test),
                timings["load_and_split"])

    # 2. Users to evaluate (all, or a fixed seeded sample) — the same for every model
    users = evaluation_users(test, eval_cfg.get("sample_users"), int(eval_cfg.get("sample_seed", 42)))
    val_eval = val[val["user_id"].isin(users)]
    test_eval = test[test["user_id"].isin(users)]

    ctx = Context(cfg=cfg, config_path=config_path, k=k, threshold=threshold, device=device,
                  train=train, val=val, val_eval=val_eval)
    report: Dict[str, Any] = {
        "data": {"source": "clean ratings (US1.3, data/processed.dvc)", "ratings": int(len(df)),
                 "users": int(df["user_id"].nunique()), "movies": n_movies},
        "split_config": split_cfg,
        "split_summary": split_summary(train, val, test),
        "evaluation_config": {
            "k": k, "threshold": threshold, "exclude_seen": True, "selection_metric": ctx.ndcg_key,
            "protocol": "tune on validation (models trained on train); best retrained on "
                        "train+validation; scored once on test",
            "users_evaluated": int(len(users)),
            "users_with_test_ratings": int(test["user_id"].nunique()),
            "sample_users": eval_cfg.get("sample_users"),
            "sample_seed": int(eval_cfg.get("sample_seed", 42)),
        },
        "models": models,
        "environment": environment_info(device),
        "tuning": {},
        "test": {},
    }
    per_user: Dict[str, pd.DataFrame] = {}
    final_models: Dict[str, Any] = {}

    for name in models:
        tune, refit = RECIPES[name]
        t0 = time.time()
        trials, best_params, extra = tune(ctx)
        timings[f"{name}_tuning"] = round(time.time() - t0, 1)
        report["tuning"][name] = {"trials": trials, "best_params": best_params, **extra}

        t0 = time.time()
        model = refit(best_params, train_val, ctx)
        timings[f"{name}_refit"] = round(time.time() - t0, 1)
        res = evaluate_ranking(model, test_eval, k=k, threshold=threshold, n_movies=n_movies)
        report["test"][name] = {"params": best_params, "metrics": res["metrics"]}
        per_user[name] = res["per_user"]
        final_models[name] = model
        logger.info("[%s] TEST %s", name, res["metrics"])

    # 3. Leaderboard and improvement over the popularity baseline
    keys = (f"precision_at_{k}", f"recall_at_{k}", ctx.ndcg_key)
    board = sorted(report["test"], key=lambda n: report["test"][n]["metrics"][ctx.ndcg_key], reverse=True)
    report["leaderboard"] = [{"model": n, **{m: report["test"][n]["metrics"][m] for m in keys}} for n in board]
    report["best_model"] = board[0] if board else None
    if "popularity" in report["test"]:
        base = report["test"]["popularity"]["metrics"]
        report["improvement_vs_popularity_percent"] = {
            n: {m: round((report["test"][n]["metrics"][m] - base[m]) / base[m] * 100, 1) if base[m] else None
                for m in keys}
            for n in report["test"] if n != "popularity"
        }
    # 4. Casual users vs superusers (US2.2 Task6), compared with the popularity baseline
    seg_cfg = cfg.get("models", {}).get("segments", {}) or {}
    t0 = time.time()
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
    timings["segments"] = round(time.time() - t0, 1)
    report["timings_seconds"] = timings

    # 5. MLflow: one run per final model, with code + data versions
    report["tracking_runs"] = (
        _log_to_mlflow(final_models, report, split_cfg, test_eval, config_path) if enable_tracking else {}
    )

    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)
    with open(out / report_name, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, default=str)
    logger.info("Report saved to %s", out / report_name)

    report["_per_user"] = per_user
    report["_final_models"] = final_models
    report["_splits"] = {"train": train, "validation": val, "test": test}
    return report


# -------------------------------------------------------------------- MLflow
def ensure_mlflow_credentials() -> Optional[str]:
    """Use the DagsHub client login (`dagshub login` / dagshub.init) if no MLflow
    credentials are set and .dvc/config.local has none. Returns where they came from."""
    if os.getenv("MLFLOW_TRACKING_USERNAME") and os.getenv("MLFLOW_TRACKING_PASSWORD"):
        return "environment variables"
    if Path(".dvc/config.local").exists():
        return ".dvc/config.local"
    try:
        import dagshub.auth
        from dagshub.common.api import UserAPI

        token = dagshub.auth.get_token(host="https://dagshub.com", fail_if_no_token=True)
        os.environ["MLFLOW_TRACKING_USERNAME"] = UserAPI.get_user_from_token(token).username
        os.environ["MLFLOW_TRACKING_PASSWORD"] = token
        return "dagshub login"
    except Exception as exc:  # no dagshub client or not logged in
        logger.warning("No MLflow credentials found (%s)", exc)
        return None


def verify_clean_data_on_remote(info: Dict[str, Any], pointer: str = "data/processed.dvc") -> str:
    """'true' if the local clean parquet files have the MD5 listed by the DVC remote
    for the version in `pointer` ('false' if not, 'unknown' if it cannot be checked)."""
    try:
        import httpx

        md5 = yaml.safe_load(Path(pointer).read_text())["outs"][0]["md5"]
        dvc_cfg = Path(".dvc/config").read_text()
        url = next(line.split("=", 1)[1].strip() for line in dvc_cfg.splitlines() if "url" in line)
        auth = (os.environ["MLFLOW_TRACKING_USERNAME"], os.environ["MLFLOW_TRACKING_PASSWORD"])
        r = httpx.get(f"{url}/files/md5/{md5[:2]}/{md5[2:]}", auth=auth, timeout=60, follow_redirects=True)
        r.raise_for_status()
        remote = {f["relpath"]: f["md5"] for f in r.json()}
        checks = [remote.get(name) == info.get(f"{name.split('.')[0]}_parquet_md5")
                  for name in ("ratings.parquet", "movies.parquet")]
        return str(all(checks)).lower()
    except Exception as exc:
        logger.warning("Could not verify clean data against the DVC remote: %s", exc)
        return "unknown"


def _log_to_mlflow(final_models: Dict[str, Any], report: Dict[str, Any], split_cfg: Dict[str, Any],
                   test: pd.DataFrame, config_path: str | Path) -> Dict[str, str]:
    runs: Dict[str, str] = {}
    try:
        from src.tracking.runs import log_training
    except Exception as exc:  # mlflow not installed
        logger.warning("MLflow tracking skipped: %s", exc)
        return runs
    source = ensure_mlflow_credentials()
    info = clean_data_info(config_path)
    matches = verify_clean_data_on_remote(info) if source else "unknown"
    report["data"]["files"] = info
    report["data"]["matches_dvc_remote"] = matches
    data_tags = {
        "dataset": "movielens-32m-clean",
        "data.ratings_parquet_md5": str(info.get("ratings_parquet_md5")),
        "data.clean_ratings_rows": str(report["data"]["ratings"]),
        "data.matches_dvc_remote": matches,
    }
    env = report["environment"]
    for name, model in final_models.items():
        params = dict(report["test"][name]["params"])
        metrics = {k: float(v) for k, v in report["test"][name]["metrics"].items() if isinstance(v, (int, float))}
        try:
            runs[name] = log_training(
                model,
                model_name=f"ranking-{name}",
                params={**params, "split": split_cfg,
                        "evaluation.users": report["evaluation_config"]["users_evaluated"]},
                seed=int(params.get("random_state", split_cfg["random_state"])),
                metrics=metrics,
                example=test[["user_id", "movie_id"]].head(5),
                tags={"user_story": "US2.2", "evaluation": "temporal-test-train+val",
                      "device": str(env.get("gpu") or env.get("device")), **data_tags},
                data_paths=["data/processed"],
            )
        except Exception as exc:
            logger.warning("MLflow logging failed for %s: %s (local report is kept)", name, exc)
    return runs


def print_leaderboard(report: Dict[str, Any]) -> None:
    k = report["evaluation_config"]["k"]
    print("\n" + "=" * 70)
    print(f"  TEST leaderboard (temporal split, {report['evaluation_config']['users_evaluated']:,} users, K={k})")
    print("=" * 70)
    print(f"  {'model':<12}{'Precision':>12}{'Recall':>12}{'NDCG':>12}{'Coverage':>12}")
    for row in report["leaderboard"]:
        cov = report["test"][row["model"]]["metrics"].get(f"coverage_at_{k}", float("nan"))
        print(f"  {row['model']:<12}{row[f'precision_at_{k}']:>12.4f}{row[f'recall_at_{k}']:>12.4f}"
              f"{row[f'ndcg_at_{k}']:>12.4f}{cov:>12.4f}")
    print("=" * 70)

    seg = report.get("segments")
    if not seg:
        return
    d = seg["definition"]
    print(f"\n  NDCG@{k} by user segment (casual <= {d['casual_max_ratings']:.0f} ratings, "
          f"super >= {d['super_min_ratings']:.0f})")
    models = [row["model"] for row in report["leaderboard"]]
    print("  " + f"{'segment':<10}{'users':>9}" + "".join(f"{m:>12}" for m in models))
    for name in SEGMENT_ORDER:
        data = seg["results"][name]
        vals = "".join(f"{data['models'][m][f'ndcg_at_{k}']:>12.4f}" for m in models)
        print(f"  {name:<10}{data['n_users']:>9,}{vals}")
    print("\n  vs popularity (NDCG diff, 95% CI, * = significant)")
    for name in SEGMENT_ORDER:
        vs = seg["results"][name].get("vs_popularity", {})
        parts = [f"{m}: {v['ndcg_diff']:+.4f} [{v['ndcg_diff_ci95'][0]:+.4f},{v['ndcg_diff_ci95'][1]:+.4f}]"
                 f"{'*' if v['significantly_better'] or v['significantly_worse'] else ''}"
                 for m, v in vs.items()]
        print(f"  {name:<10}" + "  ".join(parts))
    print("=" * 70)


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Fair top-N comparison of recommenders (US2.2).")
    parser.add_argument("--config", default="params.yaml")
    parser.add_argument("--models", default=None,
                        help=f"comma-separated subset of {ALL_MODELS} (default: models.comparison.models)")
    parser.add_argument("--no-tracking", action="store_true", help="do not log runs to MLflow")
    parser.add_argument("--output-dir", default="reports")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    report = run_ranking_comparison(
        config_path=args.config,
        models=[m.strip() for m in args.models.split(",") if m.strip()] if args.models else None,
        enable_tracking=not args.no_tracking,
        output_dir=args.output_dir,
    )
    print_leaderboard(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
