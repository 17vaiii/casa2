# Frozen Simulator Inputs and Datasets

**Frozen Date:** `2026-12-05`  
**Seed:** `42`  
**Scope:** Laptop-scale validation batch (`corridor_v0.1.0` + IEEE test grids + synthetic smart-meter batch) validated against JSON schemas and label distributions before full cloud batch generation.

---

## 1. Corridor Model & Benchmark Grids

| Grid ID | Topology Version | Buses | Lines | Total Load (MW) | Voltage Limits (p.u.) | Observed V (p.u.) | Max Line Loading (%) | Split Role | Source / Labels |
| --- | --- | ---: | ---: | ---: | --- | --- | ---: | --- | --- |
| `corridor_v0` | `corridor_v0.1.0` | 39 | 76 | 360.00 | `[0.90, 1.105]` | `[1.050, 1.1001]` | 32.84 | `primary_train_eval` | `assumed` (illustrative 220 kV Sharavathi-Bengaluru dual-circuit corridor, 10 km tap buses) |
| `ieee14` | `ieee14_v1.0.0` | 14 | 15 | 259.00 | `[0.90, 1.10]` | `[1.010, 1.090]` | 1.51 | `train_eval` | `ieee_standard` (`pandapower.networks.case14`) |
| `ieee39` | `ieee39_v1.0.0` | 39 | 35 | 6254.23 | `[0.90, 1.10]` | `[0.982, 1.064]` | 73.37 | `held_out` | `ieee_standard` (`pandapower.networks.case39`) |
| `ieee118` | `ieee118_v1.0.0` | 118 | 173 | 4242.00 | `[0.90, 1.10]` | `[0.943, 1.050]` | 4.48 | `held_out` | `ieee_standard` (`pandapower.networks.case118`) |

### Modeled Sharavathi Corridor Stations (`corridor_v0.1.0`)

| Station ID | Distance (km) | Role | Metered | Base Load P (MW) | Base Load Q (Mvar) | Shunt Cap (Mvar) | Source |
| --- | ---: | --- | --- | ---: | ---: | ---: | --- |
| `SHARAVATHI` | 0 | `slack_gen` (`vm_pu = 1.05`) | `true` | 0 | 0 | 0 | `assumed` |
| `SHIMOGA` | 110 | `junction` | `true` | 60 | 20 | 20 | `assumed` |
| `SIRA_KBCROSS` | 215 | `junction` | `false` | 40 | 12 | 15 | `assumed` |
| `NELAMANGALA` | 320 | `junction` | `true` | 80 | 25 | 30 | `assumed` |
| `PEENYA` | 361 | `load` (Bengaluru) | `true` | 180 | 60 | 40 | `assumed` |

---

## 2. Seasonal Scenarios & Hydro Limits (`preset_version: 1.0.0`)

| Preset | Months | Reservoir (%) | Min Gen (MW) | Max Gen (MW) | Ramp Rate (MW/min) | Daily Energy Limit (MWh) | Load Scale | Config File |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `monsoon` | `[6,7,8,9,10]` | 85.0 | 200.0 | 900.0 | 15.0 | 18,000 | 0.85 | `backend/configs/seasons/monsoon.yaml` |
| `post_monsoon` | `[11,12,1,2]` | 65.0 | 150.0 | 600.0 | 12.0 | 12,000 | 0.95 | `backend/configs/seasons/post_monsoon.yaml` |
| `summer` | `[3,4,5]` | 35.0 | 100.0 | 350.0 | 8.0 | 6,000 | 1.15 | `backend/configs/seasons/summer.yaml` |

Hydro dispatch (`cascadeguard.grid.hydro.dispatch_hydro`) is verified across all three presets to enforce `ramp_rate_mw_per_min`, `[min_generation_mw, max_generation_mw]`, and `daily_energy_limit_mwh`.

---

## 3. Scenario Dataset

- **Dataset:** `backend/data/processed/cascade_dataset.parquet`
- **Manifest:** `backend/data/processed/cascade_dataset_manifest.json`
- **Schema:** `backend/contracts/scenario_record.schema.json`
- **Contents:** Inputs (`season`, `load_scale`, `contingency_k`, `seed`, pre-contingency bus/line features), relay trips (`initial_trips`, `initial_trip_names`, `failed_lines`, `failed_line_names`, `cascade_depth`), load loss (`load_lost_mw`, `bengaluru_load_lost_mw`, `bengaluru_load_shed_pct`), and solver outcomes (`converged`, `islands`, `blackout`, `bengaluru_blackout`).

---

## 4. Smart-Meter Dataset

- **Dataset:** `backend/data/processed/meter_readings.parquet`
- **Manifest:** `backend/data/processed/meter_dataset_manifest.json`
- **Rules Config:** `backend/configs/theft/theft_injection.yaml`
- **Schema:** `backend/contracts/meter_data.schema.json`
- **Public Dataset Sources (referenced, not committed):**
  1. SGCC Electricity Theft Dataset (State Grid Corporation of China; 42,372 consumers, daily kWh)
  2. Irish CER / ISSDA Smart Metering Trial (30-min residential & SME)
  3. London Low Carbon London Smart Meter Dataset (half-hourly residential)
- **Synthetic Injection & Look-alikes:** 5 theft classes (`meter_bypass`, `meter_stop`, `night_tapping`, `hooking`, `temporary_tampering`) plus 2 legitimate look-alike classes (`holiday_absence`, `rooftop_solar`) with `theft_type="none"` and `is_event=false`.

---

## 5. Evaluation Splits

- **Split Manifest:** `backend/data/processed/split_manifest.json`
- **Cascade Scenarios:** Deterministic consumer/scenario-level `train` (70%), `calibration` (15%), `test` (15%) splits with `held_out_grids: ["ieee39", "ieee118"]`.
- **Smart-Meter Consumers:** Consumer-grouped `train` (70%), `validation` (15%, used as calibration split), `test` (15%) so no `consumer_id` ever crosses splits.
