"""Register every trained model as a version in the MLflow Model Registry (US4.1).

    python -m src.registry.register --run-id <run_id> --note "why this version"
    python -m src.registry.register --run-id <a> --run-id <b> --note "..."

Each MLflow run of a training (logged with src.tracking.runs.log_training, US3.2)
becomes a new version of the registered model `registry.model_name` ("recommender",
the name the API loads, Epic 6). Every version records:

    code version   code.git_commit, code.git_branch, code.git_dirty, code.commit_url
    data version   data.version.<path> (DVC hashes), dataset, data.* checks
    scores         metric.<name> = value for every metric of the run
    note           the version description: the note + a one-line summary
    origin         run_id, model_type (run name), registered_by, registered_at

Rules:
    - Registering the same run twice returns the existing version (no duplicates).
    - Runs that cannot be reproduced are refused: code with local changes
      (code.git_dirty = true) or without a Git commit, unless --allow-dirty.
    - Runs tagged `superseded` (e.g. the MovieLens 1M runs) are refused unless
      --allow-superseded.
    - Only finished runs that have a model are registered.

Registering does NOT make a version the champion: that is US4.2
(src/registry/champion.py).
"""
from __future__ import annotations

import argparse
import getpass
import logging
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from src.registry.connection import connect, registry_settings  # noqa: E402

logger = logging.getLogger(__name__)

COPIED_TAG_PREFIXES = ("code.", "data.")
COPIED_TAGS = ("dataset", "evaluation", "device", "user_story", "model_name")
MAX_TAG_LENGTH = 5000


class RegistryError(Exception):
    """A run cannot be registered (not reproducible, superseded, no model...)."""


def version_tags_from_run(run) -> Dict[str, str]:
    """Code/data version, scores and origin of a run, as model-version tags."""
    tags = run.data.tags
    out: Dict[str, str] = {
        k: v for k, v in tags.items()
        if k.startswith(COPIED_TAG_PREFIXES) or k in COPIED_TAGS
    }
    if "model_name" in out:
        out["model_type"] = out.pop("model_name")
    out.update({f"metric.{k}": f"{v:.6g}" for k, v in run.data.metrics.items()})
    out["run_id"] = run.info.run_id
    out["run_name"] = run.info.run_name or ""
    return {k: str(v)[:MAX_TAG_LENGTH] for k, v in out.items()}


def describe(run, note: Optional[str], metric: str = "ndcg_at_10") -> str:
    """Version description: the note, then a one-line summary of what was registered."""
    tags, metrics = run.data.tags, run.data.metrics
    data_versions = ", ".join(
        f"{k.removeprefix('data.version.')}={v[:8]}" for k, v in sorted(tags.items())
        if k.startswith("data.version.")
    ) or "unknown"
    value = metrics.get(metric)
    summary = (
        f"{tags.get('model_name', run.info.run_name)} | {metric}="
        f"{'n/a' if value is None else f'{value:.4f}'} | code {tags.get('code.git_commit', 'unknown')[:7]}"
        f" | data {data_versions} | dataset {tags.get('dataset', 'unknown')} | run {run.info.run_id}"
    )
    return f"{note.strip()}\n\n{summary}" if note else summary


def check_registrable(run, allow_dirty: bool = False, allow_superseded: bool = False) -> None:
    """Raise RegistryError if the run must not become a model version."""
    tags = run.data.tags
    rid = run.info.run_id
    if run.info.status != "FINISHED":
        raise RegistryError(f"Run {rid} is {run.info.status}, not FINISHED.")
    if tags.get("superseded") == "true" and not allow_superseded:
        raise RegistryError(
            f"Run {rid} is tagged superseded ({tags.get('superseded_reason', 'no reason')}). "
            "Use --allow-superseded to register it anyway."
        )
    if not allow_dirty:
        if not tags.get("code.git_commit") or tags.get("code.git_commit") == "unknown":
            raise RegistryError(f"Run {rid} has no Git commit: it cannot be reproduced.")
        if tags.get("code.git_dirty") == "true":
            raise RegistryError(
                f"Run {rid} was trained with uncommitted code changes (code.git_dirty=true): "
                "it cannot be reproduced. Use --allow-dirty to register it anyway."
            )


