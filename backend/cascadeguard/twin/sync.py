"""Is the twin still in sync with the corridor? Residuals, chi-square test, bad-data removal.

pandapower's ``chi2_analysis`` repeats the whole estimation, which would double the cost of every
tick. The same statistic is therefore evaluated on the estimate that already exists, and
``chi2_analysis`` itself is called to confirm whenever that statistic trips. Both use the same
number of degrees of freedom: meters plus virtual zero-injection measurements minus states.

The installed ``chi2_analysis`` and ``remove_bad_data`` ignore the zero-injection option of
``estimate`` (they pass another argument in its position), so the taps' P = 0 and Q = 0 are
handed to them as explicit measurement rows.
"""

from __future__ import annotations

from dataclasses import dataclass
import logging
from typing import Collection

import numpy as np
import pandapower as pp
from pandapower.estimation import chi2_analysis, remove_bad_data
import pandas as pd
from scipy.stats import chi2

from cascadeguard.twin.estimator import VIRTUAL_INDEX, TwinModel
from cascadeguard.twin.measurements import channel_value

log = logging.getLogger(__name__)
CRITICAL = 1e-10                        # residual variance below this: an error there cannot show


@dataclass(frozen=True)
class SyncCheck:
    """``index`` refers to rows of ``net.measurement``; taps start at ``VIRTUAL_INDEX``."""

    index: np.ndarray
    residual: np.ndarray                # measured minus estimated, in pu, MW or Mvar
    normalised: np.ndarray              # absolute, in standard deviations
    chi2: float
    dof: int
    threshold: float

    @property
    def drifting(self) -> bool:
        return self.chi2 > self.threshold


def check_sync(model: TwinModel, prob_false: float, removed: Collection[int] = ()) -> SyncCheck:
    """Score the current estimate in ``model.net`` against the measurements it was based on."""
    net = model.net
    live = net.bus.in_service.to_numpy()
    real = net.measurement[net.measurement.index < VIRTUAL_INDEX]
    virtual = _live_virtual_rows(model)
    virtual = virtual[~virtual.index.isin(list(removed))]
    fitted = [channel_value(net, model.channels[i], "_est") for i in real.index]
    fitted += [net.res_bus_est.at[e, f"{k}_{'mw' if k == 'p' else 'mvar'}"]
               for k, e in zip(virtual.measurement_type, virtual.element)]
    rows = pd.concat([real, virtual])
    sigma = rows.std_dev.to_numpy(dtype=float)
    residual = rows.value.to_numpy(dtype=float) - np.array(fitted, dtype=float)
    weighted = residual / sigma

    # Residual covariance is R - H (H' R^-1 H)^-1 H'. With the weighted Jacobian factored as QR its
    # normalised diagonal is 1 - |q_i|^2, which avoids inverting the ill-conditioned gain matrix.
    q, _ = np.linalg.qr(_jacobian(net, rows, live) / sigma[:, None])
    variance = 1.0 - np.sum(q**2, axis=1)
    normalised = np.where(variance > CRITICAL, np.abs(weighted) / np.sqrt(np.maximum(variance, CRITICAL)), 0.0)
    dof = len(rows) - (2 * int(live.sum()) - 1)
    return SyncCheck(rows.index.to_numpy(), residual, normalised, float(weighted @ weighted), dof,
                     float(chi2.ppf(1.0 - prob_false, dof)) if dof > 0 else float("inf"))


def confirm_and_clean(model: TwinModel, prob_false: float) -> tuple[bool, list[int]]:
    """Run pandapower's test and, if it agrees, its largest-normalised-residual removal.

    Returns whether bad data was confirmed and which measurement rows were removed. On success the
    estimate in ``model.net`` is the one without the removed rows.
    """
    net = model.net
    before = pd.concat([net.measurement, _live_virtual_rows(model)])
    estimate_tables = ("res_bus_est", "res_line_est", "res_shunt_est")
    backup = {name: net[name].copy() for name in estimate_tables}
    try:
        with pd.option_context("mode.chained_assignment", None):
            net.measurement = before.copy()
            if not chi2_analysis(net, init="results", chi2_prob_false=prob_false):
                return False, []
            net.measurement = before.copy()
            if remove_bad_data(net, init="results"):
                return True, sorted(set(before.index) - set(net.measurement.index))
    except Exception:                               # e.g. removal made the state unobservable
        log.exception("bad-data removal failed")
    net.measurement = before[before.index < VIRTUAL_INDEX]
    for name, table in backup.items():
        net[name] = table
    return True, []


