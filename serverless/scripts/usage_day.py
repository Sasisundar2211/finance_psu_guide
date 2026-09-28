"""Whole-day Workers/R2 usage against the Free limits (N5; findings U1/U2). READ-ONLY.

    npx wrangler whoami            # refreshes the wrangler OAuth token first
    python serverless/scripts/usage_day.py [--end 2026-09-29T21:00:00Z] [--hours 24] [--json out.json]

Cloudflare GraphQL analytics for the account (token read from the wrangler login, never printed):
Pages Functions requests / errors / CPU quantiles per hour and per script (preview vs production), R2
operations by class and storage. Protected PDFs are streamed by the Worker, so every PDF open is one
Functions request + one R2 Class B read; this is what the report measures against the quotas.
"""
import argparse
import datetime as dt
import json
import os
import re
import urllib.request

ACCOUNT = "aca9188f85e215996f476f76804b3a67"
FREE = {"requests_day": 100_000, "cpu_ms": 10, "class_a_month": 1_000_000, "class_b_month": 10_000_000,
        "storage_bytes": 10 * 1024**3}
CLASS_B = {"GetObject", "HeadObject", "HeadBucket", "UsageSummary", "GetBucketEncryption", "GetBucketLocation",
           "GetBucketCors", "GetBucketLifecycleConfiguration"}  # everything else counted as Class A (conservative)


def token():
    cfg = open(os.path.join(os.environ["APPDATA"], "xdg.config", ".wrangler", "config", "default.toml")).read()
    return re.search(r'oauth_token\s*=\s*"([^"]+)"', cfg).group(1)


def gql(query, variables):
    req = urllib.request.Request("https://api.cloudflare.com/client/v4/graphql",
                                 json.dumps({"query": query, "variables": variables}).encode(),
                                 {"Authorization": "Bearer " + token(), "Content-Type": "application/json",
                                  "User-Agent": "psu-usage/1"})
    out = json.load(urllib.request.urlopen(req))
    if out.get("errors"):
        raise SystemExit(f"GraphQL errors: {out['errors']}")
    return out["data"]["viewer"]["accounts"][0]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--end", help="window end, UTC ISO (default: now)")
    ap.add_argument("--hours", type=int, default=24)
    ap.add_argument("--json", help="also write the raw numbers here")
    a = ap.parse_args()
    end = dt.datetime.fromisoformat(a.end.replace("Z", "+00:00")) if a.end else dt.datetime.now(dt.timezone.utc)
    start = end - dt.timedelta(hours=a.hours)
    v = {"a": ACCOUNT, "s": start.strftime("%Y-%m-%dT%H:%M:%SZ"), "e": end.strftime("%Y-%m-%dT%H:%M:%SZ")}
    q = """query($a:String!,$s:Time!,$e:Time!){viewer{accounts(filter:{accountTag:$a}){
      total: pagesFunctionsInvocationsAdaptiveGroups(limit:100, filter:{datetime_geq:$s, datetime_leq:$e}){
        sum{requests errors} quantiles{cpuTimeP50 cpuTimeP90 cpuTimeP99 cpuTimeP999} dimensions{scriptName}}
      hourly: pagesFunctionsInvocationsAdaptiveGroups(limit:200, filter:{datetime_geq:$s, datetime_leq:$e},
        orderBy:[datetimeHour_ASC]){sum{requests errors} quantiles{cpuTimeP50 cpuTimeP99} dimensions{datetimeHour}}
      r2ops: r2OperationsAdaptiveGroups(limit:200, filter:{datetime_geq:$s, datetime_leq:$e}){
        sum{requests} dimensions{actionType bucketName}}
      r2size: r2StorageAdaptiveGroups(limit:20, filter:{datetime_geq:$s, datetime_leq:$e}){
        max{objectCount payloadSize} dimensions{bucketName}}}}}"""
    d = gql(q, v)
    ms = lambda us: round(us / 1000, 2)
    print(f"window {v['s']} → {v['e']} ({a.hours} h)\n")
    print("Pages Functions by script (preview vs production):")
    total_req = 0
    for g in d["total"]:
        qt, s = g["quantiles"], g["sum"]
        total_req += s["requests"]
        print(f"  {g['dimensions']['scriptName']}: requests {s['requests']} errors {s['errors']} | CPU ms p50 "
              f"{ms(qt['cpuTimeP50'])} p90 {ms(qt['cpuTimeP90'])} p99 {ms(qt['cpuTimeP99'])} p99.9 {ms(qt['cpuTimeP999'])}")
    per_day = total_req * 24 / a.hours
    print(f"  total {total_req} requests = {per_day:.0f}/day = {100 * per_day / FREE['requests_day']:.2f} % of the Free "
          f"{FREE['requests_day']:,}/day; CPU limit {FREE['cpu_ms']} ms per invocation")
    busy = [h for h in d["hourly"] if h["sum"]["requests"]]
    print(f"\nHours with traffic: {len(busy)} of {a.hours}")
    for h in busy:
        print(f"  {h['dimensions']['datetimeHour']}: {h['sum']['requests']:>5} req, errors {h['sum']['errors']}, "
              f"CPU p50 {ms(h['quantiles']['cpuTimeP50'])} p99 {ms(h['quantiles']['cpuTimeP99'])} ms")
    a_ops = sum(o["sum"]["requests"] for o in d["r2ops"] if o["dimensions"]["actionType"] not in CLASS_B)
    b_ops = sum(o["sum"]["requests"] for o in d["r2ops"] if o["dimensions"]["actionType"] in CLASS_B)
    month = 30 * 24 / a.hours
    print(f"\nR2 operations: Class A {a_ops} (≈{a_ops * month:.0f}/month = {100 * a_ops * month / FREE['class_a_month']:.3f} %), "
          f"Class B {b_ops} (≈{b_ops * month:.0f}/month = {100 * b_ops * month / FREE['class_b_month']:.3f} %)")
    for o in sorted(d["r2ops"], key=lambda o: (o["dimensions"]["bucketName"], o["dimensions"]["actionType"])):
        print(f"  {o['dimensions']['bucketName']}: {o['dimensions']['actionType']} {o['sum']['requests']}")
    for s in d["r2size"]:
        print(f"  storage {s['dimensions']['bucketName']}: {s['max']['objectCount']} objects, {s['max']['payloadSize']} B")
    if a.json:
        with open(a.json, "w", encoding="utf-8") as f:
            json.dump({"window": v, "data": d}, f, indent=2)


if __name__ == "__main__":
    main()
