"""Analyst dashboard: ratings and data quality (US1.5).

Internal tool for the team (persona: Analyst, epic E1), separate from the user
web app in `app/`. It never reads the 32M raw ratings: it reads the small
summary tables made by `python -m src.data.profiling`.

Start it from the repository root with:
    streamlit run dashboard/main.py

This file only builds the side menu and loads the data profile once.
Each page lives in `dashboard/pages/` and reads the profile from
`st.session_state["profile"]`:

    Analysis
      Overview   -> key numbers                                   (task 1)
      Ratings    -> how many ratings for each value               (task 1, AC1)
      Activity   -> ratings per user and per movie                (task 1, AC1)
      Sparsity   -> sparsity before and after the threshold       (task 1, AC1)
    Data
      Quality    -> missing, duplicated and invalid values per table (task 2, AC2)
"""

from pathlib import Path
import sys

# Make `src` importable when Streamlit runs this file directly.
REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import streamlit as st  # noqa: E402

from src.data.profiling import load_profile, load_profiling_settings  # noqa: E402

PAGES_DIR = Path(__file__).resolve().parent / "pages"


@st.cache_data(show_spinner="Loading the data profile...")
def get_profile(profile_dir: str):
    """Read the profile once and keep it in memory while the dashboard is open."""
    return load_profile(profile_dir)


def profile_folder() -> Path:
    """Profile folder from params.yaml (data.profile_dir), relative to the repo root."""
    folder = load_profiling_settings(REPO_ROOT / "params.yaml").profile_dir
    return folder if folder.is_absolute() else REPO_ROOT / folder


st.set_page_config(
    page_title="MovieLens data dashboard",
    page_icon=":material/movie:",
    layout="wide",
    initial_sidebar_state="expanded",
)

# --- Load the profile (shared by every page) --------------------------------
folder = profile_folder()
try:
    tables, summary = get_profile(str(folder))
except FileNotFoundError:
    st.title("MovieLens data dashboard")
    st.error(
        f"The data profile in `{folder.relative_to(REPO_ROOT)}` is missing or out of date.\n\n"
        "Create it again from the repository root with:\n\n"
        "```bash\npython -m src.data.profiling\n```"
    )
    st.stop()

st.session_state["profile"] = {"tables": tables, "summary": summary}

# --- Side menu --------------------------------------------------------------
with st.sidebar:
    st.markdown("### MovieLens data")

pages = {
    "Analysis": [
        st.Page(PAGES_DIR / "overview.py", title="Overview", icon=":material/dashboard:", default=True),
        st.Page(PAGES_DIR / "ratings.py", title="Ratings", icon=":material/star_half:"),
        st.Page(PAGES_DIR / "activity.py", title="Activity", icon=":material/group:"),
        st.Page(PAGES_DIR / "sparsity.py", title="Sparsity", icon=":material/grid_on:"),
    ],
    "Data": [
        st.Page(PAGES_DIR / "quality.py", title="Quality", icon=":material/verified:"),
    ],
}
navigation = st.navigation(pages)

with st.sidebar:
    st.divider()
    st.caption(
        f"Data: `{summary.get('source', '?')}`  \n"
        f"Profile made on {summary['created_at'][:16].replace('T', ' ')} UTC  \n"
        f"Cleaning threshold: k = {summary['min_ratings']}"
    )
    st.caption("Data changed? Run `python -m src.data.profiling` again.")
    st.markdown(
        "<div style='text-align: right; font-size: 0.8rem; opacity: 0.5;'>☾</div>",
        unsafe_allow_html=True,
    )

navigation.run()
