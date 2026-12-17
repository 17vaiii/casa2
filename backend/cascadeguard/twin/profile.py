"""Daily load-factor curves (24 hourly values, peak = 1.0) for each season.

The curve is derived from ``data/processed/meter_readings.parquet``: mean metered kWh per hour of
day, divided by the peak hour. Peak-normalising means a factor of 1.0 reproduces the corridor
YAML loads, which is also the evening-peak operating point P5's ``build_state`` uses.

Two limits of that data:

* the meter dataset is itself generated (``cascadeguard.data.meter_generator``), so the shape is
  realistic-looking but not measured;
* it covers January-February plus one day of March. A season only gets its own curve when the data
  has at least ``MIN_DAYS`` days in that season's months; otherwise the all-data curve is used.
  Seasons still differ in level through ``corridor_load_scale`` in ``configs/seasons``.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

from cascadeguard.grid.seasons import load_season_profiles

METER_PATH = Path(__file__).resolve().parents[2] / "data" / "processed" / "meter_readings.parquet"
MIN_DAYS = 14
MINUTES_PER_DAY = 24 * 60

# SYNTHETIC fallback, used only when the meter parquet is missing: a hand-written day with a night
# trough, a morning shoulder and an evening peak. It is not derived from any measurement.
SYNTHETIC_HOURLY = (0.62, 0.59, 0.57, 0.56, 0.58, 0.64, 0.73, 0.81, 0.85, 0.87, 0.88, 0.89,
                    0.88, 0.86, 0.85, 0.86, 0.89, 0.94, 0.99, 1.00, 0.97, 0.89, 0.78, 0.68)


@dataclass(frozen=True)
class DailyProfile:
    season: str
    hourly: tuple[float, ...]
    source: str

    def factor(self, minute: float) -> float:
        """Load factor at a minute of the day; linear between hourly values and periodic."""
        hour = (minute % MINUTES_PER_DAY) / 60.0
        return float(np.interp(hour, np.arange(25), (*self.hourly, self.hourly[0])))


def _hourly_mean(readings: pd.DataFrame) -> tuple[float, ...]:
    by_hour = readings.groupby(readings["timestamp"].dt.hour)["metered_kwh"].mean().reindex(range(24))
    return tuple(float(v) for v in by_hour / by_hour.max())


@lru_cache(maxsize=8)
def daily_profile(season: str, path: Path = METER_PATH) -> DailyProfile:
    seasons = load_season_profiles()
    if season not in seasons:
        raise ValueError(f"season must be one of {sorted(seasons)}")
    if not Path(path).exists():
        return DailyProfile(season, SYNTHETIC_HOURLY, "synthetic fallback curve (meter data missing)")
    readings = pd.read_parquet(path, columns=["timestamp", "metered_kwh", "is_event"])
    readings = readings[~readings["is_event"]]            # theft events distort the metered shape
    # Timestamps carry a UTC label, but the generator treats the hour as local time of day.
    in_season = readings[readings["timestamp"].dt.month.isin(seasons[season].months)]
    days = in_season["timestamp"].dt.date.nunique()
    if days >= MIN_DAYS:
        return DailyProfile(season, _hourly_mean(in_season), f"meter_readings.parquet, {days} days in season")
    days = readings["timestamp"].dt.date.nunique()
    return DailyProfile(season, _hourly_mean(readings),
                        f"meter_readings.parquet, all {days} days (too few days in this season)")
