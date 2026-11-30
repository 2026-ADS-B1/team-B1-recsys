"""Sparsity page: the user x movie matrix before and after the threshold."""

import altair as alt
import streamlit as st

MAIN_COLOR = "#457A6A"
MUTED_COLOR = "#B4B2A9"
CHOSEN_COLOR = "#BA7517"  # amber: the k chosen in the filters, if it is not the pipeline k

profile = st.session_state["profile"]
summary = profile["summary"]
grid = profile["tables"]["threshold_grid"].set_index("k")
k = int(summary["min_ratings"])
view = st.session_state["view"]
# The metrics show the k chosen in the filters; with "all data" (k = 1) they show the pipeline k.
shown_k = view["k"] if view["k"] != 1 else k
before, after = grid.loc[1], grid.loc[shown_k]

st.title("Sparsity")
st.write(
    f"The cleaning pipeline keeps users and movies with at least **{k}** ratings "
    "(`data.min_ratings` in `params.yaml`). Arrows compare with the data before the threshold (k = 1)."
)
st.subheader(f"After the threshold k = {shown_k}" + (" (pipeline)" if shown_k == k else " (chosen in the filters)"))
if view["genres"]:
    st.caption("The genre filter does not apply to this page: sparsity is measured on all genres.")

m1, m2, m3, m4 = st.columns(4)
m1.metric("Ratings", f"{after['n_ratings']:,.0f}", f"{after['pct_ratings_kept'] - 100:.2f}%")
m2.metric("Users", f"{after['n_users']:,.0f}", f"{after['pct_users_kept'] - 100:.2f}%")
m3.metric("Movies", f"{after['n_movies']:,.0f}", f"{after['pct_movies_kept'] - 100:.2f}%")
m4.metric(
    "Sparsity",
    f"{after['sparsity_pct']:.3f}%",
    f"{after['sparsity_pct'] - before['sparsity_pct']:.3f} pts",
    delta_color="inverse",  # less sparsity is good -> green
)

st.subheader("Density for each threshold")
grid_plot = grid.reset_index().dropna(subset=["density_pct"])
grid_plot["k_label"] = grid_plot["k"].map(lambda v: "1 (before)" if v == 1 else str(v))
# Bar colour: green for the pipeline k, amber for the k chosen in the filters, gray for the rest
grid_plot["bar"] = grid_plot["k"].map(
    lambda v: "pipeline" if v == k else ("chosen" if v == view["k"] else "other")
)
st.altair_chart(
    alt.Chart(grid_plot)
    .mark_bar()
    .encode(
        x=alt.X("k_label:N", sort=grid_plot["k_label"].tolist(), title="Minimum ratings per user and movie (k)"),
        y=alt.Y("density_pct:Q", title="Density (% of filled user x movie pairs)"),
        color=alt.Color(
            "bar:N",
            scale=alt.Scale(domain=["pipeline", "chosen", "other"], range=[MAIN_COLOR, CHOSEN_COLOR, MUTED_COLOR]),
            legend=None,
        ),
        tooltip=[
            alt.Tooltip("k:Q", title="k"),
            alt.Tooltip("n_ratings:Q", title="Ratings", format=","),
            alt.Tooltip("pct_ratings_kept:Q", title="% ratings kept", format=".2f"),
            alt.Tooltip("density_pct:Q", title="Density %", format=".4f"),
        ],
    )
    .properties(height=320),
    use_container_width=True,
)
st.caption(
    f"Green bar: the threshold the pipeline uses (k = {k})"
    + (f" · amber bar: the k chosen in the filters (k = {view['k']})." if view["k"] not in (1, k) else ".")
)

with st.expander("See the numbers"):
    st.dataframe(
        grid.rename(
            columns={
                "n_ratings": "Ratings",
                "n_users": "Users",
                "n_movies": "Movies",
                "pct_ratings_kept": "% ratings kept",
                "pct_users_kept": "% users kept",
                "pct_movies_kept": "% movies kept",
                "density_pct": "Density %",
                "sparsity_pct": "Sparsity %",
            }
        ),
        use_container_width=True,
    )
