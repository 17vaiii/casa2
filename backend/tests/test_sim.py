from unittest import TestCase

import pandapower as pp

from cascadeguard.grid.corridor_model import build_corridor_network
from cascadeguard.grid.hydro import HydroDispatchState, dispatch_hydro
from cascadeguard.grid.loaders import load_grid, run_power_flow
from cascadeguard.grid.seasons import apply_season, load_season_profiles
from cascadeguard.sim.cascade_engine import simulate_cascade


class SimulationTests(TestCase):
    def test_ieee14_converges(self):
        net = load_grid("ieee14")
        self.assertTrue(run_power_flow(net, numba=False))
        self.assertEqual(len(net.res_bus), 14)
        self.assertTrue(net.res_bus.vm_pu.notna().all())

    def test_corridor_applies_seasonal_load(self):
        net = build_corridor_network()
        self.assertEqual(len(net.bus), 39)
        self.assertEqual(len(net.line), 76)
        original = net.load.p_mw.sum()
        summer = load_season_profiles()["summer"]
        apply_season(net, summer)
        self.assertAlmostEqual(net.load.p_mw.sum(), original * summer.corridor_load_scale)

    def test_cascade_trips_a_second_line_and_terminates(self):
        net = pp.create_empty_network()
        source = pp.create_bus(net, vn_kv=20)
        sink = pp.create_bus(net, vn_kv=20)
        pp.create_ext_grid(net, source)
        for index in range(2):
            pp.create_line_from_parameters(net, source, sink, length_km=1, r_ohm_per_km=0.1,
                                           x_ohm_per_km=0.1, c_nf_per_km=0, max_i_ka=0.04,
                                           name=f"fixture-{index}")
        pp.create_load(net, sink, p_mw=2, q_mvar=0)
        self.assertTrue(run_power_flow(net, numba=False))
        self.assertLess(net.res_line.loading_percent.max(), 100)
        result = simulate_cascade(net, initial_trips=[0], max_iterations=4)
        self.assertEqual(result.failed_lines, [0, 1])
        self.assertEqual([step["reason"] for step in result.line_trip_sequence], ["initial", "overload"])
        self.assertEqual(result.cascade_depth, 1)
        self.assertAlmostEqual(result.load_lost_mw, 2.0)
        self.assertTrue(net.line.in_service.all())

    def test_hydro_dispatch_limits(self):
        cases = [
            (50, HydroDispatchState(), 100, "capacity_min"),
            (800, HydroDispatchState(), 600, "capacity_max"),
            (500, HydroDispatchState(previous_mw=250), 265, "ramp_up"),
            (150, HydroDispatchState(previous_mw=250), 230, "ramp_down"),
            (500, HydroDispatchState(energy_used_mwh=950), 50, "daily_energy_limit"),
        ]
        for target, state, expected, reason in cases:
            with self.subTest(reason=reason):
                result, updated = dispatch_hydro(target, 600, 100, 50, 1000, state, ramp_window_minutes=1)
                self.assertEqual(result.limited_by, reason)
                self.assertAlmostEqual(result.dispatched_mw, expected)
                self.assertAlmostEqual(updated.energy_used_mwh, state.energy_used_mwh + expected)
                self.assertLessEqual(updated.energy_used_mwh, 1000)
