"""Overview page: the key numbers of the dataset at a glance."""

import streamlit as st

profile = st.session_state["profile"]
summary = profile["summary"]
grid = profile["tables"]["threshold_grid"].set_index("k")
k = int(summary["min_ratings"])
before, after = grid.loc[1], grid.loc[k]
view = st.session_state["view"]

st.title("Overview")
st.write("What is in the MovieLens data the team uses.")
st.caption(f"Filters: {st.session_state['filters_label']}")

c1, c2, c3, c4 = st.columns(4)
c1.metric("Ratings", f"{view['n_ratings']:,}")
if view["n_users"] is None:
    c2.metric("Users", "—", help="Not available by genre: the profile does not keep ratings per user and genre.")
else:
    c2.metric("Users", f"{view['n_users']:,}")
c3.metric(
    "Movies rated",
    f"{view['n_movies']:,}",
    help=f"{summary['n_movies_catalog']:,} movies in the catalogue",
)
c4.metric("Mean rating", f"{view['mean_rating']:.2f}", help="Scale 0.5 to 5.0, in half stars")

st.subheader("Key findings (all data)")
st.markdown(
    f"""
- **Very sparse matrix:** only **{summary['density_pct']:.3f}%** of the possible user x movie
  pairs have a rating (sparsity {summary['sparsity_pct']:.3f}%).
- **The threshold removes noise, not data:** with k = {k} we keep
  **{after['pct_ratings_kept']:.2f}%** of the ratings but only **{after['pct_movies_kept']:.1f}%**
  of the movies (the ones with almost no ratings).
- **The clean matrix is denser:** **{after['density_pct'] / before['density_pct']:.1f}x** more filled
  than before the threshold.
"""
)

st.success(
    "Use the menu on the left: **Ratings** (values), **Activity** (per user and per movie) "
    "and **Sparsity** (before and after the threshold). Change **k** or pick **genres** "
    "in the filters to update the charts.",
    icon=":material/info:",
)
