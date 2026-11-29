"""Sparsity page: the user x movie matrix before and after the threshold (US1.5 task 1, AC1)."""

import altair as alt
import streamlit as st

MAIN_COLOR = "#1D9E75"
MUTED_COLOR = "#B4B2A9"

profile = st.session_state["profile"]
summary = profile["summary"]
grid = profile["tables"]["threshold_grid"].set_index("k")
k = int(summary["min_ratings"])
before, after = grid.loc[1], grid.loc[k]

st.title("Sparsity")
st.write(
    f"The cleaning pipeline (US1.3) keeps users and movies with at least **{k}** ratings "
    "(`data.min_ratings` in `params.yaml`). Arrows compare with the data before the threshold (k = 1)."
)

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
st.altair_chart(
    alt.Chart(grid_plot)
    .mark_bar()
    .encode(
        x=alt.X("k_label:N", sort=grid_plot["k_label"].tolist(), title="Minimum ratings per user and movie (k)"),
        y=alt.Y("density_pct:Q", title="Density (% of filled user x movie pairs)"),
        color=alt.condition(alt.datum.k == k, alt.value(MAIN_COLOR), alt.value(MUTED_COLOR)),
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
st.caption(f"Green bar: the threshold the pipeline uses (k = {k}).")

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
