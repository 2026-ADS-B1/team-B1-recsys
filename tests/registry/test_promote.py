"""US4.3 Task1 (#203): the promotion and rollback command that moves the champion alias."""
import pytest

from src.registry.promote import (
    PromotionError,
    describe,
    main,
    model_page_url,
    move_champion,
    set_challenger,
)
from tests.registry.test_champion import register


def aliases(registry):
    return {k: str(v) for k, v in registry.client.get_registered_model("recommender").aliases.items()}


def set_alias(registry, alias, version):
    registry.client.set_registered_model_alias("recommender", alias, version)


@pytest.fixture
def three_versions(registry):
    """v1 popularity (champion), v2 EASE, v3 BPR, as after US4.2."""
    v1 = register(registry, 0.0121, name="ranking-popularity")
    v2 = register(registry, 0.1055, name="ranking-ease")
    v3 = register(registry, 0.0875, name="ranking-bpr")
    set_alias(registry, "champion", v1)
    return v1, v2, v3


# ------------------------------------------------------- AC1: promote the challenger
def test_challenger_becomes_champion_and_loses_the_challenger_alias(registry, three_versions):
    v1, v2, _ = three_versions
    set_alias(registry, "challenger", v2)
    result = move_champion(client=registry.client)
    assert (result.previous, result.new, result.how, result.changed) == (v1, v2, "challenger", True)
    assert aliases(registry) == {"champion": v2, "previous-champion": v1}   # no challenger left


def test_set_challenger_then_promote(registry, three_versions):
    _, v2, _ = three_versions
    assert set_challenger(v2, client=registry.client) == v2
    assert aliases(registry)["challenger"] == v2
    move_champion(client=registry.client)
    assert aliases(registry)["champion"] == v2 and "challenger" not in aliases(registry)


def test_no_challenger_stops_and_changes_nothing(registry, three_versions):
    v1, _, _ = three_versions
    with pytest.raises(PromotionError, match="No version of 'recommender' has the alias 'challenger'"):
        move_champion(client=registry.client)
    assert aliases(registry) == {"champion": v1}


# ------------------------------------------- AC2: a given version (go back to a model)
def test_champion_moves_to_the_given_version(registry, three_versions):
    v1, v2, v3 = three_versions
    result = move_champion(v3, client=registry.client)
    assert (result.previous, result.new, result.how) == (v1, v3, "version")
    assert aliases(registry) == {"champion": v3, "previous-champion": v1}


def test_go_back_to_the_previous_model(registry, three_versions):
    v1, v2, _ = three_versions
    move_champion(v2, client=registry.client)            # v1 -> v2
    back = move_champion(v1, client=registry.client)     # rollback v2 -> v1
    assert (back.previous, back.new) == (v2, v1)
    assert aliases(registry) == {"champion": v1, "previous-champion": v2}
    assert back.new_value < back.previous_value          # allowed: it is a person's decision
    assert "WARNING: ndcg_at_10 is lower" in describe(back)


def test_version_that_is_the_challenger_loses_that_alias_too(registry, three_versions):
    _, v2, v3 = three_versions
    set_alias(registry, "challenger", v2)
    move_champion(v2, client=registry.client)
    assert "challenger" not in aliases(registry)
    set_alias(registry, "challenger", v3)                # another challenger is left alone
    move_champion(three_versions[0], client=registry.client)
    assert aliases(registry)["challenger"] == v3


def test_first_champion_when_there_was_none(registry):
    v1 = register(registry, 0.1)
    result = move_champion(v1, client=registry.client)
    assert result.previous is None and result.new == v1 and result.changed
    assert aliases(registry) == {"champion": v1}
    assert "Champion before: none" in describe(result)


def test_already_the_champion_is_a_no_op(registry, three_versions):
    v1, _, _ = three_versions
    result = move_champion(v1, client=registry.client)
    assert not result.changed and aliases(registry) == {"champion": v1}
    assert "already the champion" in describe(result)
    assert "champion.decision" not in registry.client.get_model_version("recommender", v1).tags


# ------------------------------------------------ AC3: a version that does not exist
def test_unknown_version_stops_with_a_message_that_names_it(registry, three_versions):
    v1, _, _ = three_versions
    with pytest.raises(PromotionError) as error:
        move_champion(99, client=registry.client)
    message = str(error.value)
    assert "Version 99 of 'recommender' does not exist" in message
    assert "Existing versions: 1, 2, 3" in message
    assert f"The 'champion' alias was not changed (still version {v1})" in message
    assert aliases(registry) == {"champion": v1}


@pytest.mark.parametrize("bad", ["abc", "2.5", "-1", ""])
def test_a_value_that_is_not_a_version_number_changes_nothing(registry, three_versions, bad):
    with pytest.raises(PromotionError, match="is not a version number"):
        move_champion(bad, client=registry.client)
    assert aliases(registry) == {"champion": three_versions[0]}


