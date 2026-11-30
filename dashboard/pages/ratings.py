"""Ratings page: how many ratings there are for each value."""

import altair as alt
import streamlit as st

from src.data.profiling import rating_value_counts

MAIN_COLOR = "#457A6A"

view = st.session_state["view"]

st.title("Ratings")
st.write("How many ratings there are for each value, from 0.5 to 5.0 stars.")
st.caption(f"Filters: {st.session_state['filters_label']}")

if view["n_ratings"] == 0:
    st.warning("No ratings with these filters. Try a smaller k or other genres.", icon=":material/warning:")
    st.stop()

values = rating_value_counts(view["movie_rating_counts"])
values["value"] = values["rating"].map(lambda r: f"{r:.1f}")

st.altair_chart(
    alt.Chart(values)
    .mark_bar(color=MAIN_COLOR)
    .encode(
        x=alt.X("value:N", title="Rating", sort=values["value"].tolist()),
        y=alt.Y("n_ratings:Q", title="Number of ratings"),
        tooltip=[
            alt.Tooltip("value:N", title="Rating"),
            alt.Tooltip("n_ratings:Q", title="Ratings", format=","),
            alt.Tooltip("pct:Q", title="% of all", format=".2f"),
        ],
    )
    .properties(height=360),
    use_container_width=True,
)

top = values.loc[values["n_ratings"].idxmax()]
whole = values[values["rating"] % 1 == 0]["pct"].sum()
c1, c2, c3 = st.columns(3)
c1.metric("Mean rating", f"{view['mean_rating']:.2f}")
c2.metric("Most common value", top["value"], help=f"{top['pct']:.1f}% of all ratings")
c3.metric("Whole-star ratings", f"{whole:.1f}%", help="1.0, 2.0, 3.0, 4.0 or 5.0")

with st.expander("See the numbers"):
    st.dataframe(
        values[["value", "n_ratings", "pct"]].rename(
            columns={"value": "Rating", "n_ratings": "Ratings", "pct": "% of all"}
        ),
        hide_index=True,
        use_container_width=True,
    )
