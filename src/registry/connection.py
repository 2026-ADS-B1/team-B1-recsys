"""Connection to the team's MLflow Model Registry and registry settings (Epic 4).

Uses the tracking set-up of US3.2 (src/tracking/config.py): the server comes from
params.yaml -> tracking.uri and the credentials from MLFLOW_TRACKING_USERNAME /
MLFLOW_TRACKING_PASSWORD or .dvc/config.local. If none of them is set, the DagsHub
client login (`dagshub login`) is used when it is available.
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Dict, Optional, Union

import yaml

from src.tracking.config import TrackingSettings, configure, load_settings

DEFAULTS: Dict[str, Any] = {
    "model_name": "recommender",
    "champion_alias": "champion",
    "previous_alias": "previous-champion",
    "challenger_alias": "challenger",
    "metric": "ndcg_at_10",
    "higher_is_better": True,
    "min_improvement": 0.0,
    "comparable_tags": ["dataset", "evaluation"],
}


def registry_settings(params_path: Union[str, Path] = "params.yaml") -> Dict[str, Any]:
    """`registry` section of params.yaml merged over the defaults."""
    cfg: Dict[str, Any] = {}
    path = Path(params_path)
    if path.exists():
        with open(path, "r", encoding="utf-8") as f:
            cfg = (yaml.safe_load(f) or {}).get("registry", {}) or {}
    return {**DEFAULTS, **cfg}


def use_dagshub_login_if_needed(dvc_config: Union[str, Path] = ".dvc/config.local") -> Optional[str]:
    """Fill the MLflow credentials from the DagsHub client login when nothing else is set."""
    if os.getenv("MLFLOW_TRACKING_USERNAME") and os.getenv("MLFLOW_TRACKING_PASSWORD"):
        return "environment variables"
    if Path(dvc_config).exists():
        return str(dvc_config)
    try:
        import dagshub.auth
        from dagshub.common.api import UserAPI

        token = dagshub.auth.get_token(host="https://dagshub.com", fail_if_no_token=True)
        os.environ["MLFLOW_TRACKING_USERNAME"] = UserAPI.get_user_from_token(token).username
        os.environ["MLFLOW_TRACKING_PASSWORD"] = token
        return "dagshub login"
    except Exception:  # dagshub client missing or not logged in: configure() explains
        return None


def connect(settings: Optional[TrackingSettings] = None):
    """Point MLflow (tracking + registry) at the team server and return a client."""
    from mlflow.tracking import MlflowClient

    settings = settings or load_settings()
    if settings.is_remote:
        use_dagshub_login_if_needed()
    configure(settings)
    return MlflowClient(tracking_uri=settings.uri, registry_uri=settings.uri)
