# OWNER: P1 | STATUS: ACTIVE
"""Weather and renewable variability overlays for transmission stress testing.

Implements P1-9:
  - Generates weather-weighted trip probability multipliers (wind/storm stress)
  - Injects seasonal solar/wind renewable fluctuations into corridor operating points
"""

from __future__ import annotations

import argparse
from pathlib import Path
import random

import pandas as pd
import pandapower as pp


def apply_weather_overlay(
    net: pp.pandapowerNet,
    storm_severity: float = 1.0,
    seed: int = 42,
) -> dict[int, float]:
    """Calculate weather-induced outage probability weights per line.
    
    Returns:
      Mapping from line index to outage failure risk multiplier.
    """
    rng = random.Random(seed)
    weights: dict[int, float] = {}

    for idx in net.line.index:
        length = float(net.line.at[idx, "length_km"])
        # Longer transmission sections face higher storm exposure
        base_risk = 0.01 * (length / 10.0)
        storm_factor = 1.0 + storm_severity * rng.uniform(0.5, 2.0)
        weights[int(idx)] = round(base_risk * storm_factor, 4)

    return weights


def apply_renewable_variations(
    net: pp.pandapowerNet,
    solar_variance_pct: float = 20.0,
    seed: int = 42,
) -> None:
    """Perturb renewable generation and local corridor load based on solar variability."""
    if not 0 <= solar_variance_pct <= 100:
        raise ValueError("solar_variance_pct must be between 0 and 100")
    rng = random.Random(seed)
    for idx in net.load.index:
        factor = 1.0 + rng.uniform(-solar_variance_pct, solar_variance_pct) / 100.0
        net.load.at[idx, "p_mw"] = float(net.load.at[idx, "p_mw"]) * factor

    if "sgen" in net:
        for idx in net.sgen.index:
            factor = 1.0 + rng.uniform(-solar_variance_pct, solar_variance_pct) / 100.0
            net.sgen.loc[idx, ["p_mw", "q_mvar"]] *= factor


def main() -> None:
    from cascadeguard.data.scenario_generator import grid_snapshot
    from cascadeguard.grid.loaders import load_grid

    parser = argparse.ArgumentParser(description=__doc__)
    default_output = Path(__file__).resolve().parents[2] / "data/processed/overlay_scenarios.parquet"
    parser.add_argument("--output", type=Path, default=default_output)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    scenarios = []
    for name, severity, variance in (("reference", 0.0, 0.0), ("moderate", 0.5, 10.0),
                                     ("high", 1.0, 20.0)):
        net = load_grid("ieee14")
        pp.create_sgen(net, bus=net.load.bus.iloc[0], p_mw=8.0, q_mvar=1.0, name="Synthetic solar")
        apply_renewable_variations(net, variance, args.seed)
        weights = apply_weather_overlay(net, severity, args.seed)
        snapshot = grid_snapshot(net)
        scenarios.append({
            **snapshot,
            "grid_id": "ieee14",
            "scenario_id": f"ieee14-overlay-{name}-{args.seed}",
            "seed": args.seed,
            "storm_severity": severity,
            "solar_variance_pct": variance,
            "weather_weights": [weights[i] for i in snapshot["line_ids"]],
            "load_p_mw": net.load.p_mw.tolist(),
            "sgen_p_mw": net.sgen.p_mw.tolist(),
            "sgen_q_mvar": net.sgen.q_mvar.tolist(),
            "converged": bool(net.converged),
        })
    args.output.parent.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(scenarios).to_parquet(args.output, index=False)
    print(f"Wrote {len(scenarios)} solved overlay scenarios to {args.output}")


if __name__ == "__main__":
    main()
