"""Change the model in use by moving the champion alias: promotion and rollback (US4.3).

    python -m src.registry.promote                   # promote the challenger
    python -m src.registry.promote --version 2       # move the champion to version 2 (go back)
    python -m src.registry.promote --challenger 4    # propose version 4 as challenger
    python -m src.registry.promote --version 2 --dry-run   # say what would happen, change nothing
    python -m src.registry.promote --no-publish            # move the alias only, keep the bucket

The API serves models:/recommender@champion. Which version that is depends only on
where the `champion` alias points, so the model in use is changed by moving a label,
with no code change:

    AC1  The version with the alias `challenger` gets `champion` and loses `challenger`.
    AC2  With --version N the alias `champion` moves to version N. It is the way to go
         back to a previous model.
    AC3  A version that does not exist stops the command with a message that names it;
         the `champion` alias does not change.
    AC5  The command prints the version that was champion before, the new champion and
         the link to the model page in MLflow.

The replaced champion keeps the alias `previous-champion`, and the move is written as
tags on the new champion (champion.decision = "manual", who, when, from which version).

This command is the manual decision of a person. The automatic check after a training,
that never lets a worse model in, is src/registry/champion.py (US4.2). Here a lower
score only prints a warning, because going back to an older model is a valid choice.

After moving the alias, the command builds the precomputed files of the new champion and
copies them to the shared bucket (US6.7 task 2, #44), which the online service reads when
it starts. It needs the data (`dvc pull`) and the DagsHub token. On local, restart the
service with MODEL_SOURCE=mlflow (GET /health shows the new version).
"""
from __future__ import annotations

import argparse
import getpass
import logging
import os
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from src.registry.connection import connect, registry_settings  # noqa: E402

logger = logging.getLogger(__name__)


class PromotionError(Exception):
    """The champion alias cannot be moved (unknown version, no challenger...). Nothing changed."""


@dataclass
class Promotion:
    """What a promotion or a rollback did."""

    model_name: str
    previous: Optional[str]          # version that was champion before (None: there was none)
    new: str                         # version that is champion now
    how: str                         # "challenger" or "version"
    changed: bool                    # False: that version was already the champion
    metric: str
    previous_value: Optional[float]
    new_value: Optional[float]
    url: Optional[str]               # page of the new champion in MLflow
    dry_run: bool = False


# ------------------------------------------------------------------ registry helpers
def _alias_version(client, model_name: str, alias: str) -> Optional[str]:
    from mlflow.exceptions import MlflowException

    try:
        return str(client.get_model_version_by_alias(model_name, alias).version)
    except MlflowException:
        return None


def existing_versions(client, model_name: str) -> List[str]:
    """Version numbers of the registered model, lowest first ([] if it does not exist)."""
    try:
        versions = client.search_model_versions(f"name='{model_name}'")
    except Exception:
        return []
    return [str(v) for v in sorted(int(mv.version) for mv in versions)]


def get_version(client, model_name: str, version: str | int):
    """The model version, or PromotionError with a message that names it (AC3)."""
    from mlflow.exceptions import MlflowException

    text = str(version).strip()
    known = existing_versions(client, model_name)
    hint = f"Existing versions: {', '.join(known)}." if known else f"'{model_name}' has no versions yet."
    if not text.isdigit():
        raise PromotionError(f"'{text}' is not a version number of '{model_name}'. {hint}")
    try:
        return client.get_model_version(model_name, text)
    except MlflowException:
        raise PromotionError(f"Version {text} of '{model_name}' does not exist. {hint}") from None


def _metric(client, mv, metric: str) -> Optional[float]:
    """The selection metric of the version: from its training run, else its metric.<name> tag."""
    run_id = mv.run_id or (mv.tags or {}).get("run_id")
    try:
        if run_id:
            value = client.get_run(run_id).data.metrics.get(metric)
            if value is not None:
                return float(value)
    except Exception:
        pass
    tag = (mv.tags or {}).get(f"metric.{metric}")
    return float(tag) if tag not in (None, "") else None


def model_page_url(tracking_uri: str, model_name: str, version: Optional[str] = None) -> Optional[str]:
    """Link to the model (or one version) in the MLflow UI; None for a local file/SQLite store."""
    if not str(tracking_uri).startswith(("http://", "https://")):
        return None
    url = f"{str(tracking_uri).rstrip('/')}/#/models/{model_name}"
    return f"{url}/versions/{version}" if version is not None else url


