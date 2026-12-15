"""Lightweight loader and EASE scorer for precomputed serving artifacts (US6.7 #82).

Online (Render / Docker) this module uses ONLY numpy, scipy and pandas — never
mlflow or torch — so the service starts in seconds and fits inside 512 MB RAM.

Expected directory layout (built by `python -m src.serving.build_artifacts`):
    manifest.json         model metadata and MD5 checksums of every file
    catalogue.parquet     movie_id, title, year, genres, n_ratings, mean_rating
    popular.parquet       movie_id, score (best first, filtered by min_ratings)
    ease_B.npz            (optional) pruned EASE CSR float32 matrix (scores = x @ B)
    item_index.parquet    idx, movie_id
    liked_movies.parquet  user_id, movie_id, rating (int32/int32/float32)
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable

import numpy as np
import pandas as pd
import scipy.sparse as sp


class ArtifactsLoadError(Exception):
    """Precomputed serving artifacts are missing, incomplete or corrupted."""


@dataclass
class PrecomputedBundle:
    """In-memory representation of the precomputed serving directory."""

    manifest: dict[str, Any]
    catalogue: list[dict[str, Any]]
    popular_items: list[dict[str, Any]]
    idx_to_movie: np.ndarray
    movie_to_idx: dict[int, int]
    liked_by_user: dict[int, frozenset[int]]
    liked_ratings_by_user: dict[int, list[tuple[int, float]]] = field(default_factory=dict)
    ease_B: sp.csr_matrix | None = None

    @property
    def model_info(self) -> dict[str, Any]:
        """Metadata returned by GET /health (read directly from manifest.json)."""
        is_baseline = (
            not self.manifest.get("has_ease_matrix")
            and self.manifest.get("model_name") == "popularity-baseline"
        )
        return {
            "source": "baseline" if is_baseline else "precomputed",
            "name": self.manifest.get("model_name", "unknown"),
            "alias": self.manifest.get("alias"),
            "version": str(self.manifest.get("model_version", "unknown")),
            "run_id": self.manifest.get("run_id"),
        }

    @property
    def label(self) -> str:
        """Short label sent back as `source` in POST /recommend."""
        info = self.model_info
        if info["source"] == "baseline":
            return "popularity-baseline"
        alias = info.get("alias") or "precomputed"
        return f"{info['name']}@{alias} v{info['version']}"


def _file_md5(path: Path, chunk: int = 1 << 20) -> str:
    h = hashlib.md5()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(chunk), b""):
            h.update(block)
    return h.hexdigest()


def _optional(value: Any, cast: Callable[[Any], Any] = str) -> Any:
    """None for a missing value (None / NaN / <NA>), else the value as `cast`."""
    return None if value is None or pd.isna(value) else cast(value)


def _parse_genres(raw: Any) -> list[str]:
    if raw is None or (isinstance(raw, float) and np.isnan(raw)):
        return []
    if isinstance(raw, (list, tuple, np.ndarray)):
        return [str(g) for g in raw if str(g) and str(g) != "(no genres listed)"]
    text = str(raw).strip()
    if not text:
        return []
    return [g for g in text.split("|") if g and g != "(no genres listed)"]


def score_liked_movies(
    ease_B: sp.csr_matrix,
    movie_to_idx: dict[int, int],
    liked_movie_ids: Iterable[int],
) -> np.ndarray:
    """Compute EASE scores `x @ B` for a user from their liked movie IDs (float32).

    Reusable by US2.3 (#182): works with any CSR matrix `B` and `movie_to_idx` mapping,
    whether loaded from MLflow locally or from `ease_B.npz` online.
    """
    indices = [movie_to_idx[int(m)] for m in liked_movie_ids if int(m) in movie_to_idx]
    n_items = ease_B.shape[1]
    if not indices:
        return np.zeros(n_items, dtype=np.float32)
    # Sum the rows of B corresponding to liked movies (identical to binary x @ B)
    row_sum = ease_B[indices].sum(axis=0)
    return np.asarray(row_sum, dtype=np.float32).ravel()


def make_ease_predict(
    ease_B: sp.csr_matrix,
    movie_to_idx: dict[int, int],
    liked_by_user: dict[int, frozenset[int]],
) -> Callable[[pd.DataFrame], pd.Series]:
    """Build a predict(pairs_df) callable matching api/service.py's scorer contract."""

    def _predict(pairs_df: pd.DataFrame) -> pd.Series:
        if pairs_df.empty:
            return pd.Series(dtype=float)
        # In api/service.py all rows in a single call share one user_id; handle general case too.
        user_ids = pairs_df["user_id"].to_numpy()
        movie_ids = pairs_df["movie_id"].to_numpy()

        if len(set(user_ids)) == 1:
            uid = int(user_ids[0])
            all_scores = score_liked_movies(ease_B, movie_to_idx, liked_by_user.get(uid, ()))
            out = [
                float(all_scores[movie_to_idx[int(m)]]) if int(m) in movie_to_idx else 0.0
                for m in movie_ids
            ]
            return pd.Series(out, index=pairs_df.index, dtype=float)

        cache: dict[int, np.ndarray] = {}
        out = []
        for u_raw, m_raw in zip(user_ids, movie_ids):
            uid = int(u_raw)
            mid = int(m_raw)
            if uid not in cache:
                cache[uid] = score_liked_movies(ease_B, movie_to_idx, liked_by_user.get(uid, ()))
            idx = movie_to_idx.get(mid)
            out.append(float(cache[uid][idx]) if idx is not None else 0.0)
        return pd.Series(out, index=pairs_df.index, dtype=float)

    return _predict


def load_precomputed_bundle(
    artifacts_dir: str | Path,
    *,
    verify_checksums: bool = False,
) -> PrecomputedBundle:
    """Load the 6 precomputed serving files from `artifacts_dir`."""
    root = Path(artifacts_dir)
    manifest_path = root / "manifest.json"
    if not manifest_path.exists():
        raise ArtifactsLoadError(
            f"Precomputed serving manifest not found at {manifest_path}. "
            "Build it with `python -m src.serving.build_artifacts`."
        )

    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise ArtifactsLoadError(f"Invalid manifest JSON at {manifest_path}: {exc}") from exc

    required = ["catalogue.parquet", "popular.parquet", "item_index.parquet", "liked_movies.parquet"]
    if manifest.get("has_ease_matrix"):
        required.append("ease_B.npz")

    for filename in required:
        if not (root / filename).exists():
            raise ArtifactsLoadError(f"Missing precomputed artifact: {root / filename}")

    if verify_checksums:
        for filename, expected_md5 in (manifest.get("files") or {}).items():
            fpath = root / filename
            if not fpath.exists():
                raise ArtifactsLoadError(f"Manifest lists missing file: {fpath}")
            actual = _file_md5(fpath)
            if actual != expected_md5:
                raise ArtifactsLoadError(
                    f"Checksum mismatch for {filename}: expected {expected_md5}, got {actual}"
                )

    # 1. Catalogue
    cat_df = pd.read_parquet(root / "catalogue.parquet")
    catalogue: list[dict[str, Any]] = []
    meta_by_id: dict[int, tuple[str, list[str]]] = {}
    for row in cat_df.itertuples(index=False):
        mid = int(row.movie_id)
        title = str(row.title) if pd.notna(row.title) else "Unknown title"
        genres = _parse_genres(row.genres)
        year = int(row.year) if pd.notna(row.year) else None
        mean_r = round(float(row.mean_rating), 2) if pd.notna(row.mean_rating) else None
        meta_by_id[mid] = (title, genres)
        catalogue.append(
            {
                "movie_id": mid,
                "title": title,
                "year": year,
                "genres": genres,
                "n_ratings": int(row.n_ratings),
                "mean_rating": mean_r,
                # TMDB details (US6.14). Files built before them don't have the columns.
                **{
                    name: _optional(getattr(row, name, None))
                    for name in ("poster_url", "director", "overview")
                },
                "runtime_min": _optional(getattr(row, "runtime_min", None), int),
            }
        )

    # 2. Popularity ranking (already filtered by min_ratings, best first)
    pop_df = pd.read_parquet(root / "popular.parquet")
    popular_items: list[dict[str, Any]] = []
    for row in pop_df.itertuples(index=False):
        mid = int(row.movie_id)
        title, genres = meta_by_id.get(mid, ("Unknown title", []))
        popular_items.append(
            {
                "movie_id": mid,
                "title": title,
                "genres": genres,
                "score": float(row.score),
            }
        )

    # 3. Item index <-> EASE matrix B
    idx_df = pd.read_parquet(root / "item_index.parquet").sort_values("idx")
    idx_to_movie = idx_df["movie_id"].to_numpy(dtype=np.int64)
    movie_to_idx = {int(m): int(i) for i, m in zip(idx_df["idx"], idx_to_movie)}

    ease_b: sp.csr_matrix | None = None
    b_path = root / "ease_B.npz"
    if manifest.get("has_ease_matrix") and b_path.exists():
        ease_b = sp.load_npz(b_path).tocsr().astype(np.float32)

    # 4. Liked movies per user
    liked_df = pd.read_parquet(root / "liked_movies.parquet")
    liked_by_user: dict[int, frozenset[int]] = {}
    liked_ratings_by_user: dict[int, list[tuple[int, float]]] = {}
    if not liked_df.empty:
        for uid, group in liked_df.groupby("user_id", sort=False):
            u = int(uid)
            mids = group["movie_id"].astype(int).tolist()
            rats = group["rating"].astype(float).tolist()
            liked_by_user[u] = frozenset(mids)
            liked_ratings_by_user[u] = list(zip(mids, rats))

    return PrecomputedBundle(
        manifest=manifest,
        catalogue=catalogue,
        popular_items=popular_items,
        idx_to_movie=idx_to_movie,
        movie_to_idx=movie_to_idx,
        liked_by_user=liked_by_user,
        liked_ratings_by_user=liked_ratings_by_user,
        ease_B=ease_b,
    )
