"""Export backend research artifacts used by the React fallback views."""

from pathlib import Path
import shutil

import pandas as pd

BACKEND = Path(__file__).resolve().parent
SRC = BACKEND / "data/processed"
DST = BACKEND.parent / "public/data"

PARQUET = {
    "mitigation/mitigation_results": "mitigation_results",
    "mitigation/theft_aware_mitigation": "theft_aware_mitigation",
    "mitigation/warm_start": "warm_start",
    "theft/feeder_residual_heatmap": "feeder_residual_heatmap",
    "theft/ntl_ratio_by_substation": "ntl_ratio_by_substation",
    "theft/feeder_balance_summary": "feeder_balance_summary",
    "theft/inspection_strategies": "inspection_strategies",
    "theft/corridor_section_losses": "corridor_section_losses",
    "theft/dt_balance_summary": "dt_balance_summary",
    "theft/t8_ht_tapping_cases": "t8_ht_tapping_cases",
    "overlay_scenarios": "overlay_scenarios",
}

JSON_FILES = {
    "processed/theft/inspection_leads": "inspection_leads",
    "models/cascade_ml_metrics": "cascade_ml_metrics",
    "models/mitigation/mitigation_metrics": "mitigation_metrics",
    "models/theft/theft_metrics": "theft_metrics",
    "processed/generalisation_ablation": "generalisation_ablation",
    "processed/screening_nk_verified": "screening_nk_verified",
    "processed/explanation_case": "explanation_case",
    "processed/vulnerability_report": "vulnerability_report",
}


def main() -> None:
    DST.mkdir(parents=True, exist_ok=True)
    for source, destination in PARQUET.items():
        frame = pd.read_parquet(SRC / f"{source}.parquet")
        frame.to_json(DST / f"{destination}.json", orient="records", date_format="iso", indent=2)
        print(f"Exported {destination} ({len(frame)} rows)")
    for source, destination in JSON_FILES.items():
        shutil.copyfile(BACKEND / "data" / f"{source}.json", DST / f"{destination}.json")
        print(f"Synced {destination}")


if __name__ == "__main__":
    main()
