"""Telemetry: the only thing that ever travels from the truth grid to the twin model.

Analog meters sit at metered substations only (``metered: true`` in the corridor YAML):

* bus voltage, active and reactive injection at each metered bus;
* active and reactive flow at both ends of every line that touches a metered bus.

Assumed to be telemetered as well: the open/closed status of every line and capacitor bank, and
the metered grid-tie import. The 34 tap buses have no meters; the estimator treats them as
zero-injection buses.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

import numpy as np
import pandapower as pp

from cascadeguard.grid.corridor_model import build_corridor_network
from cascadeguard.twin.network import metered_substations

MIN_SIGMA_MW = 0.1                      # a percentage error alone would make near-zero flows exact


@dataclass(frozen=True)
class NoiseModel:
    sigma_v: float = 0.01               # relative standard deviation of voltage meters
    sigma_pq: float = 0.02              # relative standard deviation of P and Q meters
    scale: float = 1.0                  # 0 = exact readings; the declared accuracy stays the same
    dropout: float = 0.0                # probability that one reading is missing in one tick


@dataclass(frozen=True)
class Channel:
    """One meter. ``index`` is also its row in ``net.measurement``."""

    index: int
    kind: str                           # "v", "p" or "q"
    element_type: str                   # "bus" or "line"
    element: int
    side: str | None
    label: str


@dataclass(frozen=True)
class Telemetry:
    values: tuple[float, ...]           # one per channel; NaN = no reading this tick
    std_devs: tuple[float, ...]
    line_in_service: tuple[bool, ...]
    caps_in_service: tuple[bool, ...]
    tie_mw: float
    tie_in_service: bool


def meter_channels(net: pp.pandapowerNet) -> tuple[Channel, ...]:
    """The fixed meter list. It depends on the corridor layout only, not on any results."""
    buses = [int(net["name_to_idx"][name]) for name in metered_substations()]
    names = net.bus.name
    specs = [("v", "bus", b, None, f"{names[b]} voltage") for b in buses]
    specs += [(k, "bus", b, None, f"{names[b]} {k.upper()} injection") for b in buses for k in "pq"]
    touching = net.line.index[net.line.from_bus.isin(buses) | net.line.to_bus.isin(buses)]
    for line in touching:
        a, b = (names[net.line.at[line, f"{side}_bus"]] for side in ("from", "to"))
        circuit = net["line_circuit"][line]
        for side, at in (("from", a), ("to", b)):
            specs += [(k, "line", int(line), side, f"{a}-{b} {circuit}, {k.upper()} at {at}") for k in "pq"]
    return tuple(Channel(i, *spec) for i, spec in enumerate(specs))


@lru_cache(maxsize=1)
def meters() -> tuple[Channel, ...]:
    return meter_channels(build_corridor_network())


def channel_value(net: pp.pandapowerNet, channel: Channel, suffix: str = "") -> float:
    """The quantity a channel measures, from ``res_*`` (or ``res_*_est`` with suffix ``_est``)."""
    if channel.element_type == "line":
        if not net.line.at[channel.element, "in_service"]:
            return float("nan")
        unit = "mw" if channel.kind == "p" else "mvar"
        return float(net["res_line" + suffix].at[channel.element, f"{channel.kind}_{channel.side}_{unit}"])
    bus = channel.element
    if channel.kind == "v":
        return float(net["res_bus" + suffix].at[bus, "vm_pu"])
    if channel.kind == "p":
        return float(net["res_bus" + suffix].at[bus, "p_mw"])
    return bus_q_without_banks(net, bus, suffix)


def bus_q_without_banks(net: pp.pandapowerNet, bus: int, suffix: str = "") -> float:
    """Reactive injection of loads and sources only, in the load-positive convention.

    The estimator models capacitor banks inside the admittance matrix, so an injection meter must
    exclude them, while the bus result includes them. All banks at the bus are subtracted, also
    open ones: pandapower 3.5.6 adds those to ``res_bus_est`` too (``estimation/results.py`` does
    not look at ``in_service``). In ``res_shunt`` an open bank is zero, so this is exact for both.
    """
    banks = net.shunt.index[net.shunt.bus == bus]
    q_banks = np.nansum(net["res_shunt" + suffix].q_mvar.reindex(banks).to_numpy(dtype=float))
    return float(net["res_bus" + suffix].at[bus, "q_mvar"] - q_banks)


def read_meters(net: pp.pandapowerNet, channels: tuple[Channel, ...], noise: NoiseModel,
                rng: np.random.Generator, faults: dict[int, float] | None = None) -> Telemetry:
    """Sample every meter on the truth grid. Called by the engine only.

    ``faults`` maps a channel index to a factor applied to its reading (a miscalibrated meter).
    """
    exact = np.array([channel_value(net, c) for c in channels])
    is_voltage = np.array([c.kind == "v" for c in channels])

    def sigma(reading: np.ndarray) -> np.ndarray:
        return np.where(is_voltage, noise.sigma_v * np.abs(reading),
                        np.maximum(noise.sigma_pq * np.abs(reading), MIN_SIGMA_MW))

    # Draw for every channel every tick, so dropouts and faults do not shift the random stream.
    draws, lost, tie_draw = rng.normal(size=len(channels)), rng.random(len(channels)), rng.normal()
    values = exact + draws * sigma(exact) * noise.scale
    std_devs = sigma(values)                        # what the meter itself would report
    for index, factor in (faults or {}).items():
        values[index] *= factor
    values[lost < noise.dropout] = np.nan
    tie_index = net["tie_sgen_idx"]
    tie = float(net.res_sgen.at[tie_index, "p_mw"]) if net.sgen.at[tie_index, "in_service"] else 0.0
    return Telemetry(
        values=tuple(values.tolist()),
        std_devs=tuple(std_devs.tolist()),
        line_in_service=tuple(net.line.in_service.astype(bool).tolist()),
        caps_in_service=tuple(net.shunt.in_service.astype(bool).tolist()),
        tie_mw=max(0.0, float(np.nan_to_num(tie)) * (1.0 + tie_draw * noise.sigma_pq * noise.scale)),
        tie_in_service=bool(net.sgen.at[tie_index, "in_service"]),
    )


def dead_telemetry(net: pp.pandapowerNet, channels: tuple[Channel, ...]) -> Telemetry:
    """What arrives after a voltage collapse: statuses, but no analog readings."""
    missing = (float("nan"),) * len(channels)
    return Telemetry(missing, missing, tuple(net.line.in_service.astype(bool).tolist()),
                     tuple(net.shunt.in_service.astype(bool).tolist()), 0.0,
                     bool(net.sgen.at[net["tie_sgen_idx"], "in_service"]))
