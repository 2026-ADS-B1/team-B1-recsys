# Notebooks

| Notebook | What it does |
|---|---|
| `eda_ratings.ipynb` | Explores how the ratings are distributed across values, users and movies, and chooses the minimum number of ratings to keep when cleaning (k ≥ 10, `data.min_ratings` in `params.yaml`). |
| `pick_demo_users.ipynb` | Chooses the 3 MovieLens users kept for the online service (`serving.demo_user_ids` in `params.yaml`): an action and sci-fi fan, a drama and romance fan, and someone with varied taste. |

They read the raw MovieLens 32M from `data/raw/ml-32m/` (get it with `dvc pull data/raw/ml-32m.dvc`,
see [src/data/README.md](../src/data/README.md)). Open them from this folder, e.g. `jupyter lab notebooks/`.
