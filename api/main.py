"""Recommendation service (US6.1). Start it with:  uvicorn api.main:app --reload

It also serves the JavaScript web app (folder web/) at http://127.0.0.1:8000/
and its movie catalogue at GET /movies and GET /movies/{movie_id} (tasks #142, #198).
"""

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Body, FastAPI, HTTPException, Query, Request
from fastapi.staticfiles import StaticFiles

from api.schemas import (
    EXAMPLE_RESPONSE,
    REQUEST_EXAMPLES,
    RecommendRequest,
    RecommendResponse,
    SimilarMoviesResponse,
)
from api.saved_ratings import SavedProfileProvider, no_saved_profile
from src.serving.bucket import ensure_local_files
from api.service import (
    MovieNotFoundError,
    RecommenderService,
    UnknownGenreError,
    UnknownMoodError,
    UserNotFoundError,
)


WEB_DIR = Path(__file__).resolve().parent.parent / "web"


def create_app(
    service: RecommenderService | None = None,
    web_dir: str | Path | None = WEB_DIR,
    saved_profile: SavedProfileProvider = no_saved_profile,
) -> FastAPI:
    """Build the app. Tests pass their own small service; normally the data is loaded at startup.

    web_dir is the folder of the web app served at "/" (None: don't serve it).
    saved_profile gives the ratings saved in the app by whoever sent the request
    (api/saved_ratings.py): the database of US6.11 plugs in here. Default: nobody signed in.
    """

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if service is None:
            # Precomputed files of the model in use: from the shared bucket online
            # (SERVING_FILES_SOURCE=bucket), from the local folder otherwise (#44).
            app.state.serving_files = ensure_local_files()
        app.state.service = (
            service if service is not None else RecommenderService.from_env()
        )
        yield

    app = FastAPI(
        title="Movie recommender API",
        version="0.3.0",
        description="Ask for movie recommendations for a user, a genre, or both.",
        lifespan=lifespan,
    )

    @app.get("/health")
    def health(request: Request) -> dict:
        """Quick check that the service is running, and which model it has loaded."""
        body = {"status": "ok", "model": request.app.state.service.model_info}
        files = getattr(request.app.state, "serving_files", None)
        if files:
            # Version of the precomputed files in use and where they came from (#44).
            body["serving_files"] = {
                "model_name": files.get("model_name"),
                "model_version": files.get("model_version"),
                "source": files.get("files_source"),
                "created_at": files.get("created_at"),
            }
        return body

    @app.post(
        "/recommend",
        response_model=RecommendResponse,
        responses={
            200: {"content": {"application/json": {"example": EXAMPLE_RESPONSE}}},
            404: {"description": "The user is not in the system"},
            422: {
                "description": "The request is not valid: a genre or mood that doesn't exist, or both sent together"
            },
        },
    )
    def recommend(
        request: Request,
        req: Annotated[RecommendRequest, Body(openapi_examples=REQUEST_EXAMPLES)],
    ) -> RecommendResponse:
        """Return movies ordered from most to least recommended.

        - **user_id**: a demo user (MovieLens id) gets personal movies from their history.
        - **ratings**: movies the person has rated; those with 4 stars or more give personal
          recommendations, with no user id needed. Rated movies are never recommended.
        - **genre**: only movies of that genre (e.g. Comedy, Drama, Action).
        - **mood**: only movies that fit a mood (e.g. relaxed). Send a genre or a mood, not both.

        A signed-in user also gets the ratings saved in the app; a demo user, their MovieLens
        history plus the saved ratings. A guest gets the popular list by genre or mood.
        """
        svc: RecommenderService = request.app.state.service
        # Ratings saved in the app (US6.11 / US6.6), then the ones sent with the request.
        profile = saved_profile(request)
        ratings = list(profile.ratings) if profile else []
        ratings += [(r.movie_id, r.rating) for r in (req.ratings or [])]
        user_id = req.user_id
        if user_id is None and profile is not None:
            user_id = profile.movielens_user_id  # demo user: linked MovieLens history
        if req.genre and req.mood:
            raise HTTPException(
                status_code=422,
                detail="Send either a genre or a mood, not both.",
            )
        try:
            genre = svc.canonical_genre(req.genre) if req.genre else None
            mood = svc.canonical_mood(req.mood) if req.mood else None
            movies = svc.recommend(
                user_id=user_id, genre=genre, mood=mood, n=req.n, ratings=ratings
            )
        except UserNotFoundError:
            raise HTTPException(
                status_code=404, detail=f"User {user_id} is not in the system."
            )
        except UnknownMoodError:
            raise HTTPException(
                status_code=422,
                detail=f"Mood '{req.mood}' doesn't exist. Valid moods: {', '.join(svc.moods)}.",
            )
        except UnknownGenreError:
            raise HTTPException(
                status_code=422,
                detail=f"Genre '{req.genre}' doesn't exist. Valid genres: {', '.join(svc.genres)}.",
            )
        return RecommendResponse(
            user_id=user_id,
            genre=genre,
            mood=mood,
            source=svc.source,
            model_name=str(svc.model_info.get("name", "")),
            model_version=str(svc.model_info.get("version", "")),
            recommendations=movies,
        )

    @app.get("/genres")
    def genres(request: Request) -> dict:
        """The list of genres you can ask for."""
        return {"genres": request.app.state.service.genres}

    @app.get("/moods")
    def moods(request: Request) -> dict:
        """The moods you can ask for, and the genres linked to each one (from params.yaml)."""
        return {"moods": request.app.state.service.moods}

    @app.get("/movies")
    def movies(
        request: Request,
        search: Annotated[
            str | None, Query(description="Part of the title, any case (e.g. toy)")
        ] = None,
        genre: Annotated[
            list[str] | None,
            Query(description="Genre; repeat it to keep movies of any of them"),
        ] = None,
        page: Annotated[int, Query(ge=1, description="Page number, from 1")] = 1,
        page_size: Annotated[
            int, Query(ge=1, le=100, description="Movies per page (1 to 100)")
        ] = 20,
        director: Annotated[
            str | None, Query(description="Part of the director's name, any case (e.g. nolan)")
        ] = None,
        decade: Annotated[
            int | None, Query(multiple_of=10, description="Decade, e.g. 1990 for 1990-1999")
        ] = None,
        order: Annotated[
            Literal["most_rated", "best_rated", "newest", "oldest"],
            Query(description="Order of the movies"),
        ] = "most_rated",
    ) -> dict:
        """The movie catalogue, one page at a time (used by the web app).

        Each movie has movie_id, title, year, genres, n_ratings, mean_rating, poster_url,
        director, overview and runtime_min (null when unknown). `total` is the number of
        movies that match.
        """
        svc: RecommenderService = request.app.state.service
        try:
            return svc.catalogue(
                search=search,
                genres=genre,
                page=page,
                page_size=page_size,
                director=director,
                decade=decade,
                order=order,
            )
        except UnknownGenreError as error:
            raise HTTPException(
                status_code=422,
                detail=f"Genre '{error.args[0]}' doesn't exist. Valid genres: {', '.join(svc.genres)}.",
            )

    @app.get(
        "/movies/{movie_id}",
        responses={404: {"description": "The movie is not in the catalogue"}},
    )
    def movie_details(request: Request, movie_id: int) -> dict:
        """Return one movie's details and the signed-in user's saved rating, if any (#198)."""
        svc: RecommenderService = request.app.state.service
        try:
            movie = svc.get_movie(movie_id)
        except MovieNotFoundError:
            raise HTTPException(
                status_code=404, detail=f"Movie {movie_id} is not in the catalogue."
            )
        profile = saved_profile(request)
        movie["my_rating"] = dict(profile.ratings).get(movie_id) if profile else None
        return movie

    @app.get(
        "/movies/{movie_id}/similar",
        response_model=SimilarMoviesResponse,
        responses={404: {"description": "The movie is not in the catalogue"}},
    )
    def similar_movies(
        request: Request,
        movie_id: int,
        n: Annotated[int, Query(ge=1, le=50, description="How many movies to return")] = 10,
    ) -> SimilarMoviesResponse:
        """The movies most similar to a movie, best first, for the movie page (US2.3 / US6.15).

        They come from the movie-to-movie matrix of the model in use (`source: "model"`). If
        the model has no matrix or does not know the movie, the most popular movies that share
        a genre are returned (`source: "popular"`).
        """
        svc: RecommenderService = request.app.state.service
        try:
            return SimilarMoviesResponse(**svc.similar_movies(movie_id, n=n))
        except MovieNotFoundError:
            raise HTTPException(
                status_code=404, detail=f"Movie {movie_id} is not in the catalogue."
            )

    # The web app, at the same address as the API (no CORS needed). Mounted last so
    # /docs, /health, /recommend... keep working.
    if web_dir is not None and Path(web_dir).is_dir():
        app.mount("/", StaticFiles(directory=web_dir, html=True), name="web")

    return app


app = create_app()
