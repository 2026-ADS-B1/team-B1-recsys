"""Champion selection: a model version becomes champion only if it is better (US4.2).

    python -m src.registry.champion --version 3              # compare v3 with the champion
    python -m src.registry.champion --version 3 --dry-run    # only report, change nothing
    python -m src.registry.champion --version 1 2 3          # one after another, in order

The API (Epic 6) serves models:/recommender@champion. A candidate version takes the
`champion` alias only if ALL of these hold:

    1. it has the selection metric (`registry.metric`, NDCG@10) in its training run;
    2. it was evaluated the same way as the champion: the run tags listed in
       `registry.comparable_tags` (dataset, evaluation protocol) are equal — a
       MovieLens 1M score is never compared with a MovieLens 32M score;
    3. its metric is better than the champion's by more than `registry.min_improvement`
       (strictly: a tie keeps the current champion).

If there is no champion yet, the first version with the metric becomes champion.
The replaced champion keeps the alias `previous-champion` (to roll back quickly).
Every decision (promoted or not, and why) is written as tags on the candidate version
(champion.decision, champion.reason, champion.compared_with, ...), so the history of
the champion can be audited in the MLflow UI.
"""
from __future__ import annotations

import argparse
import logging
import math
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


@dataclass
class Decision:
    """Outcome of comparing a candidate version with the champion."""

    model_name: str
    candidate: str
    champion: Optional[str]
    metric: str
    candidate_value: Optional[float]
    champion_value: Optional[float]
    promoted: bool
    reason: str
    dry_run: bool = False

    def as_tags(self) -> Dict[str, str]:
        return {
            "champion.decision": "promoted" if self.promoted else "rejected",
            "champion.reason": self.reason,
            "champion.compared_with": self.champion or "none",
            "champion.metric": self.metric,
            "champion.candidate_value": _fmt(self.candidate_value),
            "champion.champion_value": _fmt(self.champion_value),
            "champion.checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }


def _fmt(value: Optional[float]) -> str:
    return "none" if value is None else f"{value:.6g}"


def is_better(candidate: Optional[float], champion: Optional[float],
              higher_is_better: bool = True, min_improvement: float = 0.0) -> bool:
    """The promotion rule. True only if the candidate beats the champion by more than
    `min_improvement`; a missing/NaN candidate is never better; no champion -> True."""
    if candidate is None or (isinstance(candidate, float) and math.isnan(candidate)):
        return False
    if champion is None:
        return True
    gain = candidate - champion if higher_is_better else champion - candidate
    return gain > min_improvement


def _run_of(client, mv):
    run_id = mv.run_id or (mv.tags or {}).get("run_id")
    return client.get_run(run_id) if run_id else None


def version_metric(client, mv, metric: str) -> Optional[float]:
    """The metric of the version's training run (or its metric.<name> tag)."""
    run = _run_of(client, mv)
    if run is not None and metric in run.data.metrics:
        return float(run.data.metrics[metric])
    tag = (mv.tags or {}).get(f"metric.{metric}")
    return float(tag) if tag not in (None, "") else None


def version_run_tags(client, mv) -> Dict[str, str]:
    run = _run_of(client, mv)
    return {**(mv.tags or {}), **(run.data.tags if run is not None else {})}


def current_champion(client, model_name: str, alias: str):
    """The version that has the champion alias, or None."""
    from mlflow.exceptions import MlflowException

    try:
        return client.get_model_version_by_alias(model_name, alias)
    except MlflowException:
        return None


def decide(client, version: str | int, settings: Dict[str, Any]) -> Decision:
    """Compare `version` with the current champion (does not change anything)."""
    name, metric = settings["model_name"], settings["metric"]
    cand = client.get_model_version(name, str(version))
    champ = current_champion(client, name, settings["champion_alias"])
    cand_value = version_metric(client, cand, metric)

    def result(promoted: bool, reason: str, champ_value: Optional[float] = None) -> Decision:
        return Decision(name, str(cand.version), None if champ is None else str(champ.version),
                        metric, cand_value, champ_value, promoted, reason)

    if champ is not None and str(champ.version) == str(cand.version):
        return result(False, "already the champion", cand_value)
    if cand_value is None or math.isnan(cand_value):
        return result(False, f"candidate has no {metric}")
    if champ is None:
        return result(True, f"no champion yet: first version with {metric}")

    champ_value = version_metric(client, champ, metric)
    if champ_value is None:
        return result(False, f"champion v{champ.version} has no {metric}: fix it or move the alias by hand")
    cand_tags, champ_tags = version_run_tags(client, cand), version_run_tags(client, champ)
    for tag in settings.get("comparable_tags") or []:
        if cand_tags.get(tag) != champ_tags.get(tag):
            return result(False, f"not comparable: {tag} '{cand_tags.get(tag)}' vs champion "
                                 f"'{champ_tags.get(tag)}'", champ_value)
    if is_better(cand_value, champ_value, bool(settings["higher_is_better"]),
                 float(settings["min_improvement"])):
        return result(True, f"{metric} {cand_value:.4f} beats champion v{champ.version} "
                            f"({champ_value:.4f}, {cand_value - champ_value:+.4f})", champ_value)
    return result(False, f"not better: {metric} {cand_value:.4f} vs champion v{champ.version} "
                         f"{champ_value:.4f} (needs > {float(settings['min_improvement']):+g})", champ_value)


def promote_if_better(version: str | int, *, client=None, params_path: str | Path = "params.yaml",
                      dry_run: bool = False) -> Decision:
    """Compare `version` with the champion and move the champion alias only if it is better."""
    settings = registry_settings(params_path)
    client = client or connect()
    decision = decide(client, version, settings)
    decision.dry_run = dry_run
    if dry_run or decision.reason == "already the champion":
        return decision

    name = settings["model_name"]
    for key, value in decision.as_tags().items():
        client.set_model_version_tag(name, decision.candidate, key, value)
    if decision.promoted:
        if decision.champion is not None:
            client.set_registered_model_alias(name, settings["previous_alias"], decision.champion)
            client.set_model_version_tag(name, decision.champion, "champion.replaced_by", decision.candidate)
        client.set_registered_model_alias(name, settings["champion_alias"], decision.candidate)
    logger.info("v%s: %s (%s)", decision.candidate, "PROMOTED" if decision.promoted else "kept champion",
                decision.reason)
    return decision


def promote_in_order(versions: Sequence[str | int], **kwargs) -> List[Decision]:
    """Evaluate several versions one after another (each one against the champion of that moment)."""
    client = kwargs.pop("client", None) or connect()
    return [promote_if_better(v, client=client, **kwargs) for v in versions]


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Promote a model version to champion only if it is better (US4.2).")
    parser.add_argument("--version", nargs="+", required=True, help="version(s) to evaluate, in order")
    parser.add_argument("--dry-run", action="store_true", help="report the decision, change nothing")
    parser.add_argument("--params", default="params.yaml")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    decisions = promote_in_order(args.version, params_path=args.params, dry_run=args.dry_run)
    for d in decisions:
        status = "PROMOTED" if d.promoted else "not promoted"
        print(f"v{d.candidate}: {status}{' (dry run)' if d.dry_run else ''} - {d.reason}")
    settings = registry_settings(args.params)
    champ = current_champion(connect(), settings["model_name"], settings["champion_alias"])
    print(f"champion: {'none' if champ is None else 'v' + str(champ.version)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
