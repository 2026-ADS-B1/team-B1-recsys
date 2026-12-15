# Model Registry — register each model version (Epic 4 / US4.1)

Every trained model is kept as a **version** of one registered model in the team's
MLflow Model Registry on DagsHub (same server as the experiments, US3.2):

| Setting (`params.yaml → registry`) | Value | Meaning |
|---|---|---|
| `model_name` | `recommender` | Registered model; the API loads `models:/recommender@champion` (Epic 6) |
| `champion_alias` | `champion` | Version served by the API (set by US4.2, never by registering) |

## Register a training run

A training logs one MLflow run per model (`src.tracking.runs.log_training`). Register it with its id:

```bash
python -m src.registry.register --run-id 005a0efa252a4766a7e92ee4bf5b3874 \
    --note "EASE on MovieLens 32M clean, temporal split, tuned on validation"
python -m src.registry.register --run-id <a> --run-id <b> --note "..."   # several runs, in order
```

Credentials: the same as for MLflow (README → Experiment Tracking): `MLFLOW_TRACKING_USERNAME` /
`MLFLOW_TRACKING_PASSWORD`, `.dvc/config.local`, or a DagsHub client login (`dagshub login`).

## What each version records

| | Version tags | Taken from the run |
|---|---|---|
| **Code version** | `code.git_commit`, `code.git_branch`, `code.git_dirty`, `code.commit_url` | Git state when the model was trained (US3.2) |
| **Data version** | `data.version.<path>` (DVC hash), `dataset`, `data.*` checks | DVC pointers of the data used |
| **Scores** | `metric.<name>` (e.g. `metric.ndcg_at_10`) | Metrics of the run (test set) |
| **Note** | `note` and the version **description** | `--note` + a one-line summary (model, NDCG@10, commit, data, run) |
| **Origin** | `run_id`, `run_name`, `model_type`, `registered_by`, `registered_at` | |

In the MLflow UI: **Models → recommender → Version N** shows the description and the tags;
the *Source run* link opens the training run.

## Rules

- **One version per run**: registering the same run again returns the existing version.
- **Only reproducible runs**: runs trained with uncommitted code (`code.git_dirty = true`) or
  without a Git commit are refused (`--allow-dirty` to force).
- **No superseded runs**: runs tagged `superseded` (e.g. the MovieLens 1M runs) are refused
  (`--allow-superseded` to force).
- Only `FINISHED` runs with a logged model.
- Registering never changes the champion: that is the comparison of US4.2 (`src.registry.champion`) or a
  manual promotion / rollback (`src.registry.promote`, US4.3). See the main README → Model Registry.

## Tests

`tests/registry/` runs against a real local MLflow server + registry (SQLite in a temporary
folder), so it never touches DagsHub: `pytest tests/registry`.