def model_source(run) -> str:
    """Address of the run's model: the model_uri tag (MLflow 3) or runs:/<id>/model."""
    return run.data.tags.get("model_uri") or f"runs:/{run.info.run_id}/model"


def find_version_for_run(client, model_name: str, run_id: str):
    """The version of `model_name` already registered from `run_id`, if any."""
    try:
        versions = client.search_model_versions(f"name='{model_name}'")
    except Exception:  # registered model does not exist yet
        return None
    for mv in versions:
        if mv.run_id == run_id or (mv.tags or {}).get("run_id") == run_id:
            return mv
    return None


def ensure_registered_model(client, model_name: str) -> None:
    from mlflow.exceptions import MlflowException

    try:
        client.get_registered_model(model_name)
    except MlflowException:
        client.create_registered_model(
            model_name,
            description="Movie recommender of team B1. Each version = one training run "
                        "(US4.1); the alias 'champion' is the version served by the API (US4.2).",
        )


def register_run(
    run_id: str,
    *,
    client=None,
    model_name: Optional[str] = None,
    note: Optional[str] = None,
    allow_dirty: bool = False,
    allow_superseded: bool = False,
    params_path: str | Path = "params.yaml",
) -> Tuple[Any, bool]:
    """Register `run_id` as a new version. Returns (model_version, created)."""
    import mlflow

    settings = registry_settings(params_path)
    model_name = model_name or settings["model_name"]
    client = client or connect()

    run = client.get_run(run_id)
    check_registrable(run, allow_dirty=allow_dirty, allow_superseded=allow_superseded)

    existing = find_version_for_run(client, model_name, run_id)
    if existing is not None:
        logger.info("Run %s is already version %s of %s", run_id, existing.version, model_name)
        return existing, False

    ensure_registered_model(client, model_name)
    tags = version_tags_from_run(run)
    tags["registered_by"] = _user()
    tags["registered_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    if note:
        tags["note"] = note.strip()[:MAX_TAG_LENGTH]

    mv = mlflow.register_model(model_source(run), model_name, tags=tags)
    client.update_model_version(model_name, mv.version,
                                description=describe(run, note, settings["metric"]))
    logger.info("Registered run %s as %s version %s", run_id, model_name, mv.version)
    return client.get_model_version(model_name, mv.version), True


def register_runs(run_ids: Iterable[str], **kwargs) -> List[Tuple[Any, bool]]:
    """Register several runs in the given order (the first gets the lowest version)."""
    client = kwargs.pop("client", None) or connect()
    return [register_run(rid, client=client, **kwargs) for rid in run_ids]


def _user() -> str:
    try:
        import os

        return os.getenv("MLFLOW_TRACKING_USERNAME") or getpass.getuser()
    except Exception:
        return "unknown"


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Register training runs as model versions (US4.1).")
    parser.add_argument("--run-id", action="append", required=True, help="run to register (repeatable)")
    parser.add_argument("--note", default=None, help="why this version exists (stored as its description)")
    parser.add_argument("--model-name", default=None, help="registered model (default: registry.model_name)")
    parser.add_argument("--allow-dirty", action="store_true", help="also register non-reproducible runs")
    parser.add_argument("--allow-superseded", action="store_true", help="also register superseded runs")
    parser.add_argument("--params", default="params.yaml")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    try:
        results = register_runs(
            args.run_id, model_name=args.model_name, note=args.note, allow_dirty=args.allow_dirty,
            allow_superseded=args.allow_superseded, params_path=args.params,
        )
    except RegistryError as exc:
        print(f"Not registered: {exc}", file=sys.stderr)
        return 2
    metric = registry_settings(args.params)["metric"]
    print(f"\n{'version':>8}  {'new':<4} {'model':<22} {metric:>12}  {'code':<8} run")
    for mv, created in results:
        t = mv.tags or {}
        print(f"{str(mv.version):>8}  {'yes' if created else 'no':<4} {t.get('model_type', '')[:22]:<22} "
              f"{t.get(f'metric.{metric}', 'n/a'):>12}  {t.get('code.git_commit', '')[:7]:<8} {t.get('run_id')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
