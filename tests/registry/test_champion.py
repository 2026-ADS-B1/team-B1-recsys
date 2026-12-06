"""US4.2 Task1: compare a version with the champion on NDCG@10, promote only if better."""
import mlflow
import pytest

from src.registry.champion import decide, is_better, promote_if_better
from src.registry.connection import registry_settings


def register(registry, ndcg, tags=None, name="ranking-ease"):
    """Log a training run with this NDCG@10 and register it as a new version."""
    rid = registry.make_run({"ndcg_at_10": ndcg}, tags=tags, name=name)
    model_uri = registry.client.get_run(rid).data.tags["model_uri"]
    return str(mlflow.register_model(model_uri, "recommender").version)


def champion(registry):
    return str(registry.client.get_model_version_by_alias("recommender", "champion").version)


@pytest.mark.parametrize("cand, champ, expected", [
    (0.11, 0.10, True),      # better
    (0.10, 0.10, False),     # tie keeps the champion
    (0.09, 0.10, False),     # worse
    (None, 0.10, False),     # no metric
    (float("nan"), 0.10, False),
    (0.01, None, True),      # no champion yet
])
def test_is_better_rule(cand, champ, expected):
    assert is_better(cand, champ) is expected


def test_is_better_with_margin_and_lower_is_better():
    assert not is_better(0.105, 0.10, min_improvement=0.01)
    assert is_better(0.115, 0.10, min_improvement=0.01)
    assert is_better(0.8, 0.9, higher_is_better=False)


def test_first_version_becomes_champion(registry):
    v1 = register(registry, 0.0121, name="ranking-popularity")
    d = promote_if_better(v1, client=registry.client)
    assert d.promoted and d.champion is None and champion(registry) == v1


def test_better_version_is_promoted_and_old_champion_kept_as_previous(registry):
    v1 = register(registry, 0.0121, name="ranking-popularity")
    v2 = register(registry, 0.1055, name="ranking-ease")
    promote_if_better(v1, client=registry.client)
    d = promote_if_better(v2, client=registry.client)
    assert d.promoted and d.champion == v1 and d.candidate_value == pytest.approx(0.1055)
    assert champion(registry) == v2
    prev = registry.client.get_model_version_by_alias("recommender", "previous-champion")
    assert str(prev.version) == v1
    tags = registry.client.get_model_version("recommender", v2).tags
    assert tags["champion.decision"] == "promoted" and tags["champion.compared_with"] == v1


def test_worse_version_is_not_promoted(registry):
    v1 = register(registry, 0.1055, name="ranking-ease")
    v2 = register(registry, 0.0875, name="ranking-bpr")
    promote_if_better(v1, client=registry.client)
    d = promote_if_better(v2, client=registry.client)
    assert not d.promoted and "not better" in d.reason
    assert champion(registry) == v1
    assert registry.client.get_model_version("recommender", v2).tags["champion.decision"] == "rejected"


def test_decide_changes_nothing(registry):
    v1 = register(registry, 0.1)
    d = decide(registry.client, v1, registry_settings())
    assert d.promoted
    assert registry.client.get_registered_model("recommender").aliases == {}
