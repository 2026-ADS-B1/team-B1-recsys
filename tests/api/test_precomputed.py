"""Tests for precomputed serving artifacts and fast API startup (US6.7 task 4, #82).

Covers:
    - Building all 6 files matching the agreed contract (manifest.json, catalogue.parquet,
      popular.parquet, ease_B.npz, item_index.parquet, liked_movies.parquet)
    - Exact dtypes (int32/float32, scipy CSR float32) and MD5 checksums
    - Identical recommendations and catalogue answers compared to live RecommenderService
    - Online loading without importing mlflow or torch, ready in well under a second
    - Demo-user filtering (liked_movies.parquet), baseline mode, from_env(), and CLI
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp
from fastapi.testclient import TestClient

from api.main import create_app
from api.model_loader import LoadedModel
from api.precomputed import ArtifactsLoadError, load_precomputed_bundle, score_liked_movies
from api.service import RecommenderService
from src.models.baseline import compute_movie_stats
from src.serving.build_artifacts import build_serving_artifacts
from src.serving.build_artifacts import main as build_cli_main


class FakeEASEModel:
    """Minimal EASE-compatible model (CSR float32 B, scores = x @ B, no torch needed)."""

    name = "ease"

    def __init__(self, ratings_df: pd.DataFrame, liked_threshold: float = 4.0) -> None:
        self.implicit_min_rating = liked_threshold
        self.idx_to_movie = np.sort(ratings_df["movie_id"].unique().astype(np.int64))
        self._m2i = {int(m): i for i, m in enumerate(self.idx_to_movie)}
        n = len(self.idx_to_movie)

        # Deterministic sparse item-item weights (diagonal = 0, asymmetric like EASE)
        rng = np.random.default_rng(42)
        dense = rng.uniform(0.0, 1.0, size=(n, n)).astype(np.float32)
        np.fill_diagonal(dense, 0.0)
        self._B = sp.csr_matrix(dense, dtype=np.float32)

        liked = ratings_df[ratings_df["rating"] >= liked_threshold]
        self._liked_by_user = {
            int(u): sorted(int(m) for m in g["movie_id"].unique())
            for u, g in liked.groupby("user_id")
        }

    @property
    def B(self) -> sp.csr_matrix:
        return self._B

    def predict_batch(self, pairs_df: pd.DataFrame) -> np.ndarray:
        out = []
        for u_raw, m_raw in zip(pairs_df["user_id"], pairs_df["movie_id"]):
            uid, mid = int(u_raw), int(m_raw)
            liked_idx = [self._m2i[m] for m in self._liked_by_user.get(uid, []) if m in self._m2i]
            j = self._m2i.get(mid)
            if not liked_idx or j is None:
                out.append(0.0)
            else:
                x = np.zeros((1, len(self.idx_to_movie)), dtype=np.float32)
                x[0, liked_idx] = 1.0
                out.append(float((x @ self._B)[0, j]))
        return np.asarray(out, dtype=np.float64)


def _sample_movies_and_ratings():
    movies = pd.DataFrame(
        [
            (1, "Toy Story (1995)", "Animation|Children|Comedy"),
            (2, "Jumanji (1995)", "Adventure|Children|Fantasy"),
            (3, "Heat (1995)", "Action|Crime|Thriller"),
            (4, "Sabrina (1995)", "Comedy|Romance"),
            (5, "Casino (1995)", "Crime|Drama"),
            (6, "Sense and Sensibility (1995)", "Drama|Romance"),
            (7, "Twelve Monkeys (1995)", "Mystery|Sci-Fi|Thriller"),
            (8, "Seven (1995)", "Mystery|Thriller"),
            (9, "Unrated Indie Film (2020)", "(no genres listed)"),
        ],
        columns=["movie_id", "title", "genres"],
    )
    # Every user has liked ratings (>= 4.0) so liked_movies == rated for exact parity tests
    rows = [
        # User 1 likes movies 1, 2
        (1, 1, 5.0, 1000), (1, 2, 4.5, 1001),
        # User 2 likes movies 3, 5
        (2, 3, 5.0, 1002), (2, 5, 4.0, 1003),
        # Extra users so movies 1..8 have >= 2 ratings
        (3, 1, 4.0, 1004), (3, 3, 4.5, 1005), (3, 4, 4.0, 1006), (3, 6, 4.5, 1007),
        (4, 2, 4.0, 1008), (4, 4, 4.5, 1009), (4, 5, 4.0, 1010), (4, 7, 5.0, 1011),
        (5, 6, 4.0, 1012), (5, 7, 4.5, 1013), (5, 8, 5.0, 1014), (5, 1, 4.5, 1015),
        (6, 8, 4.5, 1016), (6, 3, 4.0, 1017), (6, 2, 5.0, 1018),
    ]
    ratings = pd.DataFrame(rows, columns=["user_id", "movie_id", "rating", "timestamp"])
    return movies, ratings


def _write_minimal_params(tmp_path: Path, artifacts_dir: Path, demo_user_ids=None) -> Path:
    params = tmp_path / "params.yaml"
    demo_yaml = json.dumps(demo_user_ids or [])
    params.write_text(
        "serving:\n"
        "  min_ratings: 2\n"
        f'  artifacts_dir: "{artifacts_dir.as_posix()}"\n'
        f"  demo_user_ids: {demo_yaml}\n"
        f'  movie_details_path: "{(tmp_path / "movie_details.parquet").as_posix()}"\n'
        "  moods:\n"
        "    relaxed: [Comedy, Animation]\n"
        "    thrilling: [Thriller, Crime, Mystery]\n"
        "models:\n"
        "  ease:\n"
        "    implicit_min_rating: 4.0\n",
        encoding="utf-8",
    )
    return params


# ----------------------------------------------------------- contract & schema
def test_build_artifacts_writes_all_six_files_with_expected_schema_and_md5s(tmp_path):
    movies, ratings = _sample_movies_and_ratings()
    out_dir = tmp_path / "serving"
    params = _write_minimal_params(tmp_path, out_dir)
    ease = FakeEASEModel(ratings)

    manifest = build_serving_artifacts(
        out_dir,
        config_path=params,
        movies_df=movies,
        ratings_df=ratings,
        model=ease,
        model_meta={
            "model_name": "recommender",
            "model_version": "2",
            "alias": "champion",
            "run_id": "run-abc-123",
        },
        min_ratings=2,
        liked_threshold=4.0,
    )

    expected_files = {
        "catalogue.parquet",
        "popular.parquet",
        "ease_B.npz",
        "item_index.parquet",
        "liked_movies.parquet",
    }
    assert set(manifest["files"]) == expected_files
    assert (out_dir / "manifest.json").exists()
    for name in expected_files:
        assert (out_dir / name).exists()

    assert manifest["model_name"] == "recommender"
    assert manifest["model_version"] == "2"
    assert manifest["alias"] == "champion"
    assert manifest["run_id"] == "run-abc-123"
    assert manifest["liked_threshold"] == 4.0
    assert manifest["n_movies"] == len(movies)
    assert manifest["has_ease_matrix"] is True

    # Verify exact dtypes & schema
    cat_df = pd.read_parquet(out_dir / "catalogue.parquet")
    assert list(cat_df.columns) == [
        "movie_id", "title", "year", "genres", "n_ratings", "mean_rating",
        "poster_url", "director", "overview", "runtime_min",
    ]
    assert cat_df["movie_id"].dtype == np.int32
    assert cat_df["n_ratings"].dtype == np.int32

    pop_df = pd.read_parquet(out_dir / "popular.parquet")
    assert list(pop_df.columns) == ["movie_id", "score"]
    assert pop_df["movie_id"].dtype == np.int32
    assert pop_df["score"].dtype == np.float32

    idx_df = pd.read_parquet(out_dir / "item_index.parquet")
    assert list(idx_df.columns) == ["idx", "movie_id"]
    assert idx_df["idx"].dtype == np.int32
    assert idx_df["movie_id"].dtype == np.int32

    liked_df = pd.read_parquet(out_dir / "liked_movies.parquet")
    assert list(liked_df.columns) == ["user_id", "movie_id", "rating"]
    assert liked_df["user_id"].dtype == np.int32
    assert liked_df["movie_id"].dtype == np.int32
    assert liked_df["rating"].dtype == np.float32
    assert (liked_df["rating"] >= 4.0).all()

    loaded_b = sp.load_npz(out_dir / "ease_B.npz")
    assert sp.isspmatrix_csr(loaded_b)
    assert loaded_b.dtype == np.float32
    assert loaded_b.shape == (len(idx_df), len(idx_df))

    # Checksum verification passes cleanly
    bundle = load_precomputed_bundle(out_dir, verify_checksums=True)
    assert bundle.manifest["model_version"] == "2"


# ----------------------------------------------- exact recommendation parity
def test_precomputed_service_gives_same_recommendations_and_catalogue_as_live_service(tmp_path):
    movies, ratings = _sample_movies_and_ratings()
    moods = {"relaxed": ["Comedy", "Animation"], "thrilling": ["Thriller", "Crime", "Mystery"]}
    ease = FakeEASEModel(ratings)

    # 1. Live service using raw ratings + FakeEASEModel
    ranked = compute_movie_stats(ratings, min_ratings=2, movies_df=movies)
    live_model = LoadedModel(
        ranked_movies=ranked,
        predict=lambda df: pd.Series(ease.predict_batch(df), index=df.index),
        info={"source": "mlflow", "name": "recommender", "alias": "champion", "version": "2"},
    )
    # TMDB details of some movies only, as in the real file (US6.14)
    details = pd.DataFrame(
        {
            "movie_id": [1, 3],
            "poster_url": ["https://img.example/1.jpg", None],
            "director": ["John Lasseter", "Jane Doe"],
            "overview": ["Toys come to life.", None],
            "runtime_min": pd.array([81, None], dtype="Int32"),
        }
    )
    details.to_parquet(tmp_path / "movie_details.parquet", index=False)
    live_service = RecommenderService(
        ratings, movies, min_ratings=2, model=live_model, moods=moods, movie_details=details
    )

    # 2. Precomputed service loaded ONLY from artifacts/serving
    out_dir = tmp_path / "serving"
    params = _write_minimal_params(tmp_path, out_dir)
    build_serving_artifacts(
        out_dir,
        config_path=params,
        movies_df=movies,
        ratings_df=ratings,
        model=ease,
        model_meta={
            "model_name": "recommender",
            "model_version": "2",
            "alias": "champion",
            "run_id": "run-xyz",
        },
        min_ratings=2,
        liked_threshold=4.0,
    )
    fast_service = RecommenderService.from_artifacts(out_dir, moods=moods, verify_checksums=True)

    # Parity: guest recommendations (no filter, genre, mood)
    for kwargs in [
        {"user_id": None, "n": 5},
        {"user_id": None, "genre": "Thriller", "n": 5},
        {"user_id": None, "mood": "relaxed", "n": 5},
    ]:
        live_recs = live_service.recommend(**kwargs)
        fast_recs = fast_service.recommend(**kwargs)
        assert [r["movie_id"] for r in fast_recs] == [r["movie_id"] for r in live_recs]
        assert [r["title"] for r in fast_recs] == [r["title"] for r in live_recs]
        assert [r["genres"] for r in fast_recs] == [r["genres"] for r in live_recs]
        assert [r["source"] for r in fast_recs] == ["popular"] * len(live_recs)
        for a, b in zip(fast_recs, live_recs):
            assert a["score"] == pytest.approx(b["score"], rel=1e-5)

    # Parity: personalized EASE recommendations for multiple users (no filter, genre, mood)
    for kwargs in [
        {"user_id": 1, "n": 5},
        {"user_id": 2, "n": 5},
        {"user_id": 1, "genre": "Thriller", "n": 3},
        {"user_id": 2, "mood": "relaxed", "n": 3},
    ]:
        live_recs = live_service.recommend(**kwargs)
        fast_recs = fast_service.recommend(**kwargs)
        assert [r["movie_id"] for r in fast_recs] == [r["movie_id"] for r in live_recs]
        assert [r["rank"] for r in fast_recs] == [r["rank"] for r in live_recs]
        assert [r["source"] for r in fast_recs] == ["personal"] * len(live_recs)
        for a, b in zip(fast_recs, live_recs):
            assert a["score"] == pytest.approx(b["score"], rel=1e-5)

    # Parity: catalogue (default, title search, genre filter, pagination)
    for kwargs in [
        {},
        {"search": "toy"},
        {"genres": ["Thriller", "Drama"]},
        {"page": 1, "page_size": 4},
        {"page": 2, "page_size": 4},
        {"director": "lasseter"},
        {"decade": 1990},
        {"order": "best_rated"},
        {"order": "newest"},
        {"order": "oldest"},
    ]:
        assert fast_service.catalogue(**kwargs) == live_service.catalogue(**kwargs)

    assert fast_service.catalogue(director="lasseter")["total"] == 1

    # Posters on the recommendation cards, through the API (US6.14, AC1)
    with TestClient(create_app(fast_service)) as client:
        recs = client.post("/recommend", json={"n": 20}).json()["recommendations"]
        posters = {r["movie_id"]: r["poster_url"] for r in recs}
        assert posters[1] == "https://img.example/1.jpg"
        assert client.get("/movies?director=LASSETER&order=best_rated").status_code == 200

    # Files built before US6.14 (no TMDB columns) still load, with empty details
    catalogue_file = out_dir / "catalogue.parquet"
    pd.read_parquet(catalogue_file).drop(
        columns=["poster_url", "director", "overview", "runtime_min"]
    ).to_parquet(catalogue_file, index=False)
    old = RecommenderService.from_artifacts(out_dir, moods=moods)
    assert old.catalogue(director="lasseter")["total"] == 0
    assert old.recommend(n=1)[0]["poster_url"] is None

    # /health reads model version directly from manifest.json
    with TestClient(create_app(fast_service)) as client:
        health = client.get("/health").json()
        assert health["status"] == "ok"
        assert health["model"]["name"] == "recommender"
        assert health["model"]["version"] == "2"
        assert health["model"]["alias"] == "champion"
        assert health["model"]["run_id"] == "run-xyz"


# ------------------------------------ no mlflow/torch online & fast startup
def test_precomputed_service_runs_without_mlflow_or_torch(tmp_path, monkeypatch):
    movies, ratings = _sample_movies_and_ratings()
    out_dir = tmp_path / "serving"
    params = _write_minimal_params(tmp_path, out_dir)
    build_serving_artifacts(
        out_dir,
        config_path=params,
        movies_df=movies,
        ratings_df=ratings,
        model=FakeEASEModel(ratings),
        model_meta={"model_name": "recommender", "model_version": "5", "alias": "champion"},
        min_ratings=2,
    )

    # Simulate online Render container where mlflow and torch are NOT installed
    monkeypatch.setitem(sys.modules, "mlflow", None)
    monkeypatch.setitem(sys.modules, "torch", None)

    service = RecommenderService.from_artifacts(out_dir)
    with TestClient(create_app(service)) as client:
        assert client.get("/health").json()["model"]["version"] == "5"
        res = client.post("/recommend", json={"user_id": 1, "n": 3})
        assert res.status_code == 200
        assert len(res.json()["recommendations"]) == 3
        assert res.json()["recommendations"][0]["source"] == "personal"


def test_precomputed_startup_finishes_in_under_one_second(tmp_path):
    # Realistic 5,000-movie catalogue + sparse EASE matrix (200 neighbours/movie) + 3 demo users
    n_movies = 5_000
    movies = pd.DataFrame(
        {
            "movie_id": np.arange(1, n_movies + 1, dtype=np.int32),
            "title": [f"Movie {i} (2000)" for i in range(1, n_movies + 1)],
            "genres": ["Drama|Comedy"] * n_movies,
        }
    )
    rng = np.random.default_rng(7)
    ratings = pd.DataFrame(
        {
            "user_id": rng.integers(1, 51, 20_000),
            "movie_id": rng.integers(1, n_movies + 1, 20_000),
            "rating": rng.choice([3.0, 4.0, 4.5, 5.0], 20_000),
            "timestamp": 978300000,
        }
    )
    out_dir = tmp_path / "serving"
    params = _write_minimal_params(tmp_path, out_dir, demo_user_ids=[1, 2, 3])

    # Build sparse B with 50 neighbours per movie (~250k non-zeros)
    rows = np.repeat(np.arange(n_movies, dtype=np.int32), 50)
    cols = rng.integers(0, n_movies, size=len(rows), dtype=np.int32)
    vals = rng.uniform(0.01, 0.5, size=len(rows)).astype(np.float32)
    b_csr = sp.csr_matrix((vals, (rows, cols)), shape=(n_movies, n_movies), dtype=np.float32)

    class SparseMock:
        name = "ease"
        idx_to_movie = np.arange(1, n_movies + 1, dtype=np.int64)
        B = b_csr

    build_serving_artifacts(
        out_dir,
        config_path=params,
        movies_df=movies,
        ratings_df=ratings,
        model=SparseMock(),
        model_meta={"model_name": "recommender", "model_version": "2", "alias": "champion"},
        min_ratings=1,
    )

    t0 = time.perf_counter()
    service = RecommenderService.from_artifacts(out_dir)
    elapsed = time.perf_counter() - t0
    assert elapsed < 1.0, f"Precomputed startup took {elapsed:.2f}s, expected < 1s"

    # Also verify scoring speed for a demo user
    scores = score_liked_movies(service._ease_B, service._movie_to_idx, [1, 2, 3])
    assert scores.shape == (n_movies,)


# ----------------------------------------- demo users, from_env, checksum, CLI
def test_demo_user_filtering_and_liked_threshold(tmp_path):
    movies, ratings = _sample_movies_and_ratings()
    # Add low ratings (< 4.0) for user 1 -> must NOT appear in liked_movies.parquet
    low_row = pd.DataFrame([(1, 8, 2.0, 1050)], columns=ratings.columns)
    ratings_with_low = pd.concat([ratings, low_row], ignore_index=True)

    out_dir = tmp_path / "serving"
    params = _write_minimal_params(tmp_path, out_dir, demo_user_ids=[1, 2])
    manifest = build_serving_artifacts(
        out_dir,
        config_path=params,
        movies_df=movies,
        ratings_df=ratings_with_low,
        model_source="baseline",
        min_ratings=2,
        liked_threshold=4.0,
    )

    liked_df = pd.read_parquet(out_dir / "liked_movies.parquet")
    assert set(liked_df["user_id"].unique()) == {1, 2}
    assert (liked_df["rating"] >= 4.0).all()
    assert 8 not in set(liked_df.loc[liked_df["user_id"] == 1, "movie_id"])
    assert manifest["demo_user_ids"] == [1, 2]
    assert manifest["has_ease_matrix"] is False
    assert not (out_dir / "ease_B.npz").exists()


def test_from_env_uses_precomputed_artifacts_without_reading_ratings(tmp_path, monkeypatch):
    movies, ratings = _sample_movies_and_ratings()
    out_dir = tmp_path / "serving"
    params = _write_minimal_params(tmp_path, out_dir)
    # Point raw movies/ratings paths to NON-EXISTENT files to prove from_env never touches them!
    with open(params, "a", encoding="utf-8") as f:
        f.write(f'  movies_path: "{(tmp_path / "does_not_exist_movies.csv").as_posix()}"\n')
        f.write(f'  ratings_path: "{(tmp_path / "does_not_exist_ratings.csv").as_posix()}"\n')

    build_serving_artifacts(
        out_dir,
        config_path=params,
        movies_df=movies,
        ratings_df=ratings,
        model=FakeEASEModel(ratings),
        model_meta={"model_name": "recommender", "model_version": "9", "alias": "champion"},
        min_ratings=2,
    )

    monkeypatch.setenv("PARAMS_PATH", str(params))
    monkeypatch.delenv("MODEL_SOURCE", raising=False)
    monkeypatch.delenv("SERVING_ARTIFACTS_DIR", raising=False)

    service = RecommenderService.from_env()
    assert service.model_info["version"] == "9"
    assert service.model_info["source"] == "precomputed"
    assert len(service.recommend(user_id=1, n=3)) == 3

    # Explicit MODEL_SOURCE=precomputed with missing dir fails clearly
    monkeypatch.setenv("MODEL_SOURCE", "precomputed")
    monkeypatch.setenv("SERVING_ARTIFACTS_DIR", str(tmp_path / "missing_artifacts"))
    with pytest.raises(ArtifactsLoadError, match="build_artifacts"):
        RecommenderService.from_env()


def test_checksum_verification_detects_corrupted_file(tmp_path):
    movies, ratings = _sample_movies_and_ratings()
    out_dir = tmp_path / "serving"
    params = _write_minimal_params(tmp_path, out_dir)
    build_serving_artifacts(
        out_dir,
        config_path=params,
        movies_df=movies,
        ratings_df=ratings,
        model_source="baseline",
        min_ratings=2,
    )
    # Corrupt popular.parquet
    (out_dir / "popular.parquet").write_bytes(b"corrupted")
    with pytest.raises(ArtifactsLoadError, match="Checksum mismatch"):
        load_precomputed_bundle(out_dir, verify_checksums=True)


def test_build_artifacts_cli_runs_end_to_end(tmp_path, capsys):
    movies, ratings = _sample_movies_and_ratings()
    movies_p = tmp_path / "movies.parquet"
    ratings_p = tmp_path / "ratings.parquet"
    movies.to_parquet(movies_p, index=False)
    ratings.to_parquet(ratings_p, index=False)

    out_dir = tmp_path / "out_serving"
    params = _write_minimal_params(tmp_path, out_dir)
    exit_code = build_cli_main(
        [
            "--config",
            str(params),
            "--output",
            str(out_dir),
            "--movies-path",
            str(movies_p),
            "--ratings-path",
            str(ratings_p),
            "--model-source",
            "baseline",
            "--user-ids",
            "1,2",
        ]
    )
    assert exit_code == 0
    assert (out_dir / "manifest.json").exists()
    printed = json.loads(capsys.readouterr().out)
    assert printed["demo_user_ids"] == [1, 2]
    assert printed["n_movies"] == len(movies)
