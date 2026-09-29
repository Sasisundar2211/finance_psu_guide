"""Monte Carlo model of auth POST bursts from one shared public IP (coaching centre).

Counts POSTs that the proposed WAF rule would see (sign-in/email, sign-up/email,
send-verification-email, request-password-reset, reset-password) in the worst
sliding 10 s window, per scenario, over many simulated class starts.
"""
import random, statistics, sys

random.seed(20260929)
RUNS = 2000


def worst_10s(times):
    times.sort()
    best, j = 0, 0
    for i, t in enumerate(times):
        while t - times[j] >= 10.0:
            j += 1
        best = max(best, i - j + 1)
    return best


def reaction(spread):
    """Seconds after 'log in now' at which a student submits. Front-loaded:
    lognormal, median = spread/4, long tail up to ~spread."""
    return min(random.lognormvariate(0, 0.9) * spread / 4, spread * 1.5)


def login_class(n, spread, typo=0.15, second_typo=0.25, forgot=0.03):
    ts = []
    for _ in range(n):
        t = reaction(spread)
        ts.append(t)  # sign-in
        if random.random() < typo:  # wrong password, retries after reading error
            t += random.uniform(4, 15)
            ts.append(t)
            if random.random() < second_typo:
                t += random.uniform(4, 15)
                ts.append(t)
        if random.random() < forgot:  # gives up, requests a reset
            ts.append(t + random.uniform(5, 20))
    return ts


def signup_class(n, spread, resend=0.10):
    ts = []
    for _ in range(n):
        t = reaction(spread)
        ts.append(t)  # sign-up/email (Neon Auth sends the verification mail itself)
        if random.random() < resend:  # "didn't get the email" -> resend
            ts.append(t + random.uniform(30, 90))
        ts.append(t + random.uniform(40, 180))  # sign-in after verifying
    return ts


def naive_retry(ts, blocked_fraction=0.5):
    """Students who got an error hammer the button 2 more times within 3 s."""
    extra = []
    for t in random.sample(ts, int(len(ts) * blocked_fraction)):
        extra += [t + random.uniform(0.5, 1.5), t + random.uniform(1.5, 3)]
    return ts + extra


SCEN = [
    ("login, 100 students, 60 s spread", lambda: login_class(100, 60)),
    ("login, 150 students, 60 s spread", lambda: login_class(150, 60)),
    ("login, 300 students, 60 s spread", lambda: login_class(300, 60)),
    ("login, 300 students, 30 s spread (strict teacher)", lambda: login_class(300, 30)),
    ("first-day sign-up, 150 students, 120 s", lambda: signup_class(150, 120)),
    ("first-day sign-up, 300 students, 120 s", lambda: signup_class(300, 120)),
    ("login 300/30 s + naive button-mashing", lambda: naive_retry(login_class(300, 30))),
]

print(f"{'scenario':52} {'median':>6} {'p99':>5} {'max':>5}  (POSTs in worst 10 s window, {RUNS} runs)")
for name, gen in SCEN:
    w = sorted(worst_10s(gen()) for _ in range(RUNS))
    print(f"{name:52} {statistics.median(w):6.0f} {w[int(RUNS*0.99)]:5d} {w[-1]:5d}")
