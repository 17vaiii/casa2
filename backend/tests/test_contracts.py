import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from jsonschema import Draft202012Validator, FormatChecker
import pandas as pd

from cascadeguard.data.meter_generator import generate_meter_data
from cascadeguard.data.scenario_generator import generate_scenarios

ROOT = Path(__file__).resolve().parents[1]


def validator(name):
    schema = json.loads((ROOT / "contracts" / f"{name}.schema.json").read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, format_checker=FormatChecker())


def records_from_parquet(path):
    data = pd.read_parquet(path)
    sample = data.sample(min(32, len(data)), random_state=42)
    return json.loads(sample.to_json(orient="records", date_format="iso"))


class ContractTests(TestCase):
    def test_grid_snapshot_contract(self):
        valid = {
            "buses": [{"id": 0}, {"id": 1}], "lines": [{"id": 0, "from_bus": 0, "to_bus": 1}],
            "generators": [{"bus": 0, "p_mw": 5}], "loads": [{"bus": 1, "p_mw": 5}],
            "line_status": [True], "loading": [102.0], "season": "summer", "renewable_share": 0.4,
        }
        contract = validator("grid_snapshot")
        contract.validate(valid)
        self.assertFalse(contract.is_valid({**valid, "renewable_share": 1.2}))
        self.assertFalse(contract.is_valid({**valid, "line_status": ["true"]}))

    def test_cascade_parquet_records(self):
        with TemporaryDirectory() as folder:
            path = ROOT / "data/processed/cascade_dataset.parquet"
            if not path.exists():
                path = Path(folder) / path.name
                generate_scenarios(str(path), seasons=["monsoon"], k_max=1,
                                   load_scales=[1.0], backend="sequential")
            records = records_from_parquet(path)
        self.assertTrue(records)
        contract = validator("scenario_record")
        for row in records:
            with self.subTest(scenario=row.get("scenario_id")):
                contract.validate(row)
                self.assertTrue(set(row["initial_trips"]).issubset(row["failed_lines"]))

    def test_meter_parquet_records(self):
        with TemporaryDirectory() as folder:
            path = ROOT / "data/processed/meter_readings.parquet"
            if not path.exists():
                path = Path(folder) / path.name
                generate_meter_data(path, consumers=20, days=5)
            records = records_from_parquet(path)
        self.assertTrue(records)
        contract = validator("meter_data")
        for row in records:
            with self.subTest(consumer=row.get("consumer_id")):
                contract.validate(row)
        self.assertFalse(contract.is_valid({**records[0], "metered_kwh": -1}))
