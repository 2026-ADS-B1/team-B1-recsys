"""Copy the files of the model in use to the shared bucket and get them back (US6.7 task 2, #44).

The precomputed files of the model in use (task #82) live in one folder,
`serving.artifacts_dir` of params.yaml (default artifacts/serving/):

    manifest.json         model_name, model_version, alias, run_id, created_at,
                          data_version, liked_threshold, n_movies and
                          files: {file name: md5}
    catalogue.parquet     popular.parquet     ease_B.npz
    item_index.parquet    liked_movies.parquet

In the bucket (DagsHub Storage of the team repo, S3 compatible, no credit card)
every promoted version gets its own folder and one small pointer says which one is
in use, so going back to a previous version is only changing the pointer:

    serving/<model_version>/manifest.json, catalogue.parquet, ...
    serving/champion.json   {"model_version": "...", "prefix": "serving/<version>/", ...}

Commands (from the repository root):

    python -m src.serving.bucket upload     # after a promotion: copy the files and move the pointer
    python -m src.serving.bucket download   # get the files of the model in use
    python -m src.serving.bucket status     # which version the bucket points to

The service calls `ensure_local_files()` at start-up: with SERVING_FILES_SOURCE=bucket
(online) it downloads the version in use; otherwise (local) it uses the folder as it is.

Credentials are never in the repository: BUCKET_ACCESS_KEY_ID / BUCKET_SECRET_ACCESS_KEY,
or else the DagsHub token already used for MLflow and DVC (MLFLOW_TRACKING_PASSWORD or
.dvc/config.local). A DagsHub token is both the key and the secret.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Protocol

import yaml

DEFAULT_PARAMS_PATH = "params.yaml"
DEFAULT_ARTIFACTS_DIR = "artifacts/serving"
DEFAULT_PREFIX = "serving"
MANIFEST = "manifest.json"
POINTER = "champion.json"
SOURCES = ("local", "bucket")


class BucketError(Exception):
    """The bucket is not configured, not reachable, or its files are wrong."""


# --------------------------------------------------------------------- settings
@dataclass(frozen=True)
class BucketSettings:
    endpoint_url: str | None  # None: the bucket is a local folder (tests, offline work)
    name: str
    prefix: str = DEFAULT_PREFIX
    artifacts_dir: str = DEFAULT_ARTIFACTS_DIR


def _read_params(path: str | Path | None) -> dict:
    path = Path(path or os.getenv("PARAMS_PATH", DEFAULT_PARAMS_PATH))
    if not path.exists():
        return {}
    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def load_settings(params_path: str | Path | None = None) -> BucketSettings:
    """`bucket` and `serving.artifacts_dir` of params.yaml; environment variables win."""
    params = _read_params(params_path)
    bucket = params.get("bucket") or {}
    serving = params.get("serving") or {}
    endpoint = os.getenv("BUCKET_ENDPOINT_URL", bucket.get("endpoint_url"))
    name = os.getenv("BUCKET_NAME", bucket.get("name"))
    if not name:
        raise BucketError(
            "No bucket configured. Add 'bucket.name' (and 'bucket.endpoint_url') to "
            "params.yaml or set BUCKET_NAME."
        )
    return BucketSettings(
        endpoint_url=endpoint or None,
        name=str(name),
        prefix=str(os.getenv("BUCKET_PREFIX", bucket.get("prefix", DEFAULT_PREFIX))).strip("/"),
        artifacts_dir=str(
            os.getenv("SERVING_ARTIFACTS_DIR", serving.get("artifacts_dir", DEFAULT_ARTIFACTS_DIR))
        ),
    )


def files_source() -> str:
    """Where the service takes the files from: 'local' (default) or 'bucket' (online)."""
    source = os.getenv("SERVING_FILES_SOURCE", "local").strip().lower()
    if source not in SOURCES:
        raise BucketError(f"Unknown SERVING_FILES_SOURCE '{source}'. Use 'local' or 'bucket'.")
    return source


def _credentials() -> tuple[str, str]:
    key = os.getenv("BUCKET_ACCESS_KEY_ID")
    secret = os.getenv("BUCKET_SECRET_ACCESS_KEY")
    if key and secret:
        return key, secret
    from src.tracking.config import resolve_credentials

    creds = resolve_credentials()
    if creds is None:
        raise BucketError(
            "No bucket credentials. Set BUCKET_ACCESS_KEY_ID and BUCKET_SECRET_ACCESS_KEY "
            "(online: in Render), or log in to DagsHub for DVC as explained in the README."
        )
    token = creds[1]
    return token, token  # DagsHub: the token is both the access key and the secret


# ----------------------------------------------------------------------- stores
class Store(Protocol):
    def put(self, local: Path, key: str) -> None: ...
    def get(self, key: str, local: Path) -> None: ...
    def read_text(self, key: str) -> str | None: ...
    def write_text(self, key: str, text: str) -> None: ...


class FolderStore:
    """A folder used as bucket: for the tests and to try the commands offline."""

    def __init__(self, root: str | Path):
        self.root = Path(root)

    def put(self, local: Path, key: str) -> None:
        target = self.root / key
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(local, target)

    def get(self, key: str, local: Path) -> None:
        source = self.root / key
        if not source.exists():
            raise BucketError(f"'{key}' is not in the bucket.")
        local.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, local)

    def read_text(self, key: str) -> str | None:
        path = self.root / key
        return path.read_text(encoding="utf-8") if path.exists() else None

    def write_text(self, key: str, text: str) -> None:
        path = self.root / key
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


class S3Store:
    """An S3 compatible bucket (DagsHub Storage)."""

    def __init__(self, settings: BucketSettings):
        try:
            import boto3
        except ImportError as exc:
            raise BucketError("The bucket needs boto3: pip install -r api/requirements.txt") from exc
        key, secret = _credentials()
        self.bucket = settings.name
        self.client = boto3.client(
            "s3",
            endpoint_url=settings.endpoint_url,
            aws_access_key_id=key,
            aws_secret_access_key=secret,
        )

    def _call(self, what: str, fn, *args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except Exception as exc:  # network, credentials, missing key...
            raise BucketError(f"Bucket error while {what}: {exc}") from exc

    def put(self, local: Path, key: str) -> None:
        self._call(f"uploading {key}", self.client.upload_file, str(local), self.bucket, key)

    def get(self, key: str, local: Path) -> None:
        local.parent.mkdir(parents=True, exist_ok=True)
        self._call(f"downloading {key}", self.client.download_file, self.bucket, key, str(local))

    def read_text(self, key: str) -> str | None:
        from botocore.exceptions import ClientError

        try:
            body = self.client.get_object(Bucket=self.bucket, Key=key)["Body"].read()
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
                return None
            raise BucketError(f"Bucket error while reading {key}: {exc}") from exc
        except Exception as exc:
            raise BucketError(f"Bucket error while reading {key}: {exc}") from exc
        return body.decode("utf-8")

    def write_text(self, key: str, text: str) -> None:
        self._call(
            f"writing {key}",
            self.client.put_object,
            Bucket=self.bucket,
            Key=key,
            Body=text.encode("utf-8"),
            ContentType="application/json",
        )


def open_store(settings: BucketSettings) -> Store:
    if settings.endpoint_url and settings.endpoint_url.startswith("file://"):
        return FolderStore(Path(settings.endpoint_url[len("file://"):]) / settings.name)
    return S3Store(settings)


# ---------------------------------------------------------------------- helpers
def md5(path: Path) -> str:
    digest = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_manifest(folder: str | Path) -> dict:
    path = Path(folder) / MANIFEST
    if not path.exists():
        raise BucketError(
            f"No {MANIFEST} in {folder}. Build the precomputed files first (task #82)."
        )
    manifest = json.loads(path.read_text(encoding="utf-8"))
    if not manifest.get("model_version"):
        raise BucketError(f"{path} has no 'model_version'.")
    if not isinstance(manifest.get("files"), dict) or not manifest["files"]:
        raise BucketError(f"{path} has no 'files' list ({{file name: md5}}).")
    return manifest


def check_folder(folder: str | Path, manifest: dict | None = None) -> dict:
    """Every file of the manifest is there with the right md5; returns the manifest."""
    folder = Path(folder)
    manifest = manifest or read_manifest(folder)
    for name, expected in manifest["files"].items():
        path = folder / name
        if not path.exists():
            raise BucketError(f"{path} is missing.")
        if expected and md5(path) != expected:
            raise BucketError(f"{path} is damaged or from another version (md5 does not match).")
    return manifest


def _version_prefix(settings: BucketSettings, version: str) -> str:
    return f"{settings.prefix}/{version}/"


def _pointer_key(settings: BucketSettings) -> str:
    return f"{settings.prefix}/{POINTER}"


# --------------------------------------------------------------------- commands
def upload(settings: BucketSettings | None = None, store: Store | None = None,
           folder: str | Path | None = None) -> dict:
    """Copy the local files to serving/<version>/ and then point champion.json at them.

    The pointer is written last, so the service never sees a half-copied version.
    """
    settings = settings or load_settings()
    store = store or open_store(settings)
    folder = Path(folder or settings.artifacts_dir)
    manifest = check_folder(folder)
    version = str(manifest["model_version"])
    prefix = _version_prefix(settings, version)

    for name in manifest["files"]:
        store.put(folder / name, prefix + name)
    store.put(folder / MANIFEST, prefix + MANIFEST)

    pointer = {
        "model_name": manifest.get("model_name"),
        "model_version": version,
        "alias": manifest.get("alias"),
        "prefix": prefix,
        "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    store.write_text(_pointer_key(settings), json.dumps(pointer, indent=2))
    return pointer


def status(settings: BucketSettings | None = None, store: Store | None = None) -> dict | None:
    """The pointer of the bucket (which version is in use), or None if nothing was uploaded."""
    settings = settings or load_settings()
    store = store or open_store(settings)
    text = store.read_text(_pointer_key(settings))
    return json.loads(text) if text else None


def download(settings: BucketSettings | None = None, store: Store | None = None,
             folder: str | Path | None = None) -> dict:
    """Get the files of the version in use. Skips the download if they are already there."""
    settings = settings or load_settings()
    store = store or open_store(settings)
    folder = Path(folder or settings.artifacts_dir)
    pointer = status(settings, store)
    if pointer is None:
        raise BucketError(
            f"Nothing in the bucket yet ({_pointer_key(settings)} not found). "
            "Run `python -m src.serving.bucket upload` after promoting a model."
        )
    prefix = pointer["prefix"]

    # Same files, not only the same version: they can be rebuilt for one model version.
    remote = store.read_text(prefix + MANIFEST)
    try:
        local = check_folder(folder)
        if remote and local["files"] == json.loads(remote).get("files"):
            return local  # already up to date
    except BucketError:
        pass

    # Download into a temporary folder and swap it in only when everything is right.
    tmp = folder.with_name(folder.name + ".download")
    shutil.rmtree(tmp, ignore_errors=True)
    store.get(prefix + MANIFEST, tmp / MANIFEST)
    manifest = read_manifest(tmp)
    for name in manifest["files"]:
        store.get(prefix + name, tmp / name)
    check_folder(tmp, manifest)
    shutil.rmtree(folder, ignore_errors=True)
    folder.parent.mkdir(parents=True, exist_ok=True)
    tmp.rename(folder)
    return manifest


def ensure_local_files() -> dict | None:
    """Called by the service at start-up.

    SERVING_FILES_SOURCE=bucket: download the version in use and return its manifest
    (an error stops the start-up, so a broken deploy is seen at once).
    local (default): return the local manifest if there is one, else None.
    """
    if files_source() == "bucket":
        manifest = download()
        return {**manifest, "files_source": "bucket"}
    settings_dir = _read_params(None).get("serving", {}).get("artifacts_dir", DEFAULT_ARTIFACTS_DIR)
    folder = Path(os.getenv("SERVING_ARTIFACTS_DIR", settings_dir))
    if (folder / MANIFEST).exists():
        return {**read_manifest(folder), "files_source": "local"}
    return None


# -------------------------------------------------------------------------- CLI
def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m src.serving.bucket",
        description="Copy the files of the model in use to the shared bucket, or get them back.",
    )
    parser.add_argument("command", choices=["upload", "download", "status"])
    parser.add_argument("--folder", help="Local folder (default: serving.artifacts_dir of params.yaml)")
    args = parser.parse_args(argv)
    try:
        if args.command == "upload":
            pointer = upload(folder=args.folder)
            print(f"Uploaded version {pointer['model_version']} to {pointer['prefix']} "
                  f"and set it as the one in use.")
        elif args.command == "download":
            manifest = download(folder=args.folder)
            print(f"Files of version {manifest['model_version']} ready in "
                  f"{args.folder or load_settings().artifacts_dir}.")
        else:
            pointer = status()
            if pointer is None:
                print("The bucket has no model in use yet.")
            else:
                print(json.dumps(pointer, indent=2))
    except BucketError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
