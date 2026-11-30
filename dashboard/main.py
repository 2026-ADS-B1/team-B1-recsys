"""Analyst dashboard: ratings and data quality.

Internal tool for the team, separate from the user
web app in `app/`. It never reads the 32M raw ratings: it reads the small
summary tables made by `python -m src.data.profiling`.

Start it from the repository root with:
    streamlit run dashboard/main.py

This file only builds the side menu and loads the data profile once.
Each page lives in `dashboard/pages/` and reads the profile from
`st.session_state["profile"]`:

    Analysis
      Overview   -> key numbers
      Ratings    -> how many ratings for each value
      Activity   -> ratings per user and per movie
      Sparsity   -> sparsity before and after the threshold
    Data
      Quality    -> missing, duplicated and invalid values per table

Sidebar filters: minimum ratings k and genres. The filtered data
is in `st.session_state["view"]` (see `filtered_view` in src/data/profiling.py).
"""

from pathlib import Path
import sys

# Make `src` importable when Streamlit runs this file directly.
REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import streamlit as st  # noqa: E402
import yaml  # noqa: E402

from src.data.profiling import (  # noqa: E402
    filtered_view,
    genre_list,
    load_profile,
    load_profiling_settings,
)

PAGES_DIR = Path(__file__).resolve().parent / "pages"


@st.cache_data(show_spinner="Loading the data profile...")
def get_profile(profile_dir: str):
    """Read the profile once and keep it in memory while the dashboard is open."""
    return load_profile(profile_dir)


@st.cache_data(show_spinner=False)
def get_view(profile_dir: str, k: int, genres: tuple):
    """Data for the chosen filters, cached per combination (switching back is instant)."""
    tables, _ = get_profile(profile_dir)
    return filtered_view(tables, k, list(genres))


def dvc_version(folder: Path) -> str | None:
    """Short DVC hash of the profile (from data/profile.dvc), or None if not versioned yet."""
    pointer = folder.with_name(folder.name + ".dvc")
    if not pointer.exists():
        return None
    outs = (yaml.safe_load(pointer.read_text(encoding="utf-8")) or {}).get("outs") or [{}]
    md5 = str(outs[0].get("md5", ""))
    return md5.split(".")[0][:8] or None


def reset_filters() -> None:
    st.session_state["f_k"] = 1
    st.session_state["f_genres"] = []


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
        "Get the versioned profile with `dvc pull`, or create it from the raw data with:\n\n"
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

# --- Filters ------------------------------------------------------------------
pipeline_k = int(summary["min_ratings"])


def k_label(v: int) -> str:
    if v == 1:
        return "1 (all data)"
    return f"{v} (pipeline)" if v == pipeline_k else str(v)


# Start values (and back to "all data" if k is not in a new profile)
if st.session_state.get("f_k") not in summary["thresholds"]:
    st.session_state["f_k"] = 1
st.session_state.setdefault("f_genres", [])

with st.sidebar:
    st.markdown("**Filters**")
    k = st.select_slider(
        "Minimum ratings per user and movie (k)",
        options=summary["thresholds"],
        format_func=k_label,
        key="f_k",
        help=f"Same filter as the cleaning pipeline, which uses k = {pipeline_k} (`data.min_ratings`).",
    )
    genres = st.multiselect(
        "Genres",
        genre_list(tables["movies"]),
        key="f_genres",
        placeholder="All genres",
        help="Movies with at least one of the chosen genres.",
    )
    st.button("Reset filters", on_click=reset_filters, use_container_width=True)

st.session_state["view"] = get_view(str(folder), int(k), tuple(sorted(genres)))
st.session_state["filters_label"] = f"k ≥ {k}" + (f" · {', '.join(sorted(genres))}" if genres else " · all genres")

# --- Footer: which data is shown ---------------------------------------------------
version = dvc_version(folder)
with st.sidebar:
    st.divider()
    st.caption(
        f"Data: `{summary.get('source', '?')}`  \n"
        f"Profile made on {summary['created_at'][:16].replace('T', ' ')} UTC  \n"
        + (f"DVC version: `{version}`" if version else "Not versioned with DVC yet")
    )
    st.caption("Data changed? Run `python -m src.data.profiling --dvc` and `dvc push`.")
    st.markdown(
        "<div style='text-align: right; font-size: 0.8rem; opacity: 0.5;'>☾</div>",
        unsafe_allow_html=True,
    )

navigation.run()
