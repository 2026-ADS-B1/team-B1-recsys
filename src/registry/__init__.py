"""Model registry and champion selection (Epic 4: US4.1, US4.2).

The team's MLflow Model Registry on DagsHub keeps every trained model as a version of
one registered model (`registry.model_name` in params.yaml, "recommender"). The API
(Epic 6) serves the version with the alias `registry.champion_alias` ("champion").

    src/registry/register.py   US4.1: register each model version with code/data
                               version, scores and a note
    src/registry/champion.py   US4.2: compare a version with the champion on NDCG@10
                               and promote it only if it is better
"""
