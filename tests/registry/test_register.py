"""US4.1: every model version is registered with code/data version, scores and a note."""
import pandas as pd
import pytest

from src.registry.register import RegistryError, describe, main, register_run, register_runs


def test_register_records_code_data_scores_and_note(registry):
    rid = registry.make_run({"ndcg_at_10": 0.1055, "precision_at_10": 0.0656}, name="ranking-ease")
    mv, created = register_run(rid, client=registry.client, note="EASE on MovieLens 32M")
    assert created and mv.name == "recommender" and str(mv.version) == "1"
    t = mv.tags
    # code version
    assert t["code.git_commit"].startswith("1d99bd9") and t["code.git_dirty"] == "false"
    # data version
    assert t["data.version.data/processed"].startswith("bd31c1d7") and t["dataset"] == "movielens-32m-clean"
    # scores
    assert float(t["metric.ndcg_at_10"]) == pytest.approx(0.1055)
    assert float(t["metric.precision_at_10"]) == pytest.approx(0.0656)
    # note + origin
    assert t["note"] == "EASE on MovieLens 32M" and t["run_id"] == rid and t["model_type"] == "ranking-ease"
    assert mv.description.startswith("EASE on MovieLens 32M")
    assert "ndcg_at_10=0.1055" in mv.description and "code 1d99bd9" in mv.description


def test_each_run_is_a_new_version_and_reregistering_is_idempotent(registry):
    a = registry.make_run({"ndcg_at_10": 0.01}, name="ranking-popularity")
    b = registry.make_run({"ndcg_at_10": 0.1}, name="ranking-ease")
    (va, ca), (vb, cb) = register_runs([a, b], client=registry.client)
    assert (str(va.version), str(vb.version)) == ("1", "2") and ca and cb
    again, created = register_run(a, client=registry.client)
    assert not created and str(again.version) == "1"
    assert len(registry.client.search_model_versions("name='recommender'")) == 2


def test_registered_version_loads_as_pyfunc(registry):
    import mlflow

    rid = registry.make_run()
    mv, _ = register_run(rid, client=registry.client)
    model = mlflow.pyfunc.load_model(f"models:/recommender/{mv.version}")
    assert list(model.predict(pd.DataFrame({"user_id": [1, 2], "movie_id": [10, 20]}))) == [1.0, 1.0]


def test_refuses_runs_with_uncommitted_code(registry):
    rid = registry.make_run(tags={"code.git_dirty": "true"})
    with pytest.raises(RegistryError, match="uncommitted"):
        register_run(rid, client=registry.client)
    mv, created = register_run(rid, client=registry.client, allow_dirty=True)
    assert created


def test_refuses_runs_without_git_commit(registry):
    rid = registry.make_run(tags={"code.git_commit": "unknown"})
    with pytest.raises(RegistryError, match="no Git commit"):
        register_run(rid, client=registry.client)


def test_refuses_superseded_runs(registry):
    rid = registry.make_run(tags={"superseded": "true", "superseded_reason": "MovieLens 1M"})
    with pytest.raises(RegistryError, match="superseded"):
        register_run(rid, client=registry.client)
    assert register_run(rid, client=registry.client, allow_superseded=True)[1]


def test_registering_does_not_set_the_champion(registry):
    rid = registry.make_run()
    register_run(rid, client=registry.client)
    assert registry.client.get_registered_model("recommender").aliases == {}


def test_describe_without_note(registry):
    rid = registry.make_run({"ndcg_at_10": 0.5})
    text = describe(registry.client.get_run(rid), None)
    assert text.startswith("ranking-ease | ndcg_at_10=0.5000")


def test_cli(registry, monkeypatch, capsys):
    import src.registry.register as reg

    monkeypatch.setattr(reg, "connect", lambda *a, **k: registry.client)
    rid = registry.make_run({"ndcg_at_10": 0.2})
    assert main(["--run-id", rid, "--note", "cli test"]) == 0
    assert "ranking-ease" in capsys.readouterr().out
    bad = registry.make_run(tags={"code.git_dirty": "true"})
    assert main(["--run-id", bad]) == 2
