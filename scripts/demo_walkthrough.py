"""Record the live React walkthrough using an isolated Chromium context."""

import argparse
from contextlib import ExitStack
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import Page, expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def choose_role(page: Page, role: str) -> None:
    page.get_by_label("Workspace role").select_option(role)


def check_role_views(page: Page, base_url: str) -> None:
    page.goto(base_url)
    expect(page.get_by_role("heading", name="Simulation Control Center")).to_be_visible()
    choose_role(page, "Planner")
    expect(page.get_by_label("Contingency order")).to_have_value("2")
    choose_role(page, "Loss Analyst")
    expect(page.get_by_role("link", name="Open inspection leads and fairness")).to_be_visible()
    choose_role(page, "Operator")
    expect(page.get_by_role("button", name="Screen N-1 contingencies")).to_be_visible()
    for path, heading, targets in (
        ("/manage", "Manager Dashboard", {"Operator": "Field Inspection Lead Review",
                                          "Planner": "Corridor Location Overview",
                                          "Loss Analyst": "Field Inspection Lead Review"}),
        ("/loss-theft", "Loss & Theft Analytics", {"Operator": "Ranked Inspection List",
                                                 "Planner": "Feeder-by-Week Unexplained Residual (%)",
                                                 "Loss Analyst": "False-Positive Audit"}),
        ("/results", "Results & Benchmarks", {"Operator": "Remedial Action Performance by Season",
                                             "Planner": "Held-Out Topology Ablation",
                                             "Loss Analyst": "Theft Model Evaluation"}),
    ):
        page.goto(base_url + path)
        expect(page.get_by_role("heading", name=heading)).to_be_visible()
        for role, target in targets.items():
            choose_role(page, role)
            expect(page.locator(".role-focus").get_by_role("heading", name=target, exact=False)).to_be_visible()
        page.reload()
        expect(page.get_by_label("Workspace role")).to_have_value("Loss Analyst")


def simulate(page: Page, season: str, section: str, circuit: str, *, tie=False, theft=False) -> dict:
    page.get_by_label("Operating season").select_option(season)
    page.get_by_label("Trip Section").select_option(section)
    page.get_by_role("radio", name=circuit, exact=True).check()
    page.get_by_role("checkbox", name="Theft-aware mode").set_checked(theft)
    page.get_by_role("checkbox", name="Lose state-grid tie").set_checked(tie)
    with ExitStack() as requests:
        response = requests.enter_context(page.expect_response(
            lambda r: r.url.endswith("/api/mitigate") and r.request.method == "POST"))
        prediction = requests.enter_context(page.expect_response(
            lambda r: r.url.endswith("/api/predict") and r.request.method == "POST")) if not tie else None
        page.get_by_role("button", name="Simulate", exact=True).click()
    result = response.value
    if not result.ok:
        raise RuntimeError(f"Mitigation failed with HTTP {result.status}: {result.text()}")
    expect(page.get_by_role("heading", name="Mitigation Recommendation", exact=False)).to_be_visible()
    expect(page.get_by_role("button", name="Simulate", exact=True)).to_be_enabled(timeout=60_000)
    payload = result.json()
    if prediction is not None and not prediction.value.ok:
        raise RuntimeError(f"Cascade prediction failed with HTTP {prediction.value.status}: {prediction.value.text()}")
    return {
        "season": season, "section": section, "circuit": circuit, "theft_aware": theft, "tie_loss": tie,
        "before_pct": payload["before"]["load_lost_pct"],
        "after_pct": payload["recommendation"]["load_lost_pct"],
        "verified": payload["recommendation"]["verified"],
        "cascade_probability": prediction.value.json()["has_cascade_prob"] if prediction is not None else None,
        "audit_id": payload["audit_id"],
    }


def capture(page: Page, directory: Path, name: str, anchor=None) -> None:
    if anchor is not None:
        anchor.scroll_into_view_if_needed()
    page.screenshot(path=directory / f"{name}.png", animations="disabled")
    page.wait_for_timeout(900)  # Keep the captured panel visible in the recording.


