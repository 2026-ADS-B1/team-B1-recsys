# Quality over time and retraining

Monitoring measures how good the recommendations of the model in use are, period by period, and
warns when they drop. Retraining rebuilds the model with one command when that happens.

## Quality monitoring over time

To detect drops in recommendation quality over time, `src/monitoring/quality.py` splits the
temporal test ratings into consecutive time periods, evaluates the model currently in use
(`models:/recommender@champion` by default) with `NDCG@10` on every period, checks reliability and
minimum score thresholds, and logs the evolution to MLflow / DagsHub.

### Settings (`params.yaml → monitoring`)

| Setting | Default | Meaning |
|---|---|---|
| `period_freq` | `"Y"` | Consecutive period width: `"Y"` (year), `"Q"` (quarter), `"M"` (month), or fixed windows like `"90D"` / `"180D"`. |
| `min_ratings_per_period` | `500` | Minimum number of test ratings for a period to be judged. Periods with fewer ratings are flagged as `insufficient_ratings` and excluded from quality judgement. |
| `min_ndcg_at_10` | `0.08` | Minimum acceptable `NDCG@10` on reliable periods. Any reliable period below this threshold raises a `WARNING` in the logs and is recorded under `warnings` in the report. |
| `report_path` | `"reports/monitoring_quality.json"` | Local JSON report containing per-period scores, dates, reliability flags, and warnings. |

### Run monitoring

```bash
python -m src.monitoring.quality                          # champion from MLflow, logs chart to DagsHub
python -m src.monitoring.quality --period-freq Q          # quarterly periods
python -m src.monitoring.quality --no-tracking            # local JSON report only
python -m src.monitoring.quality --model-source baseline  # quick check against popularity baseline
```

### Viewing results in MLflow / DagsHub

Each monitoring run is logged to the team's shared MLflow server (`python -m src.tracking.ui`) with
tag `purpose=quality-monitoring`:
* **Chart over time**: `period_ndcg_at_10` (plus `period_precision_at_10`, `period_recall_at_10`, `period_n_ratings`, `period_reliable`) are logged per period step so MLflow plots how quality changes across consecutive periods.
* **Period dates & full table**: saved in the run tag `monitoring.period_dates` and as artifacts (`monitoring/monitoring_periods.csv` and `monitoring/monitoring_quality.json`).
* **Drop detection**: tags `monitoring.quality_drop_detected` (`true`/`false`) and `monitoring.warnings_count`, plus `WARNING` log messages and entries in `reports/monitoring_quality.json → warnings`.

### Tests

```bash
pytest tests/monitoring
```

Runs against a local SQLite MLflow tracking + registry store (no DagsHub network access) and checks
consecutive period splitting, NDCG@10 per period, MLflow time-series logging, unreliable period
flagging and quality-drop warnings in logs and reports. `tests/monitoring/test_retrain.py` checks
retraining end to end: cutoff-date filtering, CLI execution, registration, champion
promotion/rejection, and that the date and score comparison are saved on the MLflow run.

---

## One-command retraining

When monitoring detects a drop in quality (or new ratings are ready), `src/monitoring/retrain.py`
reruns the full pipeline — from the clean ratings up to a configurable date, through temporal split,
training, test scoring, MLflow logging, Model Registry registration, and the champion
comparison gate — with a single command.

### Settings (`params.yaml → retraining`)

| Setting | Default | Meaning |
|---|---|---|
| `cutoff_date` | `"2023-10-13"` | Only ratings on or before this UTC date (`YYYY-MM-DD`) are used (`null` = all ratings). |
| `model` | `"ease"` | Model to retrain (`"ease"`, `"bpr"`, `"popularity"`, or `"svd"`). |
| `tune` | `false` | If `true`, reruns validation hyperparameter tuning; if `false`, uses `models.<model>` defaults. |
| `report_path` | `"reports/retraining_report.json"` | Local JSON report with data counts, scores, comparison vs previous champion, and registry decision. |

### Run retraining

```bash
python -m src.monitoring.retrain                           # uses cutoff_date and model from params.yaml
python -m src.monitoring.retrain --cutoff-date 2022-12-31  # override cutoff date from CLI
python -m src.monitoring.retrain --tune                    # include validation hyperparameter tuning
python -m src.monitoring.retrain --dry-run                 # register and compare, without moving @champion
python -m src.monitoring.retrain --no-tracking             # local train + score report only
```

### What is recorded in MLflow

Every retraining run stores the date used and the exact comparison against the previous champion
directly on the MLflow run (and in `reports/retraining_report.json`):
* **Parameters**: `retraining.cutoff_date`, `retraining.effective_max_date`, `retraining.previous_champion_version`, `retraining.tune`, plus all model and split settings.
* **Tags**: `purpose=retraining`, `retraining.cutoff_date`, `retraining.previous_champion_version`, `retraining.comparison_decision` (`promoted` / `rejected`), `retraining.comparison_reason`, `retraining.beats_previous_champion`.
* **Metrics**: the new test scores (`ndcg_at_10`, `precision_at_10`, `recall_at_10`) alongside `prev_champion_<metric>`, `delta_<metric>` (`candidate - previous_champion`), and `retraining_promoted` (`1` or `0`).
* **Artifact**: `retraining/retraining_report.json` with the full comparison breakdown.

As in the champion check, `@champion` only moves if the retrained model strictly beats the previous champion on
`NDCG@10` under the same evaluation protocol.