def _live_virtual_rows(model: TwinModel) -> pd.DataFrame:
    rows = model.virtual_rows
    return rows[model.net.bus.in_service.to_numpy()[rows.element.to_numpy(dtype=int)]]


def _jacobian(net: pp.pandapowerNet, rows: pd.DataFrame, live: np.ndarray) -> np.ndarray:
    """d(measurement)/d(angle, magnitude) at the estimated state, columns for energised buses only."""
    n, line = len(net.bus), net.line
    f, t = line.from_bus.to_numpy(), line.to_bus.to_numpy()
    base = net.bus.vn_kv.to_numpy()[f] ** 2 / net.sn_mva
    z = (line.r_ohm_per_km + 1j * line.x_ohm_per_km).to_numpy() * line.length_km.to_numpy() / base
    charging = 2j * np.pi * net.f_hz * line.c_nf_per_km.to_numpy() * 1e-9 * line.length_km.to_numpy() * base
    on = line.in_service.to_numpy() & live[f] & live[t]
    series, half = np.where(on, 1.0 / z, 0.0), np.where(on, charging / 2.0, 0.0)
    k = np.arange(len(line))
    y_from, y_to, y_bus = (np.zeros(shape, dtype=complex) for shape in ((len(k), n), (len(k), n), (n, n)))
    y_from[k, f], y_from[k, t] = series + half, -series
    y_to[k, t], y_to[k, f] = series + half, -series
    np.add.at(y_bus, f, y_from)
    np.add.at(y_bus, t, y_to)
    banks = net.shunt[net.shunt.in_service]
    np.add.at(y_bus, (banks.bus.to_numpy(), banks.bus.to_numpy()),
              (banks.p_mw - 1j * banks.q_mvar).to_numpy() / net.sn_mva)

    vm = np.where(live, net.res_bus_est.vm_pu.to_numpy(), 0.0)
    v = vm * np.exp(1j * np.deg2rad(np.where(live, net.res_bus_est.va_degree.to_numpy(), 0.0)))
    unit = np.where(live, v / np.where(live, vm, 1.0), 0.0)

    def derivative(y: np.ndarray, at: np.ndarray) -> np.ndarray:
        """Of S = V[at] * conj(y V) with respect to all angles, then all magnitudes."""
        at_bus = np.zeros((len(at), n))
        at_bus[np.arange(len(at)), at] = 1.0
        current = np.conj(y @ v)[:, None]
        d_angle = 1j * (current * at_bus * v - v[at][:, None] * np.conj(y * v))
        d_magnitude = current * at_bus * unit + v[at][:, None] * np.conj(y * unit)
        return np.hstack([d_angle, d_magnitude])

    tables = {("bus", None): derivative(y_bus, np.arange(n)), ("line", "from"): derivative(y_from, f),
              ("line", "to"): derivative(y_to, t)}
    voltage = np.hstack([np.zeros((n, n)), np.eye(n)])
    out = np.empty((len(rows), 2 * n))
    for i, (kind, element_type, element, side) in enumerate(
            zip(rows.measurement_type, rows.element_type, rows.element, rows.side)):
        if kind == "v":
            out[i] = voltage[element]
        else:
            row = tables[(element_type, side if element_type == "line" else None)][element]
            out[i] = row.real if kind == "p" else row.imag
    slack = int(net.ext_grid.bus.iloc[0])
    return out[:, np.concatenate([live & (np.arange(n) != slack), live])]
