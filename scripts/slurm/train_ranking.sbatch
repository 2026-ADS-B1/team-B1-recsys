#!/bin/bash
# Train and evaluate the ranking models of US2.2 (popularity, EASE, BPR-MF) on the
# clean MovieLens 32M with a temporal split, on one GPU of the cluster, and log the
# final models to the team MLflow (DagsHub).
#
#   mkdir -p logs/slurm
#   sbatch scripts/slurm/train_ranking.sbatch                  # models of params.yaml (A40)
#   sbatch -p ialab-low --gres=gpu:titan_rtx:1 scripts/slurm/train_ranking.sbatch   # other GPU
#   sbatch scripts/slurm/train_ranking.sbatch --no-tracking    # without MLflow
#
# Needs: data/processed from `dvc pull data/processed.dvc`, the project venv in .venv
# (or PYTHON=/path/to/python), and MLflow credentials (env vars, .dvc/config.local or
# a DagsHub client login). Do not edit or switch branches in this folder while the job
# runs: every run records the Git commit and whether the code had local changes.
#SBATCH --job-name=us22-ranking
#SBATCH --comment="US2.2 recommender (Agile Data Science): train and evaluate ranking models (EASE, BPR-MF, popularity) on MovieLens 32M with a temporal split"
#SBATCH --partition=ialab-high
#SBATCH --qos=regular
#SBATCH --gres=gpu:a40:1
#SBATCH --cpus-per-task=8
#SBATCH --mem=48G
#SBATCH --time=1-00:00:00
#SBATCH --output=logs/slurm/%x-%j.out

set -euo pipefail
cd "${SLURM_SUBMIT_DIR:-.}"

export CUBLAS_WORKSPACE_CONFIG=:4096:8   # deterministic cuBLAS (reproducible BPR)
export PYTHONHASHSEED=0
export OMP_NUM_THREADS="${SLURM_CPUS_PER_TASK:-8}"
PY="${PYTHON:-.venv/bin/python}"

echo "job=${SLURM_JOB_ID:-local} host=$(hostname) start=$(date -Is)"
echo "commit=$(git rev-parse --short HEAD) branch=$(git rev-parse --abbrev-ref HEAD) local_changes=$(git status --porcelain --untracked-files=no | wc -l)"
nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader

# 1. GPU checks before spending hours: GPU scoring == CPU scoring, BPR bit-for-bit reproducible
"$PY" -m pytest -q -p no:warnings tests/models/test_ranking_models.py -k gpu

# 2. Temporal split, tuning on validation, retraining of the best, test, MLflow
"$PY" -m src.models.train_ranking "$@"

echo "end=$(date -Is)"
