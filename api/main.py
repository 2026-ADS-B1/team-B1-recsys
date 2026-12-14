"""Recommendation service (US6.1). Start it with:  uvicorn api.main:app --reload

It also serves the JavaScript web app (folder web/) at http://127.0.0.1:8000/
and its movie catalogue at GET /movies (task #142).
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
)
from src.serving.bucket import ensure_local_files
from api.service import (
    RecommenderService,
    UnknownGenreError,
    UnknownMoodError,
    UserNotFoundError,
)


WEB_DIR = Path(__file__).resolve().parent.parent / "web"


def create_app(
    service: RecommenderService | None = None, web_dir: str | Path | None = WEB_DIR
) -> FastAPI:
    """Build the app. Tests pass their own small service; normally the data is loaded at startup.

    web_dir is the folder of the web app served at "/" (None: don't serve it).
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

        - **user_id**: a known user gets movies they haven't rated yet. Leave it out for a new user.
        - **genre**: only movies of that genre (e.g. Comedy, Drama, Action).
        - **mood**: only movies that fit a mood (e.g. relaxed). Send a genre or a mood, not both.
        """
        svc: RecommenderService = request.app.state.service
        if req.genre and req.mood:
            raise HTTPException(
                status_code=422,
                detail="Send either a genre or a mood, not both.",
            )
        try:
            genre = svc.canonical_genre(req.genre) if req.genre else None
            mood = svc.canonical_mood(req.mood) if req.mood else None
            movies = svc.recommend(user_id=req.user_id, genre=genre, mood=mood, n=req.n)
        except UserNotFoundError:
            raise HTTPException(
                status_code=404, detail=f"User {req.user_id} is not in the system."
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
            user_id=req.user_id,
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

    # The web app, at the same address as the API (no CORS needed). Mounted last so
    # /docs, /health, /recommend... keep working.
    if web_dir is not None and Path(web_dir).is_dir():
        app.mount("/", StaticFiles(directory=web_dir, html=True), name="web")

    return app


app = create_app()
