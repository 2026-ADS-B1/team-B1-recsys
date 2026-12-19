"""Small fake MovieLens data so the API tests run in a second, without the real files."""

import numpy as np
import pandas as pd
import pytest
import scipy.sparse as sp

from api.model_loader import LoadedModel
from api.service import RecommenderService
from src.models.baseline import compute_movie_stats
from src.models.item_scoring import ItemMatrix


@pytest.fixture
def movies():
    genres = [
        "Comedy",
        "Drama",
        "Action|Comedy",
        "Drama|Romance",
        "Animation|Children's|Comedy",
    ]
    return pd.DataFrame(
        {
            "movie_id": range(1, 21),
            "title": [f"Movie {i}" for i in range(1, 21)],
            "genres": [genres[i % len(genres)] for i in range(20)],
        }
    )


@pytest.fixture
def ratings():
    # 30 users; movie m gets a higher rating the smaller m is, so movie 1 is the most popular
    rows = []
    for user in range(1, 31):
        for movie in range(1, 21):
            if (user + movie) % 3 != 0:
                rows.append(
                    (user, movie, 5 - (movie - 1) // 5, 978300000 + user * 100 + movie)
                )
    return pd.DataFrame(rows, columns=["user_id", "movie_id", "rating", "timestamp"])


@pytest.fixture
def service(ratings, movies):
    return RecommenderService(ratings, movies, min_ratings=3)


# ---- A small EASE champion for the tests of US2.3 (no torch or mlflow needed) ----
def ease_matrix(ratings, liked_threshold=4.0, l2_reg=1.0) -> ItemMatrix:
    """The EASE closed form with NumPy, on the small test data."""
    movie_ids = np.sort(ratings["movie_id"].unique())
    users = np.sort(ratings["user_id"].unique())
    liked = ratings[ratings["rating"] >= liked_threshold]
    X = np.zeros((len(users), len(movie_ids)))
    X[np.searchsorted(users, liked["user_id"]), np.searchsorted(movie_ids, liked["movie_id"])] = 1.0
    P = np.linalg.inv(X.T @ X + l2_reg * np.eye(len(movie_ids)))
    B = -P / np.diag(P)
    np.fill_diagonal(B, 0.0)
    return ItemMatrix(B=sp.csr_matrix(B.astype(np.float32)), idx_to_movie=movie_ids)


@pytest.fixture
def matrix(ratings):
    return ease_matrix(ratings)


@pytest.fixture
def ease_service(ratings, movies, matrix):
    model = LoadedModel(
        ranked_movies=compute_movie_stats(ratings, min_ratings=3, movies_df=movies),
        predict=None,
        info={"source": "mlflow", "name": "recommender", "alias": "champion", "version": "2"},
        item_matrix=matrix,
    )
    return RecommenderService(ratings, movies, min_ratings=3, model=model)
