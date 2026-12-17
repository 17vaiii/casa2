"""Self-contained print-friendly report. Bars use a common 0–100% scale."""
from html import escape


def render(folder, report):
    def bar(name, value):
        if value is None:
            return f"<div>{name} · no cases</div>"
        return (f'<div class="bar"><span>{escape(name)}</span>'
                f'<span class="track"><i style="width:{min(value,100):.3f}%"></i></span>'
                f'<b>{value:.2f}%</b></div>')

    def card(row):
        bars = "".join(bar(name, row[key + "_mean_lost_pct"]) for key, name in
                       [("before", "No action"), ("greedy", "Greedy"), ("cold", "Cold optimizer"), ("opt", "Live service")])
        rate = row["opt_pass_rate"]
        passed = f" · {rate:.1%} verified" if rate is not None else ""
        return (f'<article><h3>{row["season"].replace("_"," ").title()}</h3>'
                f'<p>{row["needing_mitigation"]} of {row["events"]} events required intervention{passed}</p>{bars}</article>')

    gnn, theft, link = report["cascade"], report["theft"], report["theft_aware_mitigation"]
    grid_rows = "".join(f"<tr><td>{name}</td><td>{row['buses']}</td><td>{row['lines']}</td>"
                        f"<td>{row['balance_error_mw']:.3g}</td></tr>" for name, row in report["physics"].items())
    html = f"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>CascadeGuard validation</title>
<style>
body{{font:16px/1.5 system-ui;color:#162e40;max-width:880px;margin:4% auto;padding:0 5%}}
h1,h2,h3{{line-height:1.2;margin:1em 0 .4em}} small,a{{color:#096965}} p{{margin:.4em 0 1em}}
article,section{{border-top:1px solid #bfd4d8;padding-bottom:1em;break-inside:avoid}}
.bar{{display:grid;grid-template-columns:8em 1fr 5em;gap:10px;align-items:center;font-variant-numeric:tabular-nums}}
.track,i{{display:block;height:12px;background:#e5eff0}}i{{background:#087d76}}
b,td,th{{text-align:right}}table{{width:100%;border-collapse:collapse}}td,th{{padding:4px;border-bottom:1px solid #dce7e9}}
td:first-child,th:first-child{{text-align:left}} @media print{{*{{print-color-adjust:exact}}}}
</style><body><small>CASCADEGUARD &nbsp; / &nbsp; {'QUICK CHECK' if report['quick'] else 'VALIDATION'} &nbsp; / &nbsp; {report['generated_utc'][:10]} UTC</small>
<h1>Grid resilience and inspection results</h1>
<p>{report['cases']} simulated contingencies · {report['api_controls']} API replays matched · seed {report['seed']}</p>
<h2>Demand lost across events requiring intervention</h2>
<p>Lower is better. Means include unverified proposals. A lower loss alone does not establish a safe recovery.
The live service can reuse cases from its existing library, including previously seen scenarios.</p>
{''.join(card(row) for row in report['mitigation'])}
<section><h2>Hidden demand</h2><p>Of {link['events']} controls replayed on identical synthetic demand at 3× intensity,
{link['aware_plans_verified_on_truth']} theft-aware and {link['scada_plans_verified_on_truth']} meter-only plans passed.
{link['events_needing_mitigation_on_truth']} controls needed intervention. These counts include stable controls.</p></section>
<section><h2>Inspection precision at {theft['fusion']['k']}</h2>
<p>{theft['fusion']['positives']} labeled cases among {theft['fusion']['n']} synthetic test consumers. Higher is better.</p>
{''.join(bar(key.title(),100*m['precision_at_k']) for key,m in theft.items())}
<p>Fusion average precision {theft['fusion']['pr_auc']:.3f}. Field inspection would still be necessary.</p></section>
<section><h2>Cascade prediction</h2><p>{gnn['n']} held-out simulator scenarios. Mean absolute load-loss error
{gnn['load_loss_mae_mw']:.2f} MW. Classification and locating secondary failures are separate tasks.</p>
{bar('Cascade F1',gnn['cascade_f1']*100)}{bar('Secondary F1',gnn['propagated_line_f1']*100)}</section>
<section><h2>Base-case AC checks</h2><p>All listed solutions converged. These are internal power-balance checks, without independent solver or field validation.</p>
<table><tr><th>Network</th><th>Buses</th><th>Lines</th><th>Imbalance (MW)</th></tr>{grid_rows}</table></section>
<p><a href="mitigation_results.csv">Events</a> · <a href="theft_aware_mitigation.csv">Paired replays</a> ·
<a href="inspection_comparison.csv">Inspection metrics</a> · <a href="cascade_evaluation.csv">Cascade metrics</a> ·
<a href="validation_manifest.json">File hashes</a></p></body></html>"""
    (folder / "validation.html").write_text(html, encoding="utf-8")
