"""READ-ONLY row snapshot / exact diff for the RC6.2 production data change (no secrets printed).

    python prod_rc62_rows.py snap <file.json>              # before the reclassification
    python prod_rc62_rows.py diff <file.json>              # after: prints every differing row and the verdict

Captures every cms.assets row (kind, state, access, rights, approval, version, current file, title, chapter), every
cms.chapters row, every course's status, and the full content of the plan, order, payment and entitlement tables.
PASS only if exactly 28 assets changed, each only kind STUDY_PDF -> MCQ_PDF and version +1 (state, access, rights,
file, title, chapter identical), exactly one chapter changed, only its title "Topic 4" -> "Topic 4 — Auditing +
Overheads", and nothing else in the captured tables differs.
"""
import json
import sys

sys.path.insert(0, r"D:/financepsuguide-rc2/serverless/scripts")
import neon_prod  # noqa: E402

Q = {
    "assets": "SELECT id::text, kind, state, access_policy, rights_status, editorial_approved, version, "
              "current_object_id::text, title, chapter_id::text FROM cms.assets",
    "chapters": "SELECT id::text, title, coalesce(archived_at::text, '') FROM cms.chapters",
    "courses": "SELECT id::text, title, status FROM cms.courses",
    "price_plans": "SELECT to_jsonb(t)::text FROM cms.price_plans t",
    "mock_price_plans": "SELECT to_jsonb(t)::text FROM cms.mock_price_plans t",
    "orders": "SELECT to_jsonb(t)::text FROM cms.orders t",
    "payments": "SELECT to_jsonb(t)::text FROM cms.payments t",
    "entitlements": "SELECT to_jsonb(t)::text FROM cms.entitlements t",
}
ASSET_COLS = ["kind", "state", "access", "rights", "approved", "version", "file", "title", "chapter"]


def snapshot():
    out = {}
    with neon_prod.connect(neon_prod.load_env()) as c:
        c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        for k, q in Q.items():
            if k in ("assets", "chapters", "courses"):
                out[k] = {r[0]: list(r[1:]) for r in c.execute(q).fetchall()}
            elif c.execute("SELECT to_regclass(%s)", (f"cms.{k}",)).fetchone()[0]:
                out[k] = sorted(r[0] for r in c.execute(q).fetchall())
    return out


mode, path = sys.argv[1], sys.argv[2]
if mode == "snap":
    s = snapshot()
    json.dump(s, open(path, "w", encoding="utf-8"), indent=1)
    print("snapshot:", {k: len(v) for k, v in s.items()})
    sys.exit(0)

before, after = json.load(open(path, encoding="utf-8")), snapshot()
ok = True
changed_assets = [i for i in before["assets"] if before["assets"][i] != after["assets"].get(i)]
for i in sorted(changed_assets, key=lambda i: before["assets"][i][7]):
    b, a = dict(zip(ASSET_COLS, before["assets"][i])), dict(zip(ASSET_COLS, after["assets"].get(i) or [None] * 9))
    diff = {k: (b[k], a[k]) for k in ASSET_COLS if b[k] != a[k]}
    good = diff == {"kind": ("STUDY_PDF", "MCQ_PDF"), "version": (b["version"], b["version"] + 1)}
    ok &= good
    print(f"{'ok  ' if good else 'BAD '} asset {i} {b['title']!r} [{b['state']}]: {diff}")
new_assets = set(after["assets"]) - set(before["assets"])
changed_ch = [i for i in before["chapters"] if before["chapters"][i] != after["chapters"].get(i)]
for i in changed_ch:
    print(f"     chapter {i}: {before['chapters'][i][0]!r} -> {(after['chapters'].get(i) or ['<gone>'])[0]!r}")
ok &= len(changed_assets) == 28 and not new_assets
ok &= len(changed_ch) == 1 and before["chapters"][changed_ch[0]][0] == "Topic 4" \
    and after["chapters"][changed_ch[0]] == ["Topic 4 — Auditing + Overheads", before["chapters"][changed_ch[0]][1]]
ok &= set(after["chapters"]) == set(before["chapters"])
for k in ("courses", "price_plans", "mock_price_plans", "orders", "payments", "entitlements"):
    same = before.get(k) == after.get(k)
    ok &= same
    print(f"{'ok  ' if same else 'BAD '} {k}: {'unchanged' if same else 'CHANGED'} ({len(after.get(k) or [])} rows)")
states_b = sorted(v[1] for v in before["assets"].values())
states_a = sorted(v[1] for v in after["assets"].values())
ok &= states_a == states_b
print(f"assets changed: {len(changed_assets)} (new: {len(new_assets)}); chapters changed: {len(changed_ch)}; "
      f"publish states identical: {states_a == states_b} ({dict((s, states_a.count(s)) for s in set(states_a))})")
print("RC6.2 ROW DIFF:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
