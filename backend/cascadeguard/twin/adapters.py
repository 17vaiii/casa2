"""Convert a solved pandapower net to the snapshot format the cascade GNN was trained on."""

from __future__ import annotations

from typing import Any, Iterable

import numpy as np
import pandapower as pp


def net_to_snapshot(net: pp.pandapowerNet, initial_trips: Iterable[int] = (),
                    scenario_id: str = "twin") -> dict[str, Any]:
    """Field layout of ``cascade_ml.graph_builder.build_graph``.

    Bus powers keep pandapower's sign convention (load positive), as in the training data. The GNN
    has no notion of a line that was already open, so open lines are listed as initial trips with
    zero loading; buses without supply get zeros.
    """
    line = net.line
    position = {bus: i for i, bus in enumerate(net.bus.index)}
    open_lines = line.index[~line.in_service]
    return {
        "scenario_id": scenario_id,
        "bus_ids": [str(b) for b in net.bus.index],
        "slack_buses": [position[b] for b in net.ext_grid.bus],
        "line_ids": line.index.astype(int).tolist(),
        "line_from_bus": line.from_bus.map(position).astype(int).tolist(),
        "line_to_bus": line.to_bus.map(position).astype(int).tolist(),
        "pre_bus_vm_pu": np.nan_to_num(net.res_bus.vm_pu.to_numpy()).tolist(),
        "pre_bus_p_mw": np.nan_to_num(net.res_bus.p_mw.to_numpy()).tolist(),
        "pre_bus_q_mvar": np.nan_to_num(net.res_bus.q_mvar.to_numpy()).tolist(),
        "pre_line_r_ohm": (line.r_ohm_per_km * line.length_km).tolist(),
        "pre_line_x_ohm": (line.x_ohm_per_km * line.length_km).tolist(),
        "pre_line_loading_pct": np.nan_to_num(net.res_line.loading_percent.to_numpy()).tolist(),
        "initial_trips": sorted({int(i) for i in open_lines} | {int(i) for i in initial_trips}),
    }
