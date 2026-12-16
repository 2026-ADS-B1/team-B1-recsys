"""GET /movies (catalogue of the web app) and serving the web app from the API (task #142)."""

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from api.service import RecommenderService


def get_movies(service, **params):
    with TestClient(create_app(service, web_dir=None)) as client:
        return client.get("/movies", params=params)


def test_catalogue_has_every_movie_most_rated_first(service, ratings):
    answer = get_movies(service).json()
    assert answer["total"] == 20
    assert answer["page"] == 1 and answer["page_size"] == 20
    counts = [m["n_ratings"] for m in answer["movies"]]
    assert counts == sorted(counts, reverse=True)
    first = answer["movies"][0]
    assert set(first) == {
        "movie_id",
        "title",
        "year",
        "genres",
        "n_ratings",
        "mean_rating",
        "poster_url",
        "director",
        "overview",
        "runtime_min",
    }
    expected = ratings[ratings.movie_id == first["movie_id"]]
    assert first["n_ratings"] == len(expected)
    assert first["mean_rating"] == round(expected.rating.mean(), 2)


def test_pages_split_the_catalogue(service):
    page1 = get_movies(service, page=1, page_size=8).json()
    page3 = get_movies(service, page=3, page_size=8).json()
    page9 = get_movies(service, page=9, page_size=8).json()
    assert len(page1["movies"]) == 8 and len(page3["movies"]) == 4
    assert page9["movies"] == [] and page9["total"] == 20
    ids = {m["movie_id"] for m in page1["movies"]} & {
        m["movie_id"] for m in page3["movies"]
    }
    assert ids == set()


def test_search_is_partial_and_ignores_case(service):
    answer = get_movies(service, search="MOVIE 1").json()
    titles = [m["title"] for m in answer["movies"]]
    assert "Movie 1" in titles and "Movie 12" in titles
    assert all("movie 1" in t.lower() for t in titles)
    assert get_movies(service, search="nothing like this").json()["total"] == 0


def test_genre_can_be_repeated_and_combined_with_search(service):
    drama = get_movies(service, genre="drama").json()
    assert drama["total"] > 0
    assert all("Drama" in m["genres"] for m in drama["movies"])
    either = get_movies(service, genre=["Drama", "Action"]).json()
    assert either["total"] > drama["total"]
    both = get_movies(service, genre="Drama", search="movie 1").json()
    assert all(
        "Drama" in m["genres"] and "movie 1" in m["title"].lower()
        for m in both["movies"]
    )


def test_wrong_parameters_answer_422(service):
    assert get_movies(service, genre="Western").status_code == 422
    assert get_movies(service, page=0).status_code == 422
    assert get_movies(service, page_size=101).status_code == 422


def test_year_comes_from_the_title_and_no_ratings_means_null(ratings, movies):
    from api.service import RecommenderService

    movies = movies.copy()
    movies.loc[0, "title"] = "Toy Story (1995)"
    movies.loc[len(movies)] = [99, "Unseen movie", "(no genres listed)"]
    svc = RecommenderService(ratings, movies, min_ratings=3)
    by_id = {m["movie_id"]: m for m in get_movies(svc, page_size=100).json()["movies"]}
    assert by_id[1]["year"] == 1995
    assert by_id[99] == {
        "movie_id": 99,
        "title": "Unseen movie",
        "year": None,
        "genres": [],
        "n_ratings": 0,
        "mean_rating": None,
        "poster_url": None,
        "director": None,
        "overview": None,
        "runtime_min": None,
    }


def test_the_api_serves_the_web_app(service, tmp_path):
    (tmp_path / "index.html").write_text("<h1>Movie Night</h1>")
    (tmp_path / "catalogue.html").write_text("<h1>Movie catalogue</h1>")
    with TestClient(create_app(service, web_dir=tmp_path)) as client:
        assert "Movie Night" in client.get("/").text
        assert "Movie catalogue" in client.get("/catalogue.html").text
        assert client.get("/health").json()["status"] == "ok"
        assert client.get("/docs").status_code == 200


# ---------------------------------------------------------------------------
# Movie details (poster, director, overview, runtime), director, decade and order
# ---------------------------------------------------------------------------
@pytest.fixture
def service_with_details(ratings, movies):
    """Movies 1-4 have a year and details; the others have neither."""
    movies = movies.copy()
    for movie_id, year in {1: 1994, 2: 1999, 3: 2008, 4: 2010}.items():
        movies.loc[movies.movie_id == movie_id, "title"] = f"Movie {movie_id} ({year})"
    details = pd.DataFrame({
        "movie_id": [1, 2, 3, 4],
        "poster_url": ["https://image.tmdb.org/t/p/w342/1.jpg", None, "https://x/3.jpg", "https://x/4.jpg"],
        "director": ["Christopher Nolan", "Sofia Coppola", "Christopher Nolan", "Greta Gerwig"],
        "overview": ["About one.", None, "About three.", "About four."],
        "runtime_min": pd.array([148, None, 152, 120], dtype="Int64"),
    })
    return RecommenderService(ratings, movies, min_ratings=3, movie_details=details)


