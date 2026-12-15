"""US4.3 Task2 (#204): after moving the champion alias and restarting the service with
MODEL_SOURCE=mlflow, GET /health shows the new version, with no code change (AC4).

End to end, with nothing faked: a real local MLflow registry (tests/registry/conftest.py),
the promotion command of US4.3 and the real API. "Restart" = build the service again,
which is what `uvicorn api.main:app` does at start-up.
"""
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from api.service import RecommenderService
from src.registry.promote import main as promote_command
from src.registry.promote import move_champion, set_challenger
from tests.registry.test_champion import register


@pytest.fixture
def data():
    movies = pd.DataFrame({
        "movie_id": [1, 2, 3, 4],
        "title": ["Toy Story (1995)", "Heat (1995)", "Casino (1995)", "Seven (1995)"],
        "genres": ["Animation|Comedy", "Action|Crime", "Crime|Drama", "Mystery|Thriller"],
    })
    ratings = pd.DataFrame(
        [(u, m, 4.0 + (u + m) % 2, 1000 + u + m) for u in range(1, 6) for m in range(1, 5) if (u + m) % 4],
        columns=["user_id", "movie_id", "rating", "timestamp"],
    )
    return ratings, movies


@pytest.fixture
def start_service(registry, data, monkeypatch):
    """Start the API as in production: the model comes from the registry, chosen by env vars."""
    monkeypatch.setenv("MODEL_SOURCE", "mlflow")
    monkeypatch.setenv("MLFLOW_TRACKING_URI", registry.uri)   # the team server, here a local one
    monkeypatch.delenv("MODEL_NAME", raising=False)
    monkeypatch.delenv("MODEL_ALIAS", raising=False)
    ratings, movies = data
    opened = []

    def _start():
        client = TestClient(create_app(RecommenderService(ratings, movies, min_ratings=1), web_dir=None))
        client.__enter__()
        opened.append(client)
        return client

    yield _start
    for client in opened:
        client.__exit__(None, None, None)


def health_model(client):
    body = client.get("/health").json()
    assert body["status"] == "ok"
    return body["model"]


def test_health_shows_the_new_version_after_promotion_and_restart(registry, start_service):
    v1 = register(registry, 0.0121, name="ranking-popularity")
    v2 = register(registry, 0.1055, name="ranking-ease")
    move_champion(v1, client=registry.client)

    before = start_service()
    assert health_model(before) == {"source": "mlflow", "name": "recommender", "alias": "champion", "version": v1}

    # move the label: mark v2 as challenger and promote it (no code change)
    set_challenger(v2, client=registry.client)
    move_champion(client=registry.client)

    # the running service keeps the model it loaded at start-up...
    assert health_model(before)["version"] == v1
    # ...and a restart picks up the new champion
    after = start_service()
    assert health_model(after) == {"source": "mlflow", "name": "recommender", "alias": "champion", "version": v2}


def test_health_shows_the_previous_version_after_going_back(registry, start_service, monkeypatch, capsys):
    import src.registry.promote as promote

    v1 = register(registry, 0.0121)
    v2 = register(registry, 0.1055)
    move_champion(v1, client=registry.client)
    move_champion(v2, client=registry.client)
    assert health_model(start_service())["version"] == v2

    # go back with the command, exactly as written in the README
    monkeypatch.setattr(promote, "connect", lambda *a, **k: registry.client)
    assert promote_command(["--version", v1]) == 0
    assert f"Champion now:    version {v1}" in capsys.readouterr().out
    assert health_model(start_service())["version"] == v1


def test_recommend_answers_with_the_version_shown_in_health(registry, start_service):
    v1 = register(registry, 0.05)
    v2 = register(registry, 0.10)
    move_champion(v1, client=registry.client)
    first = start_service().post("/recommend", json={"user_id": 1, "n": 2}).json()
    move_champion(v2, client=registry.client)
    second = start_service().post("/recommend", json={"user_id": 1, "n": 2}).json()
    assert (first["model_name"], first["model_version"]) == ("recommender", v1)
    assert (second["model_name"], second["model_version"]) == ("recommender", v2)
    assert second["source"] == f"recommender@champion v{v2}"


def test_unknown_version_leaves_the_service_on_the_same_model(registry, start_service, monkeypatch, capsys):
    import src.registry.promote as promote

    v1 = register(registry, 0.05)
    move_champion(v1, client=registry.client)
    monkeypatch.setattr(promote, "connect", lambda *a, **k: registry.client)
    assert promote_command(["--version", "9"]) == 2
    assert "Version 9 of 'recommender' does not exist" in capsys.readouterr().err
    assert health_model(start_service())["version"] == v1
