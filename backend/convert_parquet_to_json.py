#!/usr/bin/env python
"""
Convert parquet files to JSON for frontend static data consumption.
Run from casa2/backend/ directory.
"""

import json
from pathlib import Path
import pandas as pd

SRC = Path("data/processed")
DST = Path("../../public/data")

DST.mkdir(parents=True, exist_ok=True)

conversions = [
    # (source_subpath, destination_filename, orient)
    ("mitigation/mitigation_results.parquet", "mitigation_results.json", "records"),
    ("mitigation/theft_aware_mitigation.parquet", "theft_aware_mitigation.json", "records"),
    ("mitigation/warm_start.parquet", "mitigation_metrics.json", "records"),
    ("theft/feeder_residual_heatmap.parquet", "feeder_residual_heatmap.json", "records"),
    ("theft/ntl_ratio_by_substation.parquet", "ntl_ratio_by_substation.json", "records"),
    ("theft/feeder_balance_summary.parquet", "feeder_balance_summary.json", "records"),
    ("theft/inspection_strategies.parquet", "inspection_strategies.json", "records"),
    ("theft/inspection_leads.json", "inspection_leads.json", "records"),  # already JSON
    ("theft/corridor_section_losses.parquet", "corridor_section_losses.json", "records"),
    ("theft/dt_balance_summary.parquet", "dt_balance_summary.json", "records"),
]

for src_rel, dst_name, orient in conversions:
    src = SRC / src_rel
    dst = DST / dst_name

    if not src.exists():
        print(f"⚠️  Missing: {src}")
        continue

    if src.suffix == ".json":
        # Just copy JSON files
        import shutil
        shutil.copy2(src, dst)
        print(f"✓ Copied JSON: {src.name} → {dst}")
    else:
        df = pd.read_parquet(src)
        # Convert numpy types to native Python types
        df = df.applymap(lambda x: x.item() if hasattr(x, 'item') else x)
        # Handle datetime columns
        for col in df.columns:
            if pd.api.types.is_datetime64_any_dtype(df[col]):
                df[col] = df[col].dt.strftime('%Y-%m-%dT%H:%M:%SZ')
        df.to_json(dst, orient=orient, indent=2)
        print(f"✓ Converted: {src.name} → {dst} ({len(df)} rows)")

# Also copy cascade_ml_metrics.json
src = Path("data/models/cascade_ml_metrics.json")
dst = DST / "cascade_ml_metrics.json"
if src.exists():
    import shutil
    shutil.copy2(src, dst)
    print(f"✓ Copied: {src} → {dst}")

print("\n✅ Conversion complete!")
print(f"Output directory: {DST.resolve()}")