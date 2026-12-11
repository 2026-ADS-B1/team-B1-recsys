"""Unit tests for the TMDB movie details script.

No internet: `ask_tmdb` is replaced by a fake TMDB, so the tests also run in CI.
"""

from pathlib import Path

import pandas as pd
import pytest

from src.data import tmdb

KEY = "0123456789abcdef0123456789abcdef"

TOY_STORY = {
    "poster_path": "/toy.jpg",
    "overview": "Led by Woody, Andy's toys live happily in his room...",
    "runtime": 81,
    "credits": {"crew": [
        {"job": "Director", "name": "John Lasseter"},
        {"job": "Producer", "name": "Ralph Guggenheim"},
    ]},
}


@pytest.fixture
def fake_tmdb(monkeypatch):
    """TMDB knows only Toy Story (862) and a movie without any details (5)."""
    answers = {862: TOY_STORY, 5: {"poster_path": None, "overview": "", "runtime": 0}}
    monkeypatch.setattr(tmdb, "ask_tmdb", lambda tmdb_id, key: answers.get(tmdb_id))


def test_key_from_environment(monkeypatch, tmp_path):
    monkeypatch.setenv("TMDB_API_KEY", KEY)
    assert tmdb.read_api_key(tmp_path / ".env") == KEY


def test_key_from_env_file(monkeypatch, tmp_path):
    monkeypatch.delenv("TMDB_API_KEY", raising=False)
    (tmp_path / ".env").write_text(f"OTHER=1\nTMDB_API_KEY={KEY}\n")
    assert tmdb.read_api_key(tmp_path / ".env") == KEY


def test_missing_key_stops_with_a_clear_message(monkeypatch, tmp_path):
    monkeypatch.delenv("TMDB_API_KEY", raising=False)
    with pytest.raises(SystemExit, match="TMDB_API_KEY"):
        tmdb.read_api_key(tmp_path / ".env")


def test_load_links(tmp_path: Path):
    path = tmp_path / "links.csv"
    path.write_text("movieId,imdbId,tmdbId\n1,0114709,862\n2,0113497,\n")
    links = tmdb.load_links(path)
    assert links["movie_id"].tolist() == [1, 2]
    assert links["tmdb_id"][0] == 862 and pd.isna(links["tmdb_id"][1])


def test_details_of_a_found_movie(fake_tmdb):
    assert tmdb.movie_details(1, 862, KEY) == {
        "movie_id": 1,
        "poster_url": "https://image.tmdb.org/t/p/w342/toy.jpg",
        "director": "John Lasseter",
        "overview": TOY_STORY["overview"],
        "runtime_min": 81,
        "found": True,
    }


def test_found_movie_without_poster_or_details(fake_tmdb):
    row = tmdb.movie_details(7, 5, KEY)
    assert row["found"] and row["poster_url"] is None and row["director"] is None
    assert row["overview"] is None and row["runtime_min"] is None


def test_movie_unknown_to_tmdb_or_without_tmdb_id(fake_tmdb):
    assert not tmdb.movie_details(2, 999, KEY)["found"]
    assert not tmdb.movie_details(3, pd.NA, KEY)["found"]


def test_all_details_one_row_per_movie_and_the_key_is_not_saved(fake_tmdb):
    links = pd.DataFrame({"movie_id": [1, 2, 3], "tmdb_id": pd.array([862, 999, None], dtype="Int64")})
    details = tmdb.get_all_details(links, KEY, workers=2)
    assert details["movie_id"].tolist() == [1, 2, 3]
    assert details["found"].tolist() == [True, False, False]
    assert KEY not in details.to_csv()
