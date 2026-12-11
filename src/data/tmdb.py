"""Get the poster, director, overview and runtime of each movie from TMDB.

    python -m src.data.tmdb               # every movie in links.csv
    python -m src.data.tmdb --limit 100   # only the first 100 (quick test)
    python -m src.data.tmdb --dvc         # and version the result with DVC

Steps:
1. Read the TMDB API key (TMDB_API_KEY environment variable or .env file).
2. Open links.csv (MovieLens movieId -> TMDB id).
3. Ask TMDB for the details of each movie.
4. Save them in data/movie_details/movie_details.parquet (and `dvc add` it).
5. Print a summary.

The key is never saved in any file and never printed.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import time
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

import pandas as pd

from src.data.cleaning import track_clean_data_with_dvc

LINKS_PATH = Path("data/raw/links.csv")
OUTPUT_DIR = Path("data/movie_details")
OUTPUT_FILE = OUTPUT_DIR / "movie_details.parquet"

API_URL = "https://api.themoviedb.org/3/movie/{tmdb_id}?api_key={key}&append_to_response=credits"
CHECK_URL = "https://api.themoviedb.org/3/configuration?api_key={key}"
POSTER_URL = "https://image.tmdb.org/t/p/w342{path}"


# 1. The key ------------------------------------------------------------------
def read_api_key(env_file: Path = Path(".env")) -> str:
    """The key from the TMDB_API_KEY environment variable or, if not set, from the .env file."""
    key = os.environ.get("TMDB_API_KEY", "").strip()
    if not key and env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if line.startswith("TMDB_API_KEY="):
                key = line.split("=", 1)[1].strip()
    if not key:
        raise SystemExit("No TMDB key: add TMDB_API_KEY=... to the .env file (it is ignored by Git).")
    return key


def check_api_key(key: str) -> None:
    """Stop before asking for thousands of movies if TMDB rejects the key."""
    try:
        urlopen(CHECK_URL.format(key=key), timeout=20).close()
    except HTTPError as e:
        if e.code == 401:
            raise SystemExit("TMDB rejected the key (401). Check TMDB_API_KEY.") from None
        raise


# 2. The movies ---------------------------------------------------------------
def load_links(path: Path = LINKS_PATH) -> pd.DataFrame:
    """links.csv as two columns: movie_id and tmdb_id (empty if MovieLens has none)."""
    links = pd.read_csv(path, usecols=["movieId", "tmdbId"], dtype={"tmdbId": "Int64"})
    return links.rename(columns={"movieId": "movie_id", "tmdbId": "tmdb_id"})


# 3. Asking TMDB --------------------------------------------------------------
def ask_tmdb(tmdb_id: int, key: str, retries: int = 5) -> dict | None:
    """TMDB's answer for one movie, or None if TMDB does not know it or keeps failing."""
    for _ in range(retries):
        try:
            with urlopen(API_URL.format(tmdb_id=tmdb_id, key=key), timeout=20) as response:
                return json.load(response)
        except HTTPError as e:
            if e.code == 404:  # TMDB does not know this id
                return None
            time.sleep(2)  # 429 "too many requests" or a server error: wait and try again
        except URLError:
            time.sleep(2)  # no connection for a moment: wait and try again
    return None


def movie_details(movie_id: int, tmdb_id, key: str) -> dict:
    """One row of the output: poster URL, director, overview and runtime of one movie."""
    data = ask_tmdb(int(tmdb_id), key) if pd.notna(tmdb_id) else None
    if data is None:
        return {"movie_id": movie_id, "poster_url": None, "director": None,
                "overview": None, "runtime_min": None, "found": False}

    directors = [p["name"] for p in data.get("credits", {}).get("crew", []) if p.get("job") == "Director"]
    return {
        "movie_id": movie_id,
        "poster_url": POSTER_URL.format(path=data["poster_path"]) if data.get("poster_path") else None,
        "director": ", ".join(directors) or None,
        "overview": data.get("overview") or None,
        "runtime_min": data.get("runtime") or None,
        "found": True,
    }


def get_all_details(links: pd.DataFrame, key: str, workers: int = 8) -> pd.DataFrame:
    """Ask TMDB for every movie, `workers` at a time (one by one would take hours)."""
    with ThreadPoolExecutor(max_workers=workers) as pool:
        rows = pool.map(lambda m: movie_details(m.movie_id, m.tmdb_id, key), links.itertuples(index=False))
        return pd.DataFrame(list(rows)).astype({"runtime_min": "Int64"})


# 5. Summary ------------------------------------------------------------------
def print_summary(details: pd.DataFrame, seconds: float) -> None:
    print("\n=========== MOVIE DETAILS (TMDB) ===========")
    print(f"Movies          : {len(details):,}")
    print(f"Found in TMDB   : {details['found'].sum():,}")
    print(f"With a poster   : {details['poster_url'].notna().sum():,}")
    print(f"With a director : {details['director'].notna().sum():,}")
    print(f"Saved to        : {OUTPUT_FILE}")
    print(f"Time            : {seconds:.0f} s")
    print("============================================")


def main() -> None:
    parser = argparse.ArgumentParser(description="Get posters, directors, overviews and runtimes from TMDB.")
    parser.add_argument("--limit", type=int, help="Only the first N movies of links.csv (quick test)")
    parser.add_argument("--dvc", action="store_true", help="Version the result with DVC (dvc add)")
    args = parser.parse_args()

    start = time.perf_counter()
    key = read_api_key()                                       # 1
    check_api_key(key)
    links = load_links()                                       # 2
    if args.limit:
        links = links.head(args.limit)
    print(f"Asking TMDB for {len(links):,} movies...")
    details = get_all_details(links, key)                      # 3
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)              # 4
    details.to_parquet(OUTPUT_FILE, index=False)
    print_summary(details, time.perf_counter() - start)        # 5

    if args.dvc and track_clean_data_with_dvc(OUTPUT_DIR):
        print("Next: git add data/movie_details.dvc data/.gitignore && git commit, then dvc push")


if __name__ == "__main__":
    main()
