"""Recommendation service (US6.1). Start it with:  uvicorn api.main:app --reload

It also serves the JavaScript web app (folder web/) at http://127.0.0.1:8000/
and its movie catalogue at GET /movies and GET /movies/{movie_id} (tasks #142, #198).
"""

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Body, Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import IntegrityError

from api.auth import create_signed_token, hash_password, verify_password
from api.config import onboarding_target_from_params
from api.profile_store import (
    Account,
    AccountProvider,
    ProfileStore,
    bearer_token,
    make_account_provider,
)
from api.schemas import (
    EXAMPLE_RESPONSE,
    REQUEST_EXAMPLES,
    AuthResponse,
    AuthUserOut,
    CardUpdateRequest,
    DemoLoginRequest,
    DemoUserOut,
    DemoUsersResponse,
    FavouriteGenresResponse,
    GenresIn,
    LoginRequest,
    ProfileOut,
    RatingValueIn,
    RecommendRequest,
    RecommendResponse,
    SavedRatingOut,
    SavedRatingsResponse,
    SignupRequest,
    SimilarMoviesResponse,
)
from api.saved_ratings import SavedProfile, SavedProfileProvider
from api.seed import reset_demo_user, seed_demo_users, seed_path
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
    saved_profile: SavedProfileProvider | None = None,
    profile_store: ProfileStore | None = None,
    account_provider: AccountProvider | None = None,
    seed_demo: bool | None = None,
) -> FastAPI:
    """Build the app. Tests pass their own small service; normally the data is loaded at startup.

    web_dir is the folder of the web app served at "/" (None: don't serve it).
    saved_profile gives the ratings saved in the app by whoever sent the request
    (api/saved_ratings.py): the database of US6.11 plugs in here. By default it reads
    the signed-in user's saved ratings from `profile_store`.
    seed_demo: create/reset the demo members from the seed file at startup. Default: only
    when the app makes its own store (the real service), not when a test passes one.
    """
    def _get_store(request: Request) -> ProfileStore:
        store = getattr(request.app.state, "profile_store", None)
        if store is None:
            store = profile_store if profile_store is not None else ProfileStore()
            request.app.state.profile_store = store
        return store

    def _resolve_account(request: Request) -> Account | None:
        if account_provider is not None:
            return account_provider(request)
        return make_account_provider(_get_store(request))(request)

    if saved_profile is None:

        def _default_saved_profile(request: Request) -> SavedProfile | None:
            account = _resolve_account(request)
            if account is None:
                return None
            store = _get_store(request)
            return SavedProfile(
                ratings=store.get_ratings(account.id),
                movielens_user_id=account.movielens_user_id,
            )

        saved_profile = _default_saved_profile

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        store = profile_store if profile_store is not None else ProfileStore()
        app.state.profile_store = store
        app.state.db_engine = store.engine
        if (profile_store is None if seed_demo is None else seed_demo) and seed_path().is_file():
            # The demo members of the counter (the team), as web/demo/team_seed.json says.
            seed_demo_users(store)
        if service is None:
            # Precomputed files of the model in use: from the shared bucket online
            # (SERVING_FILES_SOURCE=bucket), from the local folder otherwise (#44).
            app.state.serving_files = ensure_local_files()
        app.state.service = (
            service if service is not None else RecommenderService.from_env()
        )
        try:
            yield
        finally:
            app.state.db_engine.dispose()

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
        """Return one movie's details, how many ratings of each value it got
        (`rating_histogram`, null when the service has no full ratings) and the
        signed-in user's saved rating, if any (#198, #199)."""
        svc: RecommenderService = request.app.state.service
        try:
            movie = svc.get_movie(movie_id)
        except MovieNotFoundError:
            raise HTTPException(
                status_code=404, detail=f"Movie {movie_id} is not in the catalogue."
            )
        movie["rating_histogram"] = svc.rating_histogram(movie_id)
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

    def _auth_user_out(account: Account) -> AuthUserOut:
        return AuthUserOut(
            id=account.id,
            username=account.username,
            display_name=account.display_name or account.username,
            card_style=account.card_style,
            avatar=account.avatar,
            member_no=account.member_no,
            since=account.since,
        )

    @app.post(
        "/auth/signup",
        status_code=201,
        response_model=AuthResponse,
        responses={
            409: {"description": "Username is already taken"},
            422: {"description": "Invalid username, display name, or password"},
        },
    )
    def signup(request: Request, req: SignupRequest) -> AuthResponse:
        """Create a new user account and return a signed session token (US6.11 / #187)."""
        store = _get_store(request)
        if store.get_user_by_username(req.username) is not None:
            raise HTTPException(
                status_code=409,
                detail=f"Username '{req.username}' is already taken.",
            )
        try:
            account = store.create_user(
                req.username,
                password_hash=hash_password(req.password),
                display_name=req.display_name,
                card_style=req.card_style or "walnut",
                avatar=req.avatar or "clapperboard",
            )
        except IntegrityError:
            raise HTTPException(
                status_code=409,
                detail=f"Username '{req.username}' is already taken.",
            )
        token = create_signed_token(account.id)
        store.create_session(account.id, token)
        return AuthResponse(user=_auth_user_out(account), token=token)

    @app.post(
        "/auth/login",
        response_model=AuthResponse,
        responses={401: {"description": "Invalid username or password"}},
    )
    def login(request: Request, req: LoginRequest) -> AuthResponse:
        """Verify credentials and return a signed session token (US6.11 / #187)."""
        store = _get_store(request)
        found = store.get_user_by_username(req.username)
        if found is None:
            raise HTTPException(
                status_code=401,
                detail="Invalid username or password.",
            )
        account, password_hash = found
        if not verify_password(req.password, password_hash):
            raise HTTPException(
                status_code=401,
                detail="Invalid username or password.",
            )
        token = create_signed_token(account.id)
        store.create_session(account.id, token)
        return AuthResponse(user=_auth_user_out(account), token=token)

    @app.post("/auth/logout", status_code=204)
    def logout(request: Request) -> Response:
        """Invalidate the current Bearer session token (US6.11 / #187)."""
        token = bearer_token(request)
        if token is not None:
            store = _get_store(request)
            account = store.account_for_token(token)
            store.delete_session(token)
            if account is not None and account.is_demo:
                # A demo member goes back to the seed, so the next visitor finds them unchanged.
                reset_demo_user(store, account.username)
        return Response(status_code=204)

    @app.get("/auth/demo-users", response_model=DemoUsersResponse)
    def list_demo_users(request: Request) -> DemoUsersResponse:
        """List the seeded passwordless demo users (US6.11 / #188)."""
        demos = _get_store(request).list_demo_users()
        return DemoUsersResponse(
            demo_users=[
                DemoUserOut(
                    demo_id=account.username,
                    name=account.display_name or account.username,
                    tagline=account.tagline or "",
                    card_style=account.card_style,
                    avatar=account.avatar,
                    member_no=account.member_no,
                    since=account.since,
                )
                for account in demos
            ]
        )

    @app.post(
        "/auth/demo",
        response_model=AuthResponse,
        responses={404: {"description": "Demo user not found"}},
    )
    def demo_login(request: Request, req: DemoLoginRequest) -> AuthResponse:
        """Sign in as a seeded demo user without a password (US6.11 / #188)."""
        store = _get_store(request)
        account = store.get_demo_user(req.demo_id)
        if account is None:
            raise HTTPException(
                status_code=404,
                detail=f"Demo user '{req.demo_id}' not found.",
            )
        token = create_signed_token(account.id)
        store.create_session(account.id, token)
        return AuthResponse(user=_auth_user_out(account), token=token)

    def require_account(request: Request) -> Account:
        account = _resolve_account(request)
        if account is None:
            raise HTTPException(
                status_code=401,
                detail="Create an account or sign in to save your ratings and favourite genres.",
            )
        return account

    def _movie_or_none(svc: RecommenderService, movie_id: int) -> dict | None:
        try:
            return svc.get_movie(movie_id)
        except MovieNotFoundError:
            return None

    def _rating_out(
        svc: RecommenderService, movie_id: int, rating: float
    ) -> SavedRatingOut:
        movie = _movie_or_none(svc, movie_id)
        if movie is None:
            return SavedRatingOut(
                movie_id=movie_id,
                rating=rating,
                title=f"Movie {movie_id}",
                year=None,
                genres=[],
                poster_url=None,
            )
        return SavedRatingOut(
            movie_id=movie_id,
            rating=rating,
            title=movie["title"],
            year=movie.get("year"),
            genres=list(movie.get("genres", [])),
            poster_url=movie.get("poster_url"),
        )

    @app.get(
        "/me",
        response_model=ProfileOut,
        responses={401: {"description": "Guest: create an account or sign in"}},
    )
    def get_me(
        request: Request,
        account: Annotated[Account, Depends(require_account)],
    ) -> ProfileOut:
        """Profile, favourite genres, and rating progress of the signed-in user."""
        return ProfileOut(
            id=account.id,
            username=account.username,
            display_name=account.display_name or account.username,
            card_style=account.card_style,
            avatar=account.avatar,
            favourite_genres=_get_store(request).get_genres(account.id),
            n_ratings=_get_store(request).count_ratings(account.id),
            onboarding_target=onboarding_target_from_params(),
            member_no=account.member_no,
            since=account.since,
        )

    @app.put(
        "/me/card",
        response_model=ProfileOut,
        responses={
            401: {"description": "Guest: create an account or sign in"},
            422: {"description": "Unknown card style or avatar, or a display name over 20 characters"},
        },
    )
    def put_my_card(
        request: Request,
        body: CardUpdateRequest,
        account: Annotated[Account, Depends(require_account)],
    ) -> ProfileOut:
        """Change the member card: display name, room (card_style) and avatar. Send only what changes."""
        changes = body.model_dump(exclude_unset=True)
        if changes.get("card_style") is None:
            changes.pop("card_style", None)
        if changes.get("avatar") is None:
            changes.pop("avatar", None)
        _get_store(request).update_card(account.id, **changes)
        return get_me(request, _get_store(request).get_account(account.id))

    @app.get(
        "/me/ratings",
        response_model=SavedRatingsResponse,
        responses={401: {"description": "Guest: create an account or sign in"}},
    )
    def get_my_ratings(
        request: Request,
        account: Annotated[Account, Depends(require_account)],
    ) -> SavedRatingsResponse:
        """All movies rated by the signed-in user."""
        svc: RecommenderService = request.app.state.service
        saved = _get_store(request).get_ratings(account.id)
        return SavedRatingsResponse(
            ratings=[_rating_out(svc, movie_id, rating) for movie_id, rating in saved]
        )

    @app.put(
        "/me/ratings/{movie_id}",
        response_model=SavedRatingOut,
        responses={
            401: {"description": "Guest: create an account or sign in"},
            404: {"description": "The movie is not in the catalogue"},
            422: {"description": "Rating must be from 0.5 to 5.0 in steps of 0.5"},
        },
    )
    def put_my_rating(
        request: Request,
        movie_id: int,
        body: RatingValueIn,
        account: Annotated[Account, Depends(require_account)],
    ) -> SavedRatingOut:
        """Save or replace the signed-in user's rating for a movie."""
        svc: RecommenderService = request.app.state.service
        if _movie_or_none(svc, movie_id) is None:
            raise HTTPException(
                status_code=404, detail=f"Movie {movie_id} is not in the catalogue."
            )
        _get_store(request).upsert_rating(account.id, movie_id, body.rating)
        return _rating_out(svc, movie_id, body.rating)

    @app.delete(
        "/me/ratings/{movie_id}",
        status_code=204,
        responses={401: {"description": "Guest: create an account or sign in"}},
    )
    def delete_my_rating(
        request: Request,
        movie_id: int,
        account: Annotated[Account, Depends(require_account)],
    ) -> Response:
        """Remove the signed-in user's rating for a movie."""
        _get_store(request).delete_rating(account.id, movie_id)
        return Response(status_code=204)

    @app.put(
        "/me/genres",
        response_model=FavouriteGenresResponse,
        responses={
            401: {"description": "Guest: create an account or sign in"},
            422: {"description": "A genre doesn't exist"},
        },
    )
    def put_my_genres(
        request: Request,
        body: GenresIn,
        account: Annotated[Account, Depends(require_account)],
    ) -> FavouriteGenresResponse:
        """Save the signed-in user's favourite genres."""
        svc: RecommenderService = request.app.state.service
        canonical: list[str] = []
        seen: set[str] = set()
        for raw_genre in body.genres:
            try:
                genre = svc.canonical_genre(raw_genre)
            except UnknownGenreError:
                raise HTTPException(
                    status_code=422,
                    detail=f"Genre '{raw_genre}' doesn't exist. Valid genres: {', '.join(svc.genres)}.",
                )
            if genre not in seen:
                seen.add(genre)
                canonical.append(genre)
        saved = _get_store(request).set_genres(account.id, canonical)
        return FavouriteGenresResponse(favourite_genres=saved)

    @app.get(
        "/onboarding/movies",
        responses={422: {"description": "Invalid exclude list or unknown genre"}},
    )
    def onboarding_movies(
        request: Request,
        n: Annotated[
            int, Query(ge=1, le=50, description="How many movies to return")
        ] = 12,
        exclude: Annotated[
            str | None,
            Query(description="Comma-separated movie IDs to skip (e.g. 1,2,3)"),
        ] = None,
        genre: Annotated[
            list[str] | None,
            Query(
                description="Genres to pick from; defaults to the signed-in user's favourite genres"
            ),
        ] = None,
    ) -> dict:
        """Popular movies of the chosen genres that the user has not rated yet (US6.12 / #191)."""
        svc: RecommenderService = request.app.state.service
        exclude_ids: set[int] = set()
        if exclude:
            for part in exclude.split(","):
                cleaned = part.strip()
                if not cleaned:
                    continue
                if not cleaned.isdigit() or int(cleaned) < 1:
                    raise HTTPException(
                        status_code=422,
                        detail=f"Invalid movie ID '{cleaned}' in exclude.",
                    )
                exclude_ids.add(int(cleaned))

        account = _resolve_account(request)
        chosen_genres = genre
        if account is not None:
            exclude_ids.update(
                movie_id for movie_id, _ in _get_store(request).get_ratings(account.id)
            )
            if not chosen_genres:
                chosen_genres = _get_store(request).get_genres(account.id)

        try:
            items = svc.onboarding_movies(
                genres=chosen_genres,
                exclude_ids=exclude_ids,
                n=n,
            )
        except UnknownGenreError as error:
            raise HTTPException(
                status_code=422,
                detail=f"Genre '{error.args[0]}' doesn't exist. Valid genres: {', '.join(svc.genres)}.",
            )
        return {"movies": items}

    # The web app, at the same address as the API (no CORS needed). Mounted last so
    # /docs, /health, /recommend... keep working.
    if web_dir is not None and Path(web_dir).is_dir():
        app.mount("/", StaticFiles(directory=web_dir, html=True), name="web")

    return app


app = create_app()
