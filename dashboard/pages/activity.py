"""Activity page: how many ratings per user and per movie (US1.5 task 1, AC1)."""

import altair as alt
import pandas as pd
import streamlit as st

from src.data.profiling import activity_histogram

MAIN_COLOR = "#457A6A"


def histogram_chart(hist: pd.DataFrame, x_title: str, y_title: str) -> alt.Chart:
    """Bar chart of an activity histogram, bars kept in bin order."""
    return (
        alt.Chart(hist)
        .mark_bar(color=MAIN_COLOR)
        .encode(
            x=alt.X("label:N", sort=hist["label"].tolist(), title=x_title),
            y=alt.Y("n_entities:Q", title=y_title),
            tooltip=[
                alt.Tooltip("label:N", title=x_title),
                alt.Tooltip("n_entities:Q", title=y_title, format=","),
            ],
        )
        .properties(height=340)
    )


def activity_metrics(counts: pd.Series) -> None:
    """Median, 95th percentile and maximum, side by side."""
    c1, c2, c3 = st.columns(3)
    c1.metric("Median", f"{counts.median():,.0f}")
    c2.metric("95th percentile", f"{counts.quantile(0.95):,.0f}")
    c3.metric("Maximum", f"{counts.max():,}")


profile = st.session_state["profile"]
tables = profile["tables"]

st.title("Activity")
st.write(
    "Bars grow exponentially because of the long tail: most users and movies have a few "
    "ratings, a few have thousands."
)

tab_users, tab_movies = st.tabs(["Per user", "Per movie"])

with tab_users:
    user_counts = tables["user_activity"]["n_ratings"]
    st.altair_chart(
        histogram_chart(activity_histogram(user_counts), "Ratings per user", "Users"),
        use_container_width=True,
    )
    activity_metrics(user_counts)

with tab_movies:
    movies = tables["movie_activity"]
    movie_counts = movies["n_ratings"]
    st.altair_chart(
        histogram_chart(activity_histogram(movie_counts), "Ratings per movie", "Movies"),
        use_container_width=True,
    )
    activity_metrics(movie_counts)

    st.subheader("Most rated movies")
    top10 = movies.nlargest(10, "n_ratings")[["title", "genres", "n_ratings", "mean_rating"]]
    st.dataframe(
        top10.rename(
            columns={"title": "Title", "genres": "Genres", "n_ratings": "Ratings", "mean_rating": "Mean"}
        ),
        hide_index=True,
        use_container_width=True,
    )