def _tracking_uri(client) -> str:
    return str(getattr(client, "tracking_uri", "") or os.getenv("MLFLOW_TRACKING_URI", ""))


def _who() -> str:
    try:
        return os.getenv("MLFLOW_TRACKING_USERNAME") or getpass.getuser()
    except Exception:
        return "unknown"


# --------------------------------------------------------------------------- actions
def set_challenger(version: str | int, *, client=None, params_path: str | Path = "params.yaml") -> str:
    """Give the `challenger` alias to a version (the one proposed to replace the champion)."""
    settings = registry_settings(params_path)
    client = client or connect()
    mv = get_version(client, settings["model_name"], version)
    client.set_registered_model_alias(settings["model_name"], settings["challenger_alias"], str(mv.version))
    return str(mv.version)


def move_champion(
    version: Optional[str | int] = None,
    *,
    client=None,
    params_path: str | Path = "params.yaml",
    dry_run: bool = False,
) -> Promotion:
    """Move the champion alias to the challenger (version=None) or to `version`.

    Raises PromotionError, without changing anything, if the version does not exist or
    there is no challenger to promote.
    """
    settings = registry_settings(params_path)
    name = settings["model_name"]
    champion_alias, challenger_alias = settings["champion_alias"], settings["challenger_alias"]
    client = client or connect()

    previous = _alias_version(client, name, champion_alias)
    challenger = _alias_version(client, name, challenger_alias)

    # 1. Which version becomes champion (every check happens before any change)
    if version is None:
        how = "challenger"
        if challenger is None:
            raise PromotionError(
                f"No version of '{name}' has the alias '{challenger_alias}', so there is nothing to "
                f"promote. Mark one with --challenger N or choose a version with --version N. "
                f"The '{champion_alias}' alias was not changed"
                + (f" (still version {previous})." if previous else ".")
            )
        target = get_version(client, name, challenger)
    else:
        how = "version"
        try:
            target = get_version(client, name, version)
        except PromotionError as exc:
            raise PromotionError(
                f"{exc} The '{champion_alias}' alias was not changed"
                + (f" (still version {previous})." if previous else ".")
            ) from None
    new = str(target.version)

    metric = settings["metric"]
    previous_value = _metric(client, client.get_model_version(name, previous), metric) if previous else None
    result = Promotion(
        model_name=name, previous=previous, new=new, how=how, changed=(new != previous),
        metric=metric, previous_value=previous_value, new_value=_metric(client, target, metric),
        url=model_page_url(_tracking_uri(client), name, new), dry_run=dry_run,
    )
    if dry_run:
        return result

    # 2. Move the labels
    if result.changed:
        if previous is not None:
            client.set_registered_model_alias(name, settings["previous_alias"], previous)
            client.set_model_version_tag(name, previous, "champion.replaced_by", new)
        client.set_registered_model_alias(name, champion_alias, new)
        tags: Dict[str, Any] = {
            "champion.decision": "manual",
            "champion.reason": (
                "manual promotion of the challenger" if how == "challenger"
                else f"manual move of the champion alias to version {new}"
            ),
            "champion.compared_with": previous or "none",
            "champion.checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "champion.moved_by": _who(),
        }
        for key, value in tags.items():
            client.set_model_version_tag(name, new, key, str(value))
    # The new champion is no longer a challenger (AC1), however it was chosen.
    if challenger == new:
        client.delete_registered_model_alias(name, challenger_alias)
    logger.info("champion of %s: %s -> %s (%s)", name, previous, new, how)
    return result


