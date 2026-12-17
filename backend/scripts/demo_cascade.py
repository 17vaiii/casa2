"""Run from backend with python -m scripts.demo_cascade. No saved data changes."""

from cascadeguard.mitigation.network import Event, build_state
from cascadeguard.mitigation.verifier import mitigate


def main():
    for stressed in (False, True):
        state = build_state("summer")
        # Synthetic maintenance constraint on the parallel circuit, in memory only.
        factor = state.net.res_line.at[1, "loading_percent"] * 1.5 / 100 if stressed else 1.0
        state.net.line.at[1, "max_i_ka"] *= factor
        result = mitigate(state, Event([0], False))
        before, after = result["before"], result["recommendation"]
        print(f"\nCircuit B rating: {factor:.0%} of original")
        for trip in before["trip_sequence"]:
            print(trip)
        print("Secondary trips:", before["cascade"])
        print("Stage:", result["stage"], "Verified:", after["verified"])
        print("Actions:", after["actions"])
        print(f"Total lost MW: {before['total_lost_mw']:.2f} -> {after['total_lost_mw']:.2f}")


if __name__ == "__main__":
    main()
