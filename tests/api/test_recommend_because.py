"""US2.3 Task3 (#184): every personal recommendation says "Because you liked X"."""
import pytest
from fastapi.testclient import TestClient

from api.main import create_app


@pytest.fixture
def client(ease_service):
    with TestClient(create_app(ease_service, web_dir=None)) as test_client:
        yield test_client


RATED = [{"movie_id": 1, "rating": 5}, {"movie_id": 2, "rating": 4.5}, {"movie_id": 20, "rating": 1}]


def test_personal_recommendations_say_why(client, matrix):
    answer = client.post("/recommend", json={"ratings": RATED, "n": 5}).json()
    recs = answer["recommendations"]
    expected = matrix.explain([(1, 5), (2, 4.5), (20, 1)], [m["movie_id"] for m in recs])
    for movie in recs:
        assert movie["source"] == "personal"
        reason = expected[movie["movie_id"]]
        if reason is None:
            assert movie["because"] is None
        else:
            assert movie["because"] == {"movie_id": reason[0], "title": f"Movie {reason[0]}"}
            assert movie["because"]["movie_id"] in (1, 2)   # a movie the person liked, never the 1-star one
    assert any(m["because"] for m in recs)


def test_reason_is_the_same_every_time(client):
    first = client.post("/recommend", json={"ratings": RATED, "n": 5}).json()
    again = client.post("/recommend", json={"ratings": list(reversed(RATED)), "n": 5}).json()
    assert [m["because"] for m in first["recommendations"]] == [m["because"] for m in again["recommendations"]]


def test_demo_user_reason_can_be_a_saved_rating(ease_service, ratings):
    own = set(ratings[ratings.user_id == 1].movie_id)
    liked_history = {m for m, r in zip(ratings[ratings.user_id == 1].movie_id,
                                       ratings[ratings.user_id == 1].rating) if r >= 4}
    new = next(m for m in range(1, 11) if m not in own)
    recs = ease_service.recommend(user_id=1, n=10, ratings=[(new, 5.0)])
    reasons = {m["because"]["movie_id"] for m in recs if m["because"]}
    assert reasons and reasons <= liked_history | {new}


def test_popular_recommendations_have_no_reason(client):
    guest = client.post("/recommend", json={"n": 5}).json()
    low = client.post("/recommend", json={"ratings": [{"movie_id": 1, "rating": 2}], "n": 5}).json()
    for answer in (guest, low):
        assert all(m["source"] == "popular" and m["because"] is None for m in answer["recommendations"])
