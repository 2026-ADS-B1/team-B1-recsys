"""Build precomputed serving artifacts so the API starts in seconds (US6.7 task 4, #82).

    python -m src.serving.build_artifacts                     # champion from MLflow + clean data
    python -m src.serving.build_artifacts --user-ids 1,2,3    # restrict liked_movies to demo users
    python -m src.serving.build_artifacts --model-source baseline
    python -m src.serving.build_artifacts --output artifacts/serving

Generates the 6 lightweight files consumed by the API at startup (without reading the
32M ratings and without importing mlflow or torch online):

    artifacts/serving/
        manifest.json         model_name, model_version, alias, run_id, created_at,
                              data_version, liked_threshold, n_movies, and file MD5s
        catalogue.parquet     movie_id, title, year, genres, n_ratings, mean_rating
        popular.parquet       movie_id, score (best first, filtered by serving.min_ratings)
        ease_B.npz            pruned EASE matrix B (scipy CSR float32, scores = x @ B)
        item_index.parquet    idx, movie_id (position in B <-> movie_id)
        liked_movies.parquet  user_id, movie_id, rating (int32/int32/float32, >= liked_threshold)

Rebuild these files after every champion promotion (US4.3) or demo-user / data update,
then upload them to the shared bucket (US6.7 task 2, #44).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import logging
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple, Union

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import scipy.sparse as sp  # noqa: E402
import yaml  # noqa: E402

from api.config import load_settings as load_serving_settings  # noqa: E402
from api.data import DETAIL_COLUMNS, load_movie_details, load_movies, load_ratings  # noqa: E402
from src.models.baseline import compute_movie_stats  # noqa: E402

logger = logging.getLogger(__name__)

DEFAULT_OUTPUT_DIR = "artifacts/serving"
DEFAULT_LIKED_THRESHOLD = 4.0
MANIFEST_FORMAT_VERSION = 1

_YEAR_RE = re.compile(r"\((\d{4})\)\s*$")


# -------------------------------------------------------------------- helpers
def file_md5(path: Union[str, Path], chunk: int = 1 << 20) -> str:
    """MD5 hex digest of a file (stored in manifest.json)."""
    h = hashlib.md5()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(chunk), b""):
            h.update(block)
    return h.hexdigest()


def _load_yaml(params_path: Union[str, Path]) -> Dict[str, Any]:
    path = Path(params_path)
    if not path.exists():
        return {}
    with open(path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def _resolve_liked_threshold(cfg: Dict[str, Any], override: Optional[float] = None) -> float:
    if override is not None:
        return float(override)
    ease_thr = (cfg.get("models", {}).get("ease", {}) or {}).get("implicit_min_rating")
    if ease_thr is not None:
        return float(ease_thr)
    eval_thr = (cfg.get("models", {}).get("evaluation", {}) or {}).get("threshold")
    if eval_thr is not None:
        return float(eval_thr)
    return DEFAULT_LIKED_THRESHOLD


def _resolve_demo_users(
    cfg: Dict[str, Any],
    user_ids: Optional[Sequence[int]] = None,
    all_users: bool = False,
) -> Optional[List[int]]:
    if all_users:
        return None
    if user_ids is not None:
        return [int(u) for u in user_ids]
    configured = (cfg.get("serving", {}) or {}).get("demo_user_ids")
    if configured:
        return [int(u) for u in configured]
    return None


def _resolve_data_paths(
    cfg: Dict[str, Any],
    movies_path: Optional[Union[str, Path]] = None,
    ratings_path: Optional[Union[str, Path]] = None,
) -> Tuple[Path, Path]:
    """Prefer explicit paths, then clean data/processed parquets, then serving paths."""
    processed_dir = Path((cfg.get("data", {}) or {}).get("processed_dir", "data/processed"))
    serving_cfg = cfg.get("serving", {}) or {}

    if movies_path is not None:
        m_path = Path(movies_path)
    elif (processed_dir / "movies.parquet").exists():
        m_path = processed_dir / "movies.parquet"
    else:
        m_path = Path(serving_cfg.get("movies_path", "data/raw/ml-32m/movies.csv"))

    if ratings_path is not None:
        r_path = Path(ratings_path)
    elif (processed_dir / "ratings.parquet").exists():
        r_path = processed_dir / "ratings.parquet"
    else:
        r_path = Path(serving_cfg.get("ratings_path", "data/raw/ml-32m/ratings.csv"))

    return m_path, r_path


def _resolve_data_version(ratings_path: Optional[Path] = None, repo_root: Union[str, Path] = ".") -> str:
    """DVC hash for the processed dataset if available, otherwise ratings file MD5."""
    dvc_pointer = Path(repo_root) / "data" / "processed.dvc"
    if dvc_pointer.exists():
        try:
            content = yaml.safe_load(dvc_pointer.read_text(encoding="utf-8")) or {}
            outs = content.get("outs") or []
            if outs and outs[0].get("md5"):
                return str(outs[0]["md5"])
        except Exception:
            pass
    if ratings_path is not None and ratings_path.exists():
        return file_md5(ratings_path)
    return "unknown"


# -------------------------------------------------------------- model loading
def _unwrap_pyfunc(loaded: Any) -> Any:
    impl = getattr(loaded, "_model_impl", None)
    py_model = getattr(impl, "python_model", None)
    inner = getattr(py_model, "model", None)
    return inner if inner is not None else loaded


def _load_champion_from_mlflow(
    params_path: Union[str, Path] = "params.yaml",
    tracking_settings: Any = None,
) -> Tuple[Any, Dict[str, Any]]:
    """Load the champion model from MLflow Model Registry (build-time only)."""
    import mlflow.pyfunc

    from src.registry.champion import current_champion
    from src.registry.connection import connect, registry_settings
    from src.tracking.config import load_settings as load_tracking_settings
    from src.tracking.runs import run_model_uri

    reg_cfg = registry_settings(params_path)
    model_name = str(reg_cfg["model_name"])
    alias = str(reg_cfg["champion_alias"])
    client = connect(tracking_settings or load_tracking_settings(params_path))
    champ = current_champion(client, model_name, alias)
    if champ is None:
        raise RuntimeError(
            f"No version with alias '{alias}' found for '{model_name}' in MLflow. "
            "Register and promote a champion first (US4.1 / US4.2), or use --model-source baseline."
        )

    uri = f"models:/{model_name}@{alias}"
    try:
        loaded = mlflow.pyfunc.load_model(uri)
    except Exception:
        fallback = run_model_uri(champ.run_id) if champ.run_id else champ.source
        loaded = mlflow.pyfunc.load_model(fallback)

    inner = _unwrap_pyfunc(loaded)
    meta = {
        "model_name": model_name,
        "model_version": str(champ.version),
        "alias": alias,
        "run_id": champ.run_id or (champ.tags or {}).get("run_id"),
        "model_type": (champ.tags or {}).get("model_type") or getattr(inner, "name", None),
    }
    return inner, meta


# ------------------------------------------------------------- table builders
def build_catalogue_table(
    movies_df: pd.DataFrame,
    ratings_df: pd.DataFrame,
    details: Optional[pd.DataFrame] = None,
) -> pd.DataFrame:
    """Build catalogue.parquet matching api/service.py::_build_catalogue exactly.

    Columns: movie_id (int32), title (str), year (Int32), genres (str, pipe-separated),
             n_ratings (int32), mean_rating (float32, rounded to 2 decimals), and the TMDB
             details poster_url, director, overview, runtime_min (null when unknown, US6.14).
    Ordered by n_ratings DESC, movie_id ASC.
    """
    stats = ratings_df.groupby("movie_id")["rating"].agg(["count", "mean"])
    table = movies_df[["movie_id", "title", "genres"]].merge(
        stats, left_on="movie_id", right_index=True, how="left"
    )
    table["count"] = table["count"].fillna(0).astype(np.int32)
    table = table.sort_values(["count", "movie_id"], ascending=[False, True]).reset_index(drop=True)

    titles = table["title"].fillna("Unknown title").astype(str)
    years: List[Optional[int]] = []
    for title in titles:
        m = _YEAR_RE.search(title)
        years.append(int(m.group(1)) if m else None)

    clean_genres: List[str] = []
    for raw_g in table["genres"]:
        if pd.isna(raw_g):
            clean_genres.append("")
        else:
            parts = [g for g in str(raw_g).split("|") if g and g != "(no genres listed)"]
            clean_genres.append("|".join(parts))

    mean_vals = table["mean"].round(2).astype(np.float32)

    # TMDB details, in the same order as the table (movies without details get nulls)
    if details is None:
        details = pd.DataFrame(columns=DETAIL_COLUMNS)
    extra = details.drop_duplicates("movie_id").set_index("movie_id").reindex(table["movie_id"])

    return pd.DataFrame(
        {
            "movie_id": table["movie_id"].astype(np.int32),
            "title": titles.astype(str),
            "year": pd.array(years, dtype="Int32"),
            "genres": pd.Series(clean_genres, dtype="object"),
            "n_ratings": table["count"].astype(np.int32),
            "mean_rating": mean_vals,
            "poster_url": extra["poster_url"].to_numpy(dtype=object),
            "director": extra["director"].to_numpy(dtype=object),
            "overview": extra["overview"].to_numpy(dtype=object),
            "runtime_min": pd.array(
                pd.to_numeric(extra["runtime_min"]).to_numpy(), dtype="Int32"
            ),
        }
    )


def build_popular_table(ratings_df: pd.DataFrame, min_ratings: int) -> pd.DataFrame:
    """Build popular.parquet: movie_id (int32), score (float32), best first."""
    ranked = compute_movie_stats(ratings_df, min_ratings=min_ratings)
    return pd.DataFrame(
        {
            "movie_id": ranked["movie_id"].astype(np.int32),
            "score": ranked["score"].astype(np.float32),
        }
    ).reset_index(drop=True)


def build_liked_movies_table(
    ratings_df: pd.DataFrame,
    *,
    liked_threshold: float = DEFAULT_LIKED_THRESHOLD,
    user_ids: Optional[Iterable[int]] = None,
) -> pd.DataFrame:
    """Build liked_movies.parquet: user_id (int32), movie_id (int32), rating (float32).

    Contains only ratings >= liked_threshold, optionally filtered to specific user_ids
    (e.g. the 3 demo users so RAM usage stays tiny online).
    """
    mask = ratings_df["rating"] >= float(liked_threshold)
    if user_ids is not None:
        wanted = set(int(u) for u in user_ids)
        mask = mask & ratings_df["user_id"].isin(wanted)

    sub = ratings_df.loc[mask, ["user_id", "movie_id", "rating"]].copy()
    sub = sub.sort_values(["user_id", "movie_id"], ascending=[True, True]).reset_index(drop=True)
    return pd.DataFrame(
        {
            "user_id": sub["user_id"].astype(np.int32),
            "movie_id": sub["movie_id"].astype(np.int32),
            "rating": sub["rating"].astype(np.float32),
        }
    )


def extract_ease_matrix(model: Any) -> Tuple[Optional[sp.csr_matrix], Optional[np.ndarray]]:
    """Extract (B_csr_float32, idx_to_movie) from an EASE-like model if present."""
    if model is None:
        return None, None

    raw_b = getattr(model, "_B", None)
    if raw_b is None and hasattr(model, "B"):
        try:
            raw_b = model.B
        except Exception:
            raw_b = None
    if raw_b is None:
        return None, None

    idx_to_movie = getattr(model, "idx_to_movie", None)
    if idx_to_movie is None or len(idx_to_movie) == 0:
        raise ValueError("Model exposes matrix B but is missing 'idx_to_movie' mapping.")

    if sp.issparse(raw_b):
        b_csr = raw_b.tocsr().astype(np.float32)
    else:
        b_csr = sp.csr_matrix(np.asarray(raw_b, dtype=np.float32))
    b_csr.eliminate_zeros()

    movie_ids = np.asarray(idx_to_movie, dtype=np.int32)
    if b_csr.shape != (len(movie_ids), len(movie_ids)):
        raise ValueError(
            f"Matrix B shape {b_csr.shape} does not match idx_to_movie length {len(movie_ids)}."
        )
    return b_csr, movie_ids


# --------------------------------------------------------------- main builder
def build_serving_artifacts(
    output_dir: Union[str, Path] = DEFAULT_OUTPUT_DIR,
    *,
    config_path: Union[str, Path] = "params.yaml",
    movies_df: Optional[pd.DataFrame] = None,
    ratings_df: Optional[pd.DataFrame] = None,
    movies_path: Optional[Union[str, Path]] = None,
    ratings_path: Optional[Union[str, Path]] = None,
    model: Optional[Any] = None,
    model_meta: Optional[Dict[str, Any]] = None,
    model_source: str = "mlflow",
    min_ratings: Optional[int] = None,
    liked_threshold: Optional[float] = None,
    user_ids: Optional[Sequence[int]] = None,
    all_users: bool = False,
    tracking_settings: Any = None,
) -> Dict[str, Any]:
    """Generate the precomputed serving artifacts directory and return its manifest."""
    cfg = _load_yaml(config_path)
    eff_min_ratings = (
        int(min_ratings)
        if min_ratings is not None
        else load_serving_settings(config_path).min_ratings
    )
    eff_liked_threshold = _resolve_liked_threshold(cfg, override=liked_threshold)
    eff_demo_users = _resolve_demo_users(cfg, user_ids=user_ids, all_users=all_users)

    # 1. Load data
    resolved_ratings_path: Optional[Path] = None
    if movies_df is None or ratings_df is None:
        m_path, r_path = _resolve_data_paths(cfg, movies_path=movies_path, ratings_path=ratings_path)
        resolved_ratings_path = r_path
        if movies_df is None:
            logger.info("Loading movies from %s", m_path)
            movies_df = load_movies(m_path)
        if ratings_df is None:
            logger.info("Loading ratings from %s", r_path)
            ratings_df = load_ratings(r_path)

    # 2. Resolve model
    if model is not None:
        resolved_meta = {
            "model_name": getattr(model, "name", "custom"),
            "model_version": "local",
            "alias": None,
            "run_id": None,
            "model_type": getattr(model, "name", type(model).__name__),
            **(model_meta or {}),
        }
    elif model_source.strip().lower() == "baseline":
        resolved_meta = {
            "model_name": "popularity-baseline",
            "model_version": "local",
            "alias": None,
            "run_id": None,
            "model_type": "popularity-baseline",
            **(model_meta or {}),
        }
    elif model_source.strip().lower() == "mlflow":
        model, resolved_meta = _load_champion_from_mlflow(
            config_path, tracking_settings=tracking_settings
        )
        if model_meta:
            resolved_meta.update(model_meta)
    else:
        raise ValueError(f"Unknown model_source '{model_source}'. Use 'mlflow' or 'baseline'.")

    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)

    # 3. Build and save each serving artifact
    details = load_movie_details(load_serving_settings(config_path).movie_details_path)
    catalogue_df = build_catalogue_table(movies_df, ratings_df, details)
    catalogue_file = out / "catalogue.parquet"
    catalogue_df.to_parquet(catalogue_file, index=False)

    popular_df = build_popular_table(ratings_df, min_ratings=eff_min_ratings)
    popular_file = out / "popular.parquet"
    popular_df.to_parquet(popular_file, index=False)

    liked_df = build_liked_movies_table(
        ratings_df,
        liked_threshold=eff_liked_threshold,
        user_ids=eff_demo_users,
    )
    liked_file = out / "liked_movies.parquet"
    liked_df.to_parquet(liked_file, index=False)

    b_csr, matrix_movie_ids = extract_ease_matrix(model)
    has_ease = b_csr is not None and matrix_movie_ids is not None

    files_written: List[str] = ["catalogue.parquet", "popular.parquet", "liked_movies.parquet"]

    if has_ease:
        b_file = out / "ease_B.npz"
        sp.save_npz(b_file, b_csr)
        item_index_df = pd.DataFrame(
            {
                "idx": np.arange(len(matrix_movie_ids), dtype=np.int32),
                "movie_id": matrix_movie_ids.astype(np.int32),
            }
        )
        files_written.append("ease_B.npz")
    else:
        # Remove stale ease_B.npz if rebuilding baseline over an existing directory
        stale_b = out / "ease_B.npz"
        if stale_b.exists():
            stale_b.unlink()
        sorted_ids = np.sort(catalogue_df["movie_id"].to_numpy(dtype=np.int32))
        item_index_df = pd.DataFrame(
            {
                "idx": np.arange(len(sorted_ids), dtype=np.int32),
                "movie_id": sorted_ids,
            }
        )

    item_index_file = out / "item_index.parquet"
    item_index_df.to_parquet(item_index_file, index=False)
    files_written.append("item_index.parquet")

    # 4. Write manifest.json with MD5 checksums of every artifact
    file_hashes = {name: file_md5(out / name) for name in sorted(files_written)}
    manifest: Dict[str, Any] = {
        "format_version": MANIFEST_FORMAT_VERSION,
        "model_name": resolved_meta["model_name"],
        "model_version": str(resolved_meta["model_version"]),
        "alias": resolved_meta.get("alias"),
        "run_id": resolved_meta.get("run_id"),
        "model_type": resolved_meta.get("model_type"),
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "data_version": _resolve_data_version(resolved_ratings_path),
        "liked_threshold": float(eff_liked_threshold),
        "min_ratings": int(eff_min_ratings),
        "n_movies": int(len(catalogue_df)),
        "n_popular_movies": int(len(popular_df)),
        "n_matrix_items": int(len(item_index_df)),
        "n_liked_rows": int(len(liked_df)),
        "n_liked_users": int(liked_df["user_id"].nunique()) if not liked_df.empty else 0,
        "demo_user_ids": eff_demo_users,
        "has_ease_matrix": bool(has_ease),
        "files": file_hashes,
    }
    manifest_file = out / "manifest.json"
    manifest_file.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    logger.info(
        "Built serving artifacts in %s (model=%s v%s, movies=%d, popular=%d, ease=%s, liked=%d rows)",
        out,
        manifest["model_name"],
        manifest["model_version"],
        manifest["n_movies"],
        manifest["n_popular_movies"],
        manifest["has_ease_matrix"],
        manifest["n_liked_rows"],
    )
    return manifest


def _parse_user_ids(raw: Optional[str]) -> Optional[List[int]]:
    if not raw:
        return None
    return [int(tok.strip()) for tok in raw.split(",") if tok.strip()]


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Build precomputed serving files for fast, low-memory API startup (US6.7 #82)."
    )
    parser.add_argument("--config", default="params.yaml", help="Path to params.yaml")
    parser.add_argument(
        "--output",
        default=DEFAULT_OUTPUT_DIR,
        help=f"Destination directory (default: {DEFAULT_OUTPUT_DIR})",
    )
    parser.add_argument(
        "--model-source",
        default="mlflow",
        choices=["mlflow", "baseline"],
        help="Export the MLflow champion (default) or popularity baseline only",
    )
    parser.add_argument("--movies-path", default=None, help="Override movies parquet/csv/dat path")
    parser.add_argument("--ratings-path", default=None, help="Override ratings parquet/csv/dat path")
    parser.add_argument("--min-ratings", type=int, default=None, help="Override serving.min_ratings")
    parser.add_argument(
        "--liked-threshold",
        type=float,
        default=None,
        help="Minimum rating to count as liked (default from params.yaml)",
    )
    parser.add_argument(
        "--user-ids",
        default=None,
        help="Comma-separated user IDs to include in liked_movies.parquet (e.g. the 3 demo users)",
    )
    parser.add_argument(
        "--all-users",
        action="store_true",
        help="Keep liked movies for every user instead of serving.demo_user_ids",
    )
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    manifest = build_serving_artifacts(
        output_dir=args.output,
        config_path=args.config,
        movies_path=args.movies_path,
        ratings_path=args.ratings_path,
        model_source=args.model_source,
        min_ratings=args.min_ratings,
        liked_threshold=args.liked_threshold,
        user_ids=_parse_user_ids(args.user_ids),
        all_users=args.all_users,
    )
    print(json.dumps(manifest, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