def walkthrough(page: Page, base_url: str, out: Path) -> list[dict]:
    page.goto(base_url)
    expect(page.get_by_role("status").filter(has_text="Backend connected")).to_be_visible(timeout=60_000)
    choose_role(page, "Operator")
    page.get_by_label("Operating season").select_option("monsoon")
    capture(page, out, "01-monsoon-baseline")

    runs = [simulate(page, "post_monsoon", "0", "A")]
    prediction = page.get_by_role("heading", name="GNN Cascade Prediction")
    expect(prediction).to_be_visible(timeout=60_000)
    page.get_by_text("Calibrated line failure probabilities", exact=True).click()
    capture(page, out, "02-calibrated-prediction", prediction)
    preview = page.get_by_role("checkbox", name="Preview verified plan outcome")
    if runs[-1]["verified"]:
        preview.check()
        expect(page.get_by_text("Verified simulator outcome", exact=False)).to_be_visible()
    capture(page, out, "03-mitigation-and-similar-cases", page.get_by_role("heading", name="Similar Cases"))
    expect(page.get_by_text("Backend Incident Brief", exact=True)).to_be_visible()
    page.get_by_text("Citations", exact=True).click()
    capture(page, out, "04-incident-brief", page.get_by_text("Backend Incident Brief", exact=True))
    page.get_by_text("Audit Record", exact=True).click()
    page.get_by_role("button", name="Load audit record").click()
    expect(page.get_by_text("Fingerprint", exact=True)).to_be_visible()
    capture(page, out, "05-simulation-audit", page.get_by_text("Audit Record", exact=True))

    recommendation = page.get_by_role("heading", name="Mitigation Recommendation", exact=False)
    for case, name in (
        (("summer", "0", "none", True, False), "06-summer-tie-loss"),
        (("monsoon", "10", "A", False, False), "07-s10-baseline"),
        (("monsoon", "10", "A", False, True), "08-s10-theft-aware"),
        (("post_monsoon", "0", "A + B (N-2)", False, False), "09-s0-dual-outage"),
    ):
        season, section, circuit, tie, theft = case
        runs.append(simulate(page, season, section, circuit, tie=tie, theft=theft))
        capture(page, out, name, recommendation)

    page.get_by_role("link", name="Loss & Theft Analytics").click()
    choose_role(page, "Loss Analyst")
    expect(page.locator(".js-plotly-plot").first).to_be_visible(timeout=60_000)
    capture(page, out, "10-loss-split-and-heatmap", page.locator("#feeder-residual"))
    page.locator("#inspection-leads").locator("..").locator("tbody button").first.click()
    expect(page.get_by_role("region", name="Lead evidence")).to_be_visible()
    capture(page, out, "11-inspection-evidence", page.get_by_role("region", name="Lead evidence"))
    capture(page, out, "12-fairness", page.locator("#fairness"))

    page.get_by_role("link", name="Results & Benchmarks").click()
    choose_role(page, "Planner")
    expect(page.get_by_text("propagated line f1").first).to_be_visible(timeout=60_000)
    capture(page, out, "13-resilience", page.get_by_role("heading", name="Grid Resilience Evaluation"))
    capture(page, out, "14-ablations-and-theft", page.get_by_role("heading", name="Held-Out Topology Ablation"))

    page.get_by_role("link", name="Manager Dashboard").click()
    choose_role(page, "Loss Analyst")
    page.locator(".metric-card").filter(has=page.get_by_role("heading", name="Field Inspection Lead Review")).locator("tbody button").first.click()
    page.get_by_role("button", name="Acknowledge").click()
    expect(page.get_by_text("Review saved to the audit log.")).to_be_visible(timeout=30_000)
    page.get_by_text("Audit Record", exact=True).click()
    page.get_by_role("button", name="Load audit record").click()
    expect(page.get_by_text("manager_review", exact=True)).to_be_visible()
    capture(page, out, "15-manager-review", page.get_by_text("Audit Record", exact=True))
    return runs


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://localhost:3000")
    parser.add_argument("--output", type=Path, default=ROOT / "docs/p5/demo_media")
    parser.add_argument("--channel", help="Optional installed Chromium channel, e.g. msedge")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    base_url = args.base_url.rstrip("/")
    with sync_playwright() as playwright, TemporaryDirectory() as video_dir:
        browser = playwright.chromium.launch(channel=args.channel)
        validation = browser.new_page(viewport={"width": 1440, "height": 960})
        check_role_views(validation, base_url)
        validation.close()
        context = browser.new_context(viewport={"width": 1440, "height": 960},
                                      record_video_dir=video_dir, record_video_size={"width": 1440, "height": 960})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        runs = walkthrough(page, base_url, args.output)
        video = page.video
        context.close()
        if errors:
            raise RuntimeError(f"Browser errors during walkthrough: {errors}")
        video.save_as(args.output / "demo_walkthrough.webm")
        (args.output / "scenario_results.json").write_text(json.dumps(runs, indent=2) + "\n", encoding="utf-8")
        browser.close()
    print(f"Recorded the walkthrough and screenshots in {args.output}")


if __name__ == "__main__":
    main()
