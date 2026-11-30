"""Data quality page: problems per table and the last cleaning run (US1.5 task 2, AC2).

The counts come from `count_quality_issues` (src/data/validation.py), which
uses the same rules as the checks that stop the cleaning pipeline (US1.3).
"""

import json
from pathlib import Path

import streamlit as st

from src.data.cleaning import load_data_settings
from src.data.validation import quality_summary

REPO_ROOT = Path(__file__).resolve().parents[2]

profile = st.session_state["profile"]
summary = profile["summary"]
issues = profile["tables"]["quality"]

st.title("Data quality")
st.write(
    "Missing values, duplicates and invalid values in each table of the raw data, "
    "counted with the same rules as the checks of the cleaning pipeline (US1.3)."
)

# --- Verdict ---------------------------------------------------------------
n_blocking = int(summary["quality_blocking_problems"])
n_total = int(summary["quality_problems"])
if n_blocking:
    st.error(
        f"**{n_blocking:,} blocking problem(s)**: the cleaning pipeline would stop with this data.",
        icon=":material/error:",
    )
elif n_total:
    st.warning(
        f"**{n_total:,} non-blocking problem(s)**: the pipeline accepts the data, but have a look.",
        icon=":material/warning:",
    )
else:
    st.success("**All checks passed**: no problems found in any table.", icon=":material/check_circle:")

# --- Problems per table (AC2) -----------------------------------------------
st.subheader("Problems per table")
table = quality_summary(issues)
table.insert(
    1, "status", ["✅ OK" if (r.missing + r.duplicates + r.invalid) == 0 else "⚠️ Check" for r in table.itertuples()]
)
st.dataframe(
    table,
    hide_index=True,
    use_container_width=True,
    column_config={
        "table": "Table",
        "status": "Status",
        "rows": st.column_config.NumberColumn("Rows", format="localized"),
        "missing": st.column_config.NumberColumn("Missing values", format="localized"),
        "duplicates": st.column_config.NumberColumn("Duplicates", format="localized"),
        "invalid": st.column_config.NumberColumn("Invalid values", format="localized"),
    },
)

with st.expander("Detail per check: what each rule looks at"):
    detail = issues.copy()
    detail["pct"] = (detail["n_problems"] / detail["n_rows"].where(detail["n_rows"] > 0) * 100).fillna(0)
    detail["blocking"] = detail["blocking"].map({True: "Yes", False: "No"})
    st.dataframe(
        detail[["table", "category", "check", "column", "n_problems", "pct", "blocking"]],
        hide_index=True,
        use_container_width=True,
        column_config={
            "table": "Table",
            "category": "Type",
            "check": "Rule",
            "column": "Column",
            "n_problems": st.column_config.NumberColumn("Problems", format="localized"),
            "pct": st.column_config.NumberColumn("% of rows", format="%.4f"),
            "blocking": st.column_config.TextColumn(
                "Stops the pipeline?", help="Yes: `validate_raw_data` halts the cleaning (US1.3)"
            ),
        },
    )
    st.caption(
        "Valid ratings: 0.5 to 5.0 in half-star steps. "
        "Rules that do not stop the pipeline are shown as information."
    )

# --- Last cleaning run (US1.3) -----------------------------------------------
st.subheader("Last cleaning run")
report_path = Path(load_data_settings(REPO_ROOT / "params.yaml").report_path)
if not report_path.is_absolute():
    report_path = REPO_ROOT / report_path

if not report_path.exists():
    st.info(
        "The cleaning pipeline has not been run yet. Run `python -m src.data.cleaning` "
        "or get the clean data with `dvc pull`.",
        icon=":material/info:",
    )
else:
    report = json.loads(report_path.read_text(encoding="utf-8"))
    f = report["filtering_summary"]
    st.write(
        f"Run on **{report['timestamp'][:16].replace('T', ' ')} UTC** · status **{report['status']}** · "
        f"validation **{report['validation']['status']}** · threshold k = **{report['threshold_k']}**"
    )
    c1, c2, c3 = st.columns(3)
    c1.metric("Ratings kept", f"{f['clean_ratings']:,}", f"-{f['pct_ratings_removed']:.2f}%", delta_color="off")
    c2.metric("Users kept", f"{f['clean_users']:,}", f"-{f['pct_users_removed']:.2f}%", delta_color="off")
    c3.metric("Movies kept", f"{f['clean_movies']:,}", f"-{f['pct_movies_removed']:.2f}%", delta_color="off")
    st.caption(f"From `{report_path.relative_to(REPO_ROOT)}` (versioned with DVC).")
