"""Shared-IP login bursts (100/300/500/1,000 students behind one IP), task 6, 2026-09-29.
Reuses the functions and seed of rate-limit-burst-model.py unchanged; prints the worst 10 s window.
Run: python tasks/reviews/shared-ip-model.py"""
import statistics
src = open(__file__.replace("shared-ip-model.py", "rate-limit-burst-model.py"), encoding="utf8").read()
exec(src.split("SCEN = [")[0])   # functions + seed 20260929 + RUNS, unchanged
rows = []
for n in (100, 300, 500, 1000):
    for spread in (30, 60, 120, 300):
        w = sorted(worst_10s(login_class(n, spread)) for _ in range(RUNS))
        total = statistics.mean(len(login_class(n, spread)) for _ in range(200))
        rows.append((n, spread, statistics.median(w), w[int(RUNS*0.99)], w[-1], total))
print(f"{'students':>8} {'spread s':>8} {'median':>6} {'p99':>5} {'max':>5} {'POSTs/class':>11}  (sign-in+retype+reset POSTs in worst 10 s, {RUNS} runs)")
for r in rows: print(f"{r[0]:8d} {r[1]:8d} {r[2]:6.0f} {r[3]:5d} {r[4]:5d} {r[5]:11.0f}")