# ----------------------------------------------------------------------- online copy
def publish_online(version: str, params_path: str | Path = "params.yaml") -> Dict[str, Any]:
    """Build the precomputed files of the champion and copy them to the shared bucket.

    Returns the pointer written in the bucket. The online service takes it on its next start.
    """
    # Imported here: moving the alias does not need pandas, scipy or boto3.
    from api.config import load_settings as load_serving_settings
    import yaml

    from src.serving import bucket
    from src.tracking.config import load_settings as load_tracking_settings
    from src.serving.build_artifacts import build_serving_artifacts

    settings = bucket.load_settings(params_path)
    # A model of another registry (a local test one) must never replace the team's files.
    with open(params_path, encoding="utf-8") as f:
        team_uri = ((yaml.safe_load(f) or {}).get("tracking") or {}).get("uri")
    uri = load_tracking_settings(params_path).uri
    if uri != team_uri and not str(settings.endpoint_url).startswith("file://"):
        raise RuntimeError(
            f"The registry in use ({uri}) is not the team's ({team_uri}), so its model "
            "is not copied to the team bucket. Unset MLFLOW_TRACKING_URI."
        )
    # Without this file the build only warns, and the online app would lose its posters.
    details = Path(load_serving_settings(params_path).movie_details_path)
    if not details.exists():
        raise FileNotFoundError(f"{details} is missing. Run `dvc pull` first.")
    manifest = build_serving_artifacts(output_dir=settings.artifacts_dir, config_path=params_path)
    if str(manifest["model_version"]) != str(version):
        raise RuntimeError(
            f"The files built are of version {manifest['model_version']}, not {version}. "
            "Nothing was uploaded."
        )
    return bucket.upload(settings, folder=settings.artifacts_dir)


# ------------------------------------------------------------------------------- CLI
def _fmt(value: Optional[float]) -> str:
    return "n/a" if value is None else f"{value:.4f}"


def describe(result: Promotion) -> str:
    """The text printed by the command (AC5): champion before, champion now, MLflow link."""
    before = (
        f"version {result.previous} ({result.metric} {_fmt(result.previous_value)})"
        if result.previous else "none"
    )
    now = f"version {result.new} ({result.metric} {_fmt(result.new_value)})"
    lines = []
    if result.dry_run:
        lines.append("DRY RUN: nothing was changed.")
    if not result.changed:
        lines.append(f"Version {result.new} of '{result.model_name}' is already the champion: nothing to move.")
    else:
        action = "Promoted the challenger" if result.how == "challenger" else "Moved the champion alias"
        lines.append(f"{action} of '{result.model_name}'." if not result.dry_run
                     else f"Would move the champion alias of '{result.model_name}'.")
    lines.append(f"  Champion before: {before}")
    lines.append(f"  Champion now:    {now}")
    if (result.changed and result.previous_value is not None and result.new_value is not None
            and result.new_value < result.previous_value):
        lines.append(f"  WARNING: {result.metric} is lower than the previous champion's "
                     f"({_fmt(result.new_value)} < {_fmt(result.previous_value)}).")
    lines.append(f"  MLflow:          {result.url or 'local registry (no web page)'}")
    if result.changed and not result.dry_run:
        lines.append("  On local:        restart the service with MODEL_SOURCE=mlflow and check GET /health.")
        if result.previous:
            lines.append(f"  To go back:  python -m src.registry.promote --version {result.previous}")
    return "\n".join(lines)


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Move the champion alias: promote the challenger or go back to a version (US4.3)."
    )
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--version", help="move the champion alias to this version (e.g. to go back)")
    group.add_argument("--challenger", metavar="VERSION",
                       help="only give the challenger alias to this version (no promotion)")
    parser.add_argument("--dry-run", action="store_true", help="say what would happen, change nothing")
    parser.add_argument("--no-publish", action="store_true",
                        help="do not copy the new champion to the shared bucket (online service)")
    parser.add_argument("--params", default="params.yaml")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.WARNING, format="%(asctime)s [%(levelname)s] %(message)s")
    try:
        client = connect()
        if args.challenger is not None:
            settings = registry_settings(args.params)
            version = set_challenger(args.challenger, client=client, params_path=args.params)
            print(f"Version {version} of '{settings['model_name']}' is now the "
                  f"{settings['challenger_alias']}. Promote it with: python -m src.registry.promote")
            return 0
        result = move_champion(args.version, client=client, params_path=args.params, dry_run=args.dry_run)
    except PromotionError as exc:
        print(f"Not promoted: {exc}", file=sys.stderr)
        return 2
    print(describe(result))
    # Also when nothing moved: running it again for the champion retries a failed copy.
    if args.dry_run or args.no_publish:
        return 0
    print("Copying the champion to the shared bucket (this reads all the ratings)...", flush=True)
    try:
        pointer = publish_online(result.new, args.params)
    except Exception as exc:  # data, MLflow, network, credentials...
        print(f"NOT published: {exc}\n"
              f"The champion is version {result.new}, but the online service keeps the previous files. "
              f"Retry with: python -m src.registry.promote --version {result.new}", file=sys.stderr)
        return 1
    print(f"Published version {pointer['model_version']} in the bucket. "
          "Restart the online service (Render: Manual Deploy) to serve it.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
