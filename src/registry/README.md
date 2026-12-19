# Model Registry

Every trained model is kept as a **version** of one registered model in the team's
MLflow Model Registry on DagsHub (same server as the experiments):

| Setting (`params.yaml → registry`) | Value | Meaning |
|---|---|---|
| `model_name` | `recommender` | Registered model; the API loads `models:/recommender@champion` |
| `champion_alias` | `champion` | Version served by the API (set by the champion check, never by registering) |

## Register a training run

A training logs one MLflow run per model (`src.tracking.runs.log_training`). Register it with its id:

```bash
python -m src.registry.register --run-id 005a0efa252a4766a7e92ee4bf5b3874 \
    --note "EASE on MovieLens 32M clean, temporal split, tuned on validation"
python -m src.registry.register --run-id <a> --run-id <b> --note "..."   # several runs, in order
```

Credentials: the same as for MLflow ([src/tracking/README.md](../tracking/README.md)): `MLFLOW_TRACKING_USERNAME` /
`MLFLOW_TRACKING_PASSWORD`, `.dvc/config.local`, or a DagsHub client login (`dagshub login`).

## What each version records

| | Version tags | Taken from the run |
|---|---|---|
| **Code version** | `code.git_commit`, `code.git_branch`, `code.git_dirty`, `code.commit_url` | Git state when the model was trained |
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
- Registering never changes the champion: that is the champion check (`src.registry.champion`) or a
  manual promotion / rollback (`src.registry.promote`). See *Champion* below.

---

## Champion: the model in use

Every trained model is a **version** of the registered model `recommender` in the team's MLflow
Model Registry (DagsHub). The **champion** is the version with the alias `champion`: it is the one
the API serves (`MODEL_SOURCE=mlflow`, `models:/recommender@champion`, see `api/README.md`).
Settings in `params.yaml → registry`.

```
training run ──register──▶ recommender vN ──champion check──▶ @champion?
                                                                  └─ promote / go back by hand ─▶ @champion
```

In short (details below):

```bash
python -m src.registry.register --run-id <run_id> --note "why"   # 1. register a model
python -m src.registry.champion --version 5                      # 2. champion only if it is better
python -m src.registry.promote --challenger 5                    # 3. or propose it as challenger...
python -m src.registry.promote                                   #    ...and promote it
python -m src.registry.promote --version 2                       # 4. go back to a previous version
```

### 1. Register a version

```bash
python -m src.registry.register --run-id <run_id> --note "why this version"
```

Each version stores its code version (Git commit), data version (DVC hashes), scores (`metric.*`)
and the note. Details and rules above.

### 2. Promote only if it is better

```bash
python -m src.registry.champion --version 5 --dry-run   # what would happen
python -m src.registry.champion --version 5             # compare with the champion and decide
python -m src.registry.champion --version 3 4 5         # several, in order
```

A version becomes champion **only if**:

| Check | Setting | Otherwise |
|---|---|---|
| Its training run has NDCG@10 | `metric: ndcg_at_10` | not promoted ("has no ndcg_at_10") |
| It was evaluated like the champion (same dataset and evaluation protocol) | `comparable_tags: [dataset, evaluation]` | not promoted ("not comparable"); a 1M score never replaces a 32M champion |
| Its NDCG@10 is **strictly** higher than the champion's (by more than `min_improvement`) | `higher_is_better: true`, `min_improvement: 0.0` | not promoted ("not better"); a tie keeps the champion |

With no champion yet, the first version with the metric is promoted. Nothing else ever moves the
alias, so **a model worse than the champion is never promoted**.

**Audit**: every decision is written on the candidate version as tags (`champion.decision` =
promoted/rejected, `champion.reason`, `champion.compared_with`, `champion.candidate_value`,
`champion.champion_value`, `champion.checked_at`). In the MLflow UI: Models → recommender → version → Tags.

**Roll back**: the replaced champion keeps the alias `previous-champion`; go back to it (or to
any version) with the command of the next section.

### 3. Change the model in use: promote and go back

The service loads `models:/recommender@champion`, so the model in use is changed by **moving a
label**, with no code change. `src/registry/promote.py` moves it by hand:

```bash
# Promote: propose a version as challenger, then make it the champion
python -m src.registry.promote --challenger 3     # version 3 gets the alias `challenger`
python -m src.registry.promote --dry-run          # what would happen, nothing changes
python -m src.registry.promote                    # the challenger becomes champion and loses `challenger`

# Go back to a previous model: move the champion alias to that version
python -m src.registry.promote --version 2
```

The command prints the champion before, the champion now and the link to its page in MLflow:

```
Promoted the challenger of 'recommender'.
  Champion before: version 2 (ndcg_at_10 0.1055)
  Champion now:    version 3 (ndcg_at_10 0.1100)
  MLflow:          https://dagshub.com/e26-kairi/team-B1-recsys.mlflow/#/models/recommender/versions/3
  To serve it: restart the service with MODEL_SOURCE=mlflow and check GET /health,
  or rebuild the online files with `python -m src.serving.build_artifacts`.
  To go back:  python -m src.registry.promote --version 2
```

| Case | What happens |
|---|---|
| A version has the alias `challenger` and you run the command | It gets `champion` and loses `challenger`; the old champion keeps `previous-champion` |
| `--version N` | The alias `champion` moves to version N (used to go back). A lower NDCG@10 prints a warning but is allowed: it is your decision |
| The version does not exist (or is not a number) | The command stops (exit code 2) with a message that names it and lists the existing versions. **The champion alias does not change** |
| No version has `challenger` and no `--version` | The command stops and says how to mark a challenger. Nothing changes |
| That version is already the champion | Nothing to move |

Every move is written on the new champion as tags: `champion.decision = manual`,
`champion.moved_by`, `champion.checked_at`, `champion.compared_with`.

**This command or the automatic check?** `src.registry.champion` (section 2) is the automatic
gate after a training: it never lets a worse model in. `src.registry.promote` is a person's
decision: promoting a challenger after looking at it, or going back when the new model misbehaves.

**See the new version in the service.** A running service keeps the model it loaded at start-up.
After moving the alias, restart it and check `/health`:

```bash
MODEL_SOURCE=mlflow uvicorn api.main:app          # loads models:/recommender@champion at start-up
curl http://127.0.0.1:8000/health
# {"status": "ok", "model": {"source": "mlflow", "name": "recommender", "alias": "champion", "version": "3"}}
```

The online service does not load MLflow: it reads the precomputed files. After a promotion
or a rollback rebuild them from the new champion and upload them; `/health` then shows that
version under `model` and `serving_files`:

```bash
python -m src.serving.build_artifacts             # champion from MLflow -> artifacts/serving/
```

---

## Tests

`tests/registry/` runs against a real local MLflow server + registry (SQLite in a temporary
folder), so it never touches DagsHub: `pytest tests/registry`.

`pytest tests/registry` runs against a real local MLflow server + registry (SQLite in a temporary
folder, no DagsHub). `tests/registry/test_promote.py` checks the promotion and rollback command, and `tests/registry/test_health_after_promotion.py` checks, with the real API and
`MODEL_SOURCE=mlflow`, that `/health` shows the new version after moving the alias and restarting,
and the previous one after going back. `tests/registry/test_never_promote_worse.py` checks the pipeline with the
model results (popularity 0.0121 → EASE 0.1055 → BPR 0.0875 ⇒ EASE is champion, BPR rejected), that
the champion's NDCG@10 never decreases over a random sequence of versions, ties, incomparable
datasets/protocols, missing metrics, dry runs, `min_improvement` and lower-is-better metrics.
