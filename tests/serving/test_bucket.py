"""Tests for the shared bucket of the files of the model in use (US6.7 task 2, #44).

A local folder plays the bucket (endpoint_url "file://..."), so the tests run
anywhere without network or credentials. The S3 store only wraps boto3 calls.
"""

import json

import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from src.serving import bucket
from src.serving.bucket import BucketError, BucketSettings


def make_files(folder, version="3", content=b"matrix"):
    """A tiny set of precomputed files with its manifest, as #82 will build it."""
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "ease_B.npz").write_bytes(content)
    (folder / "popular.parquet").write_bytes(b"popular-" + version.encode())
    files = {name: bucket.md5(folder / name) for name in ("ease_B.npz", "popular.parquet")}
    manifest = {
        "model_name": "recommender",
        "model_version": version,
        "alias": "champion",
        "created_at": "2026-12-11T10:00:00+00:00",
        "files": files,
    }
    (folder / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return manifest


@pytest.fixture
def settings(tmp_path):
    return BucketSettings(
        endpoint_url=f"file://{tmp_path / 'remote'}",
        name="team-bucket",
        prefix="serving",
        artifacts_dir=str(tmp_path / "local" / "serving"),
    )


@pytest.fixture
def store(settings):
    return bucket.open_store(settings)


def test_upload_copies_the_files_and_points_to_the_new_version(tmp_path, settings, store):
    make_files(tmp_path / "built", version="3")

    pointer = bucket.upload(settings, store, folder=tmp_path / "built")

    remote = tmp_path / "remote" / "team-bucket" / "serving"
    assert (remote / "3" / "ease_B.npz").read_bytes() == b"matrix"
    assert (remote / "3" / "manifest.json").exists()
    assert pointer["model_version"] == "3"
    assert bucket.status(settings, store)["prefix"] == "serving/3/"


def test_download_gets_the_version_in_use(tmp_path, settings, store):
    make_files(tmp_path / "built", version="3")
    bucket.upload(settings, store, folder=tmp_path / "built")

    manifest = bucket.download(settings, store)

    local = tmp_path / "local" / "serving"
    assert manifest["model_version"] == "3"
    assert (local / "ease_B.npz").read_bytes() == b"matrix"
    bucket.check_folder(local)  # every md5 matches


def test_a_new_promotion_replaces_the_local_files(tmp_path, settings, store):
    make_files(tmp_path / "v3", version="3", content=b"old")
    bucket.upload(settings, store, folder=tmp_path / "v3")
    bucket.download(settings, store)

    make_files(tmp_path / "v4", version="4", content=b"new")
    bucket.upload(settings, store, folder=tmp_path / "v4")
    manifest = bucket.download(settings, store)

    assert manifest["model_version"] == "4"
    assert (tmp_path / "local" / "serving" / "ease_B.npz").read_bytes() == b"new"


def test_files_rebuilt_for_the_same_version_are_downloaded_again(tmp_path, settings, store):
    make_files(tmp_path / "first", version="3", content=b"old")
    bucket.upload(settings, store, folder=tmp_path / "first")
    bucket.download(settings, store)

    make_files(tmp_path / "rebuilt", version="3", content=b"new columns")
    bucket.upload(settings, store, folder=tmp_path / "rebuilt")
    bucket.download(settings, store)

    assert (tmp_path / "local" / "serving" / "ease_B.npz").read_bytes() == b"new columns"


def test_old_versions_stay_in_the_bucket_for_a_rollback(tmp_path, settings, store):
    make_files(tmp_path / "v3", version="3")
    bucket.upload(settings, store, folder=tmp_path / "v3")
    make_files(tmp_path / "v4", version="4")
    bucket.upload(settings, store, folder=tmp_path / "v4")

    assert (tmp_path / "remote" / "team-bucket" / "serving" / "3" / "manifest.json").exists()


def test_damaged_local_files_are_not_uploaded(tmp_path, settings, store):
    make_files(tmp_path / "built")
    (tmp_path / "built" / "ease_B.npz").write_bytes(b"changed after the manifest")

    with pytest.raises(BucketError, match="md5"):
        bucket.upload(settings, store, folder=tmp_path / "built")
    assert bucket.status(settings, store) is None  # the pointer did not move


def test_upload_without_manifest_explains_what_to_do(tmp_path, settings, store):
    (tmp_path / "empty").mkdir()
    with pytest.raises(BucketError, match="#82"):
        bucket.upload(settings, store, folder=tmp_path / "empty")


def test_download_from_an_empty_bucket_explains_what_to_do(settings, store):
    with pytest.raises(BucketError, match="upload"):
        bucket.download(settings, store)


def test_damaged_download_keeps_the_previous_files(tmp_path, settings, store):
    make_files(tmp_path / "v3", version="3", content=b"good")
    bucket.upload(settings, store, folder=tmp_path / "v3")
    bucket.download(settings, store)

    make_files(tmp_path / "v4", version="4")
    bucket.upload(settings, store, folder=tmp_path / "v4")
    (tmp_path / "remote" / "team-bucket" / "serving" / "4" / "ease_B.npz").write_bytes(b"broken")

    with pytest.raises(BucketError, match="md5"):
        bucket.download(settings, store)
    assert (tmp_path / "local" / "serving" / "ease_B.npz").read_bytes() == b"good"


def test_settings_come_from_params_yaml(tmp_path, monkeypatch):
    for var in ("BUCKET_ENDPOINT_URL", "BUCKET_NAME", "BUCKET_PREFIX", "SERVING_ARTIFACTS_DIR"):
        monkeypatch.delenv(var, raising=False)
    params = tmp_path / "params.yaml"
    params.write_text(
        "serving:\n  artifacts_dir: out/files\n"
        "bucket:\n  endpoint_url: https://s3.example.org\n  name: b\n  prefix: /srv/\n",
        encoding="utf-8",
    )
    s = bucket.load_settings(params)
    assert (s.endpoint_url, s.name, s.prefix, s.artifacts_dir) == (
        "https://s3.example.org", "b", "srv", "out/files")


def test_team_params_yaml_points_to_the_dagshub_bucket(monkeypatch):
    for var in ("BUCKET_ENDPOINT_URL", "BUCKET_NAME", "PARAMS_PATH"):
        monkeypatch.delenv(var, raising=False)
    s = bucket.load_settings()
    assert s.endpoint_url.startswith("https://dagshub.com/")
    assert s.name == "team-B1-recsys"


def test_unknown_files_source_is_an_error(monkeypatch):
    monkeypatch.setenv("SERVING_FILES_SOURCE", "ftp")
    with pytest.raises(BucketError, match="SERVING_FILES_SOURCE"):
        bucket.files_source()


def test_bucket_credentials_never_come_from_the_repository(monkeypatch, tmp_path):
    monkeypatch.setenv("BUCKET_ACCESS_KEY_ID", "key")
    monkeypatch.setenv("BUCKET_SECRET_ACCESS_KEY", "secret")
    assert bucket._credentials() == ("key", "secret")

    for var in ("BUCKET_ACCESS_KEY_ID", "BUCKET_SECRET_ACCESS_KEY"):
        monkeypatch.delenv(var)
    monkeypatch.setenv("MLFLOW_TRACKING_USERNAME", "someone")
    monkeypatch.setenv("MLFLOW_TRACKING_PASSWORD", "dagshub-token")
    assert bucket._credentials() == ("dagshub-token", "dagshub-token")


def test_service_downloads_from_the_bucket_and_health_shows_the_version(
    tmp_path, settings, store, monkeypatch, service
):
    make_files(tmp_path / "built", version="7")
    bucket.upload(settings, store, folder=tmp_path / "built")
    monkeypatch.setenv("SERVING_FILES_SOURCE", "bucket")
    monkeypatch.setattr(bucket, "load_settings", lambda *a, **k: settings)

    # The real start-up path, with the small test service instead of the 32M data.
    monkeypatch.setattr("api.main.RecommenderService.from_env", classmethod(lambda cls: service))
    with TestClient(create_app()) as client:
        body = client.get("/health").json()

    assert body["serving_files"]["model_version"] == "7"
    assert body["serving_files"]["source"] == "bucket"
    assert (tmp_path / "local" / "serving" / "manifest.json").exists()


def test_service_starts_without_precomputed_files_on_local(monkeypatch, tmp_path, service):
    monkeypatch.delenv("SERVING_FILES_SOURCE", raising=False)
    monkeypatch.setenv("SERVING_ARTIFACTS_DIR", str(tmp_path / "nothing"))
    monkeypatch.setattr("api.main.RecommenderService.from_env", classmethod(lambda cls: service))
    with TestClient(create_app()) as client:
        body = client.get("/health").json()
    assert body["status"] == "ok"
    assert "serving_files" not in body
