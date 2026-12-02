"""US4.2 Task2: the champion pipeline never promotes a model worse than the champion.

Every test runs against a real local MLflow registry (tests/registry/conftest.py).
"""
import numpy as np
import pytest

from src.registry.champion import main, promote_if_better, promote_in_order
from tests.registry.test_champion import champion, register


def champion_metric(registry):
    mv = registry.client.get_model_version_by_alias("recommender", "champion")
    return registry.client.get_run(mv.run_id).data.metrics["ndcg_at_10"]


def aliases(registry):
    return {k: str(v) for k, v in registry.client.get_registered_model("recommender").aliases.items()}


def test_pipeline_with_the_us22_results(registry):
    """MovieLens 32M results of US2.2: popularity, then EASE, then BPR -> EASE is champion."""
    pop = register(registry, 0.0121, name="ranking-popularity")
    ease = register(registry, 0.1055, name="ranking-ease")
    bpr = register(registry, 0.0875, name="ranking-bpr")
    d_pop, d_ease, d_bpr = promote_in_order([pop, ease, bpr], client=registry.client)
    assert d_pop.promoted and d_ease.promoted and not d_bpr.promoted
    assert champion(registry) == ease
    assert aliases(registry)["previous-champion"] == pop
    assert champion_metric(registry) == pytest.approx(0.1055)


def test_champion_metric_never_decreases(registry):
    """Invariant over a random sequence: the champion is always the best version seen so far."""
    rng = np.random.default_rng(7)
    best = -1.0
    for value in rng.uniform(0.0, 0.2, size=12).round(4):
        v = register(registry, float(value))
        promote_if_better(v, client=registry.client)
        best = max(best, float(value))
        assert champion_metric(registry) == pytest.approx(best)


def test_a_tie_keeps_the_champion(registry):
    v1, v2 = register(registry, 0.1), register(registry, 0.1)
    promote_in_order([v1, v2], client=registry.client)
    assert champion(registry) == v1


def test_a_worse_model_is_rejected_every_time(registry):
    best, worse = register(registry, 0.1055), register(registry, 0.0875)
    promote_if_better(best, client=registry.client)
    for _ in range(3):
        d = promote_if_better(worse, client=registry.client)
        assert not d.promoted
    assert champion(registry) == best
    assert "previous-champion" not in aliases(registry)


def test_a_better_score_on_other_data_is_not_comparable(registry):
    """A MovieLens 1M score (higher, easier dataset) must not replace a 32M champion."""
    champ = register(registry, 0.1055, tags={"dataset": "movielens-32m-clean"})
    old = register(registry, 0.2000, tags={"dataset": "movielens-1m-clean"})
    promote_if_better(champ, client=registry.client)
    d = promote_if_better(old, client=registry.client)
    assert not d.promoted and "not comparable: dataset" in d.reason
    assert champion(registry) == champ


def test_a_different_evaluation_protocol_is_not_comparable(registry):
    champ = register(registry, 0.10)
    other = register(registry, 0.30, tags={"evaluation": "random-split"})
    promote_in_order([champ, other], client=registry.client)
    assert champion(registry) == champ


def test_a_version_without_the_metric_is_never_promoted(registry):
    rid = registry.make_run({"precision_at_10": 0.9})
    import mlflow

    v = str(mlflow.register_model(registry.client.get_run(rid).data.tags["model_uri"], "recommender").version)
    d = promote_if_better(v, client=registry.client)
    assert not d.promoted and "has no ndcg_at_10" in d.reason
    assert aliases(registry) == {}


def test_dry_run_changes_nothing(registry):
    v1, v2 = register(registry, 0.05), register(registry, 0.10)
    promote_if_better(v1, client=registry.client)
    d = promote_if_better(v2, client=registry.client, dry_run=True)
    assert d.promoted and d.dry_run  # it WOULD be promoted...
    assert champion(registry) == v1  # ...but nothing moved
    assert "champion.decision" not in registry.client.get_model_version("recommender", v2).tags


def test_reevaluating_the_champion_is_a_no_op(registry):
    v1 = register(registry, 0.1)
    promote_if_better(v1, client=registry.client)
    d = promote_if_better(v1, client=registry.client)
    assert not d.promoted and d.reason == "already the champion"
    assert champion(registry) == v1


def test_min_improvement_from_params(registry, tmp_path):
    params = tmp_path / "params.yaml"
    params.write_text("registry:\n  min_improvement: 0.01\n")
    v1, v2, v3 = register(registry, 0.100), register(registry, 0.105), register(registry, 0.120)
    decisions = promote_in_order([v1, v2, v3], client=registry.client, params_path=params)
    assert [d.promoted for d in decisions] == [True, False, True]
    assert champion(registry) == v3


def test_lower_is_better_metric(registry, tmp_path):
    params = tmp_path / "params.yaml"
    params.write_text("registry:\n  metric: rmse\n  higher_is_better: false\n")

    def reg(rmse):
        rid = registry.make_run({"rmse": rmse})
        import mlflow

        return str(mlflow.register_model(registry.client.get_run(rid).data.tags["model_uri"], "recommender").version)

    v1, v2, v3 = reg(0.95), reg(0.99), reg(0.90)
    decisions = promote_in_order([v1, v2, v3], client=registry.client, params_path=params)
    assert [d.promoted for d in decisions] == [True, False, True]


def test_cli_reports_and_never_promotes_worse(registry, monkeypatch, capsys):
    import src.registry.champion as ch

    monkeypatch.setattr(ch, "connect", lambda *a, **k: registry.client)
    good, bad = register(registry, 0.1055), register(registry, 0.0875)
    assert main(["--version", good, bad]) == 0
    out = capsys.readouterr().out
    assert f"v{good}: PROMOTED" in out and f"v{bad}: not promoted" in out
    assert f"champion: v{good}" in out