def test_unknown_challenger_version_is_refused(registry, three_versions):
    with pytest.raises(PromotionError, match="Version 7 of 'recommender' does not exist"):
        set_challenger(7, client=registry.client)
    assert "challenger" not in aliases(registry)


# ----------------------------------- AC5: previous champion, new champion, MLflow link
def test_model_page_link():
    uri = "https://dagshub.com/e26-kairi/team-B1-recsys.mlflow"
    assert model_page_url(uri, "recommender", "2") == f"{uri}/#/models/recommender/versions/2"
    assert model_page_url(uri + "/", "recommender") == f"{uri}/#/models/recommender"
    assert model_page_url("sqlite:///mlflow.db", "recommender", "2") is None


def test_command_prints_previous_champion_new_champion_and_link(registry, three_versions, monkeypatch, capsys):
    import src.registry.promote as promote

    v1, v2, _ = three_versions
    monkeypatch.setattr(promote, "connect", lambda *a, **k: registry.client)
    monkeypatch.setattr(promote, "_tracking_uri", lambda client: "https://dagshub.com/team/repo.mlflow")
    assert main(["--challenger", v2]) == 0
    assert f"Version {v2} of 'recommender' is now the challenger" in capsys.readouterr().out

    assert main([]) == 0
    out = capsys.readouterr().out
    assert "Promoted the challenger of 'recommender'." in out
    assert f"Champion before: version {v1} (ndcg_at_10 0.0121)" in out
    assert f"Champion now:    version {v2} (ndcg_at_10 0.1055)" in out
    assert f"MLflow:          https://dagshub.com/team/repo.mlflow/#/models/recommender/versions/{v2}" in out
    assert f"To go back:  python -m src.registry.promote --version {v1}" in out

    assert main(["--version", v1]) == 0                   # rollback
    out = capsys.readouterr().out
    assert "Moved the champion alias of 'recommender'." in out
    assert f"Champion before: version {v2}" in out and f"Champion now:    version {v1}" in out


def test_command_fails_clearly_for_an_unknown_version(registry, three_versions, monkeypatch, capsys):
    import src.registry.promote as promote

    monkeypatch.setattr(promote, "connect", lambda *a, **k: registry.client)
    assert main(["--version", "42"]) == 2
    captured = capsys.readouterr()
    assert "Not promoted: Version 42 of 'recommender' does not exist." in captured.err
    assert captured.out == ""
    assert aliases(registry) == {"champion": three_versions[0]}


# ------------------------------------------- the new champion goes to the shared bucket (#44)
def test_promotion_and_rollback_publish_the_new_champion(registry, three_versions, monkeypatch, published):
    import src.registry.promote as promote

    v1, v2, _ = three_versions
    monkeypatch.setattr(promote, "connect", lambda *a, **k: registry.client)
    assert main(["--challenger", v2]) == 0 and published == []
    assert main(["--dry-run"]) == 0 and published == []
    assert main([]) == 0 and published == [v2]
    assert main(["--version", v1]) == 0 and published == [v2, v1]
    assert main(["--version", v1]) == 0 and published == [v2, v1, v1]   # retry
    assert main(["--version", v2, "--no-publish"]) == 0 and published == [v2, v1, v1]


def test_failed_publish_says_how_to_retry(registry, three_versions, monkeypatch, capsys):
    import src.registry.promote as promote

    _, v2, _ = three_versions
    monkeypatch.setattr(promote, "connect", lambda *a, **k: registry.client)

    def fail(version, params_path="params.yaml"):
        raise RuntimeError("no network")

    monkeypatch.setattr(promote, "publish_online", fail)
    assert main(["--version", v2]) == 1
    err = capsys.readouterr().err
    assert "NOT published: no network" in err and f"--version {v2}" in err
    assert aliases(registry)["champion"] == v2


def test_a_local_registry_is_never_copied_to_the_team_bucket(registry, monkeypatch, real_publish):
    monkeypatch.delenv("BUCKET_ENDPOINT_URL")
    monkeypatch.setenv("MLFLOW_TRACKING_URI", registry.uri)
    with pytest.raises(RuntimeError, match="is not the team's"):
        real_publish("1")


# ------------------------------------------------------------------ dry run and audit
def test_dry_run_changes_nothing(registry, three_versions):
    v1, v2, _ = three_versions
    set_alias(registry, "challenger", v2)
    result = move_champion(client=registry.client, dry_run=True)
    assert result.new == v2 and result.changed and result.dry_run
    assert aliases(registry) == {"champion": v1, "challenger": v2}
    assert "DRY RUN: nothing was changed." in describe(result)


def test_the_move_is_written_on_the_versions(registry, three_versions):
    v1, v2, _ = three_versions
    move_champion(v2, client=registry.client)
    new = registry.client.get_model_version("recommender", v2).tags
    assert new["champion.decision"] == "manual" and new["champion.compared_with"] == v1
    assert "champion.checked_at" in new and "champion.moved_by" in new
    assert registry.client.get_model_version("recommender", v1).tags["champion.replaced_by"] == v2
