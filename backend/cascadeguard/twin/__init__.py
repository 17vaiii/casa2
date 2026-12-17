"""Simulation-driven digital twin of the Sharavathi-Bengaluru 220 kV corridor.

Two pandapower nets run side by side. ``PhysicalGrid`` (the *truth* net) plays the real corridor;
``TwinModel`` (the *model* net) is the twin and only ever sees :class:`Telemetry` messages.
:class:`CorridorTwin` drives both, one tick at a time. See ``docs/twin.md``.
"""
