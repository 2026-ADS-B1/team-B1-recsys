# Recommendation models and fair comparison

Besides the popularity baseline and the SVD (rating prediction), two **top-N ranking models** are trained on the team's **clean MovieLens 32M**:

| Model | File | Idea |
|---|---|---|
| EASE | `src/models/ease.py` | Linear item-item model with a closed-form solution (Steck 2019). One hyperparameter (`l2_reg`). Pruned to the 200 strongest neighbours per movie for storage (`topk_neighbors`). |
| BPR-MF | `src/models/bpr.py` | Matrix factorisation trained to rank seen movies above unseen ones (Rendle 2009), in PyTorch. **Reproducible**: seeded generator + deterministic mode give bit-for-bit the same model on the same device. |
| Popularity | `src/models/popularity_ranking.py` | The popularity baseline (same Bayesian score and ranking as `PopularityReferenceModel`), vectorised for 32M ratings. |

Both ranking models can learn from every rating or only from liked movies (`implicit_min_rating: 4.0`, which works better). EASE and BPR train and score on the **GPU** (`models.compute.device: auto`).

## Run the comparison

```bash
dvc pull data/processed.dvc                              # the clean 32M data (once)
mkdir -p logs/slurm
sbatch -p ialab-high --gres=gpu:a40:1 scripts/slurm/train_ranking.sbatch   # GPU job on the cluster
python -m src.models.train_ranking --no-tracking         # or locally, without MLflow
python -m src.models.train_ranking --models popularity,ease
```

The SLURM job first runs the GPU tests (GPU scores = CPU scores, BPR bit-for-bit reproducible) and stops if they fail. Do not edit or switch branches in the folder while it runs: every run records the Git commit.

**Protocol** (identical for every model, `src/models/train_ranking.py`, `src/models/ranking_eval.py`):
1. Per-user **temporal split** (`models.split`): each user's most recent 10 % of ratings → test, previous 10 % → validation, rest → train.
2. **Tuning**: every configuration of `models.ranking_tuning` is trained on train and scored on **validation** (NDCG@10).
3. **Retraining with the best**: the best configuration is retrained on train + validation and scored once on **test**, for **all 200,947 users** (`models.evaluation.sample_users: null`), excluding movies already rated.
4. Metrics: Precision@10, Recall@10, NDCG@10 (relevant = rating ≥ 4.0, formulas of `metrics.py`) and catalogue coverage.
5. **Casual users vs superusers** (`models.segments`, `src/models/segments.py`): users grouped by number of ratings before the test period (casual = 25 % least active, superusers = 10 % most active, as in the EDA) and each model compared with popularity per segment, with a paired-bootstrap 95 % CI.

Output: `reports/ranking_metrics.json` and one MLflow run per final model (tags: Git commit, dataset, GPU, MD5 of the clean parquet and `data.matches_dvc_remote`).

## Results (MovieLens 32M clean data, 200,947 test users, NVIDIA A40, SLURM job 42778)

| Model | Precision@10 | Recall@10 | NDCG@10 | Coverage@10 | MLflow run |
|---|---|---|---|---|---|
| **EASE** (l2 = 1000, liked only, K = 200) | **0.0656** | **0.1203** | **0.1055** | 0.108 | `005a0efa…` |
| BPR-MF (128 factors, reg 1e-5, 60 epochs, liked only) | 0.0557 | 0.1004 | 0.0875 | 0.261 | `e9474c1b…` |
| Popularity (baseline) | 0.0101 | 0.0165 | 0.0121 | 0.003 | `f3378572…` |

NDCG@10 by segment:

| Segment | Users | EASE | BPR-MF | Popularity |
|---|---|---|---|---|
| Casual (≤ 32 ratings) | 50,416 | 0.1050 | 0.0842 | 0.0117 |
| Regular | 130,408 | 0.0992 | 0.0828 | 0.0102 |
| Superusers (≥ 327 ratings) | 20,123 | 0.1481 | 0.1262 | 0.0258 |

- EASE and BPR-MF beat popularity in **every** segment (95 % CI of the difference above 0). EASE is the best model overall (NDCG@10 ×8.7 vs popularity).
- Popularity recommends the same 0.3 % of the catalogue to everybody; BPR-MF has the widest coverage (26 %).
- The SVD is not in this comparison: its pure-Python SGD needs ~8 h on CPU with 32M ratings (add `svd` to `models.comparison.models` to run it).

**Known limitations of this run** (kept as is, see `reports/ranking_metrics.json` → `tuning`):
- EASE: the best `l2_reg` (1000) is the smallest value of the grid and validation NDCG still rises as it decreases; smaller values (100–500) were not tried.
- BPR-MF: every configuration reached the 60-epoch limit with validation NDCG still improving (early stopping never triggered); more epochs would likely help.
- EASE pruning to K = 200 neighbours costs 3.6 % of validation NDCG (0.1084 dense → 0.1045 pruned) in exchange for a ~300 MB model instead of ~4 GB.
- `data/processed.dvc` lists a `.DS_Store` file that `.dvcignore` excludes, so `dvc status` (and the `data.modified_locally` tag) reports a change although the parquet files are identical to the DVC version (`data.matches_dvc_remote = true`).
- The 1M runs of the first version (`9931acf2…`, `738b908d…`, `538b4dde…`, `9369bc78…`) are tagged `superseded` in MLflow.

## Where the results are

- `reports/ranking_metrics.json`: scores of every model, tuning and segments (made by `train_ranking`).
- `reports/metrics.json`: scores of the first comparison (popularity and SVD).
- `scripts/slurm/train_ranking.sbatch`: the GPU job on the cluster that runs the GPU tests and the comparison.
