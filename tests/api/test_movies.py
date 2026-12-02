"""GET /movies (catalogue of the web app) and serving the web app from the API (task #142)."""

from fastapi.testclient import TestClient

from api.main import create_app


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
    }


def test_the_api_serves_the_web_app(service, tmp_path):
    (tmp_path / "index.html").write_text("<h1>Movie Night</h1>")
    (tmp_path / "catalogue.html").write_text("<h1>Movie catalogue</h1>")
    with TestClient(create_app(service, web_dir=tmp_path)) as client:
        assert "Movie Night" in client.get("/").text
        assert "Movie catalogue" in client.get("/catalogue.html").text
        assert client.get("/health").json()["status"] == "ok"
        assert client.get("/docs").status_code == 200
