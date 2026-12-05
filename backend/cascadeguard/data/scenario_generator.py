# OWNER: P2 | NEEDS: P1 | STATUS: ACTIVE
"""Generate labelled corridor cascade scenarios using the main package simulator."""

from __future__ import annotations

import argparse
import itertools
import math
from pathlib import Path

import numpy as np
import pandas as pd
import pandapower as pp

from cascadeguard.data.cascade_sim.simdata.cascade_scenarios import generate_cascade_dataset
from cascadeguard.grid.corridor_model import build_corridor_network
from cascadeguard.grid.loaders import load_grid
from cascadeguard.grid.topology_generator import generate_topology_variants
from cascadeguard.sim.cascade_engine import simulate_cascade


def grid_snapshot(net) -> dict:
    """Capture the intact AC solution using positional bus indices for PyG."""
    pp.runpp(net, numba=False)
    positions = {bus: i for i, bus in enumerate(net.bus.index)}
    return {
        "bus_ids": [str(bus) for bus in net.bus.index],
        "slack_buses": [positions[bus] for bus in net.ext_grid.bus],
        "line_ids": net.line.index.astype(int).tolist(),
        "line_from_bus": net.line.from_bus.map(positions).tolist(),
        "line_to_bus": net.line.to_bus.map(positions).tolist(),
        "pre_bus_vm_pu": net.res_bus.vm_pu.tolist(),
        "pre_bus_p_mw": net.res_bus.p_mw.tolist(),
        "pre_bus_q_mvar": net.res_bus.q_mvar.tolist(),
        "pre_line_r_ohm": (net.line.r_ohm_per_km * net.line.length_km).tolist(),
        "pre_line_x_ohm": (net.line.x_ohm_per_km * net.line.length_km).tolist(),
        "pre_line_loading_pct": net.res_line.loading_percent.tolist(),
    }


def generate_multi_topology(output: str, seed: int = 42, cases_per_order: int = 12) -> pd.DataFrame:
    """Build disjoint training and held-out grids for the P3 ablation."""
    if cases_per_order < 1:
        raise ValueError("cases_per_order must be positive")
    topologies = [(name, None) for name in ("ieee14", "ieee39", "ieee118", "corridor_v0")]
    topologies += [(f"synthetic_{i}", cfg) for i, cfg in enumerate(generate_topology_variants(3, seed))]
    rows = []
    for grid_id, config in topologies:
        rng = np.random.default_rng(seed)
        for scale in (0.9, 1.0, 1.1):
            if config is not None or grid_id == "corridor_v0":
                net = build_corridor_network(config, load_scale=scale)
            else:
                net = load_grid(grid_id)
                net.load[["p_mw", "q_mvar"]] *= scale
            snapshot = grid_snapshot(net)
            stressed_ratings = scale >= 1.0
            if stressed_ratings:
                # Benchmark cases can have placeholder thermal ratings. This explicit
                # stress fixture caps selected ratings relative to intact current.
                headroom = (net.res_line.i_ka * 1.25).clip(lower=0.03)
                net.line["max_i_ka"] = np.minimum(net.line.max_i_ka, headroom)
                snapshot = grid_snapshot(net)
            for order in (1, 2, 3):
                line_ids = snapshot["line_ids"]
                count = math.comb(len(line_ids), order)
                if count <= cases_per_order:
                    candidates = list(itertools.combinations(line_ids, order))
                else:
                    sampled = set()
                    while len(sampled) < cases_per_order:
                        sampled.add(tuple(sorted(rng.choice(line_ids, order, replace=False).tolist())))
                    candidates = sorted(sampled)
                for trips in candidates:
                    result = simulate_cascade(net, initial_trips=list(trips))
                    rows.append({
                        **snapshot,
                        "scenario_id": f"{grid_id}-ls{scale:.2f}-k{order}-" + "-".join(map(str, trips)),
                        "grid_id": grid_id,
                        "held_out": grid_id in {"ieee118", "corridor_v0"},
                        "seed": seed,
                        "season": "post_monsoon",
                        "load_scale": scale,
                        "rating_policy": "intact_current_plus_25_percent_cap" if stressed_ratings else "native",
                        "contingency_k": order,
                        "initial_trips": list(trips),
                        "failed_lines": result.failed_lines,
                        "affected_buses": result.affected_buses,
                        "load_lost_mw": max(0.0, result.load_lost_mw),
                        "cascade_depth": result.cascade_depth,
                        "converged": result.converged,
                    })
        print(f"Generated scenarios for {grid_id}", flush=True)
    frame = pd.DataFrame(rows)
    Path(output).parent.mkdir(parents=True, exist_ok=True)
    frame.to_parquet(output, index=False)
    return frame


def generate_scenarios(
    output: str = "data/processed/cascade_dataset.parquet",
    seasons: list[str] | None = None,
    k_max: int = 2,
    load_scales: list[float] | None = None,
    seed: int = 42,
    backend: str = "ray",
    workers: int = 4,
    ray_address: str | None = None,
):
    """Generate labelled N-k Parquet rows with the repository-local simulator."""
    if backend not in {"sequential", "joblib", "ray"}:
        raise ValueError("backend must be sequential, joblib or ray")
    if workers < 1:
        raise ValueError("workers must be positive")
    return generate_cascade_dataset(
        seasons=seasons,
        k_range=(1, k_max),
        load_scale_points=load_scales,
        seed=seed,
        n_jobs=workers,
        backend=backend,
        output_uri=output,
        ray_address=ray_address,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output")
    parser.add_argument("--multi-topology", action="store_true")
    parser.add_argument("--cases-per-order", type=int, default=12)
    parser.add_argument("--seasons", nargs="+", default=None)
    parser.add_argument("--k-max", type=int, default=2, choices=(1, 2, 3))
    parser.add_argument("--load-scales", nargs="+", type=float, default=None)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--backend", choices=("sequential", "joblib", "ray"), default="ray")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--ray-address", default=None)
    args = parser.parse_args()
    if args.multi_topology:
        output = args.output or "data/processed/multi_topology_scenarios.parquet"
        frame = generate_multi_topology(output, args.seed, args.cases_per_order)
        print(f"Wrote {len(frame)} scenarios to {output}")
        return
    args.output = args.output or "data/processed/cascade_dataset.parquet"
    frame = generate_scenarios(args.output, args.seasons, args.k_max, args.load_scales,
                               args.seed, args.backend, args.workers, args.ray_address)
    attempted = int(frame.attrs.get("scenarios_attempted", len(frame)))
    print(f"Simulated {attempted:,} cascade scenarios; wrote {len(frame):,} labelled rows at {args.output}")


if __name__ == "__main__":
    main()