def ids(answer):
    return [m["movie_id"] for m in answer["movies"]]


def test_movies_have_their_details(service_with_details):
    by_id = {m["movie_id"]: m for m in get_movies(service_with_details, page_size=100).json()["movies"]}
    assert by_id[1]["poster_url"] == "https://image.tmdb.org/t/p/w342/1.jpg"
    assert by_id[1]["director"] == "Christopher Nolan"
    assert by_id[1]["overview"] == "About one." and by_id[1]["runtime_min"] == 148
    assert by_id[2]["poster_url"] is None and by_id[2]["runtime_min"] is None
    assert by_id[10]["director"] is None  # no details for this movie


def test_director_is_partial_and_ignores_case(service_with_details):
    assert sorted(ids(get_movies(service_with_details, director="NOLAN").json())) == [1, 3]
    assert get_movies(service_with_details, director="nobody").json()["total"] == 0


def test_decade_keeps_the_ten_years(service_with_details):
    assert sorted(ids(get_movies(service_with_details, decade=1990).json())) == [1, 2]
    assert sorted(ids(get_movies(service_with_details, decade=2000).json())) == [3]


def test_newest_and_oldest_put_movies_without_year_last(service_with_details):
    newest = ids(get_movies(service_with_details, order="newest", page_size=100).json())
    oldest = ids(get_movies(service_with_details, order="oldest", page_size=100).json())
    assert newest[:4] == [4, 3, 2, 1] and oldest[:4] == [1, 2, 3, 4]


def test_best_rated_needs_enough_ratings(ratings, movies):
    """A movie with one 5-star rating must not go before well rated movies with many ratings."""
    ratings = pd.concat([ratings, pd.DataFrame([[1, 21, 5.0, 0]], columns=ratings.columns)])
    movies = pd.concat([movies, pd.DataFrame([[21, "Obscure (2001)", "Drama"]], columns=movies.columns)])
    svc = RecommenderService(ratings, movies, min_ratings=3)
    answer = get_movies(svc, order="best_rated", page_size=100).json()["movies"]
    assert answer[-1]["movie_id"] == 21  # only 1 rating: after the movies with 3 or more
    means = [m["mean_rating"] for m in answer[:-1]]
    assert means == sorted(means, reverse=True)


def test_new_filters_work_together_with_search_and_genre(service_with_details):
    answer = get_movies(
        service_with_details, director="nolan", decade=2000, search="movie", genre="Action", order="oldest"
    ).json()
    assert ids(answer) == [3]  # movie 3: Nolan, 2008, "Action|Comedy"


def test_wrong_order_or_decade_answer_422(service_with_details):
    assert get_movies(service_with_details, order="random").status_code == 422
    assert get_movies(service_with_details, decade=1995).status_code == 422


def test_catalogue_works_without_the_details_file(ratings, movies, tmp_path):
    from api.data import load_movie_details

    details = load_movie_details(tmp_path / "missing.parquet")
    svc = RecommenderService(ratings, movies, min_ratings=3, movie_details=details)
    first = get_movies(svc).json()["movies"][0]
    assert first["poster_url"] is None and first["director"] is None


def test_movie_details_include_every_catalogue_field_and_null_rating(service_with_details):
    with TestClient(create_app(service_with_details, web_dir=None)) as client:
        response = client.get("/movies/1")
        catalogue = client.get("/movies", params={"page_size": 100}).json()

    assert response.status_code == 200
    expected = next(movie for movie in catalogue["movies"] if movie["movie_id"] == 1)
    assert response.json() == {**expected, "rating_histogram": response.json()["rating_histogram"], "my_rating": None}
    assert response.json()["poster_url"] == "https://image.tmdb.org/t/p/w342/1.jpg"
    assert response.json()["director"] == "Christopher Nolan"
    assert response.json()["runtime_min"] == 148


def test_movie_details_include_signed_in_users_saved_rating(service_with_details):
    from api.saved_ratings import SavedProfile

    def saved_profile(request):
        if request.headers.get("Authorization") == "Bearer member":
            return SavedProfile(ratings=[(1, 4.5)])
        return None

    with TestClient(
        create_app(service_with_details, web_dir=None, saved_profile=saved_profile)
    ) as client:
        response = client.get(
            "/movies/1", headers={"Authorization": "Bearer member"}
        )

    assert response.status_code == 200
    assert response.json()["my_rating"] == 4.5


def test_movie_details_return_404_for_unknown_movie(service):
    with TestClient(create_app(service, web_dir=None)) as client:
        response = client.get("/movies/999")

    assert response.status_code == 404
    assert response.json()["detail"] == "Movie 999 is not in the catalogue."
