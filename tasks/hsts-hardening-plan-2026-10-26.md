# HSTS hardening plan — financepsuguide.com (security audit R2) — 2026-10-26

Owner approval (2026-10-26): staged plan approved; **includeSubDomains and preload stay off until full coverage is
confirmed**. Nothing has been changed yet. Every change below is made by the owner in the Cloudflare dashboard
(SSL/TLS → Edge Certificates → HTTP Strict Transport Security); the engineering token has no zone-settings or DNS
access (HTTP 403 on both).

## 1. Current policy (read 2026-10-26 22:40 IST, non-mutating requests)

`Strict-Transport-Security: max-age=2592000` (30 days), no `includeSubDomains`, no `preload` — identical on every host
and absent from the repository's `_headers`, so it is the Cloudflare **zone** setting. HTTP → HTTPS 301 on every host
("Always Use HTTPS" behaviour).

## 2. Inventory

| Source | Result |
|---|---|
| Authoritative NS | `davina.ns.cloudflare.com`, `porter.ns.cloudflare.com` (zone on Cloudflare, plan Free) |
| Certificate Transparency (crt.sh) | `financepsuguide.com`, `www.financepsuguide.com`, `*.financepsuguide.com` (Cloudflare universal) |
| DNS, ~100 common labels (A/AAAA/CNAME via 1.1.1.1 DoH) | resolve: apex, `www`, `help` only; a random label is NXDOMAIN (no wildcard record) |
| Apex MX / TXT / CAA | MX `mx1/mx2.efwd.spaceship.net` (mail forwarding; no webmail host); TXT Brevo verification + SPF; no CAA |
| Full zone record list | **NOT AVAILABLE** — needs the owner's DNS export (DNS → Records → Import and Export → Export) |

| Host | DNS | HTTP | HTTPS | HSTS today |
|---|---|---|---|---|
| `financepsuguide.com` | Cloudflare proxied (A + AAAA) | 301 → https | 200, valid certificate | 30 d |
| `www.financepsuguide.com` | proxied | 301 → https://www… | 301 → apex, valid certificate | 30 d |
| `help.financepsuguide.com` | proxied (Pages project `finance-psu-help`) | 301 → https | 200, valid certificate (CN help…) | 30 d |

**Coverage: PARTIAL.** Every hostname found is HTTPS-only, but discovery cannot prove that no other record exists
(e.g. a DNS-only `A` record for a mail or tracking host). `includeSubDomains` would force HTTPS on any such host for
the whole max-age, breaking it if it has no certificate.

## 3. Revised policy, staged

| Stage | Cloudflare HSTS setting | Precondition | Verify |
|---|---|---|---|
| A | Max-Age **12 months** (31536000), includeSubDomains **off**, preload **off**, No-Sniff on | none — the three hosts above are already HTTPS-only with valid certificates | `curl -sI https://financepsuguide.com/ \| grep -i strict` → `max-age=31536000`; same on `www`, `help` |
| B1 | includeSubDomains **on**, Max-Age **1 month** (2592000) | owner DNS export reviewed: every A/AAAA/CNAME name is proxied with a valid edge certificate (or is never opened in a browser); recorded in this file | header shows `includeSubDomains`; every listed host answers HTTPS 200/301 |
| B2 | includeSubDomains on, Max-Age **12 months** | 2 weeks of B1 with no HTTP-only/certificate report | header `max-age=31536000; includeSubDomains` |
| — | preload | **not proposed.** Needs a domain-wide readiness review (every current *and future* subdomain HTTPS-only); removal from browser preload lists takes months | — |

New subdomains after B1 must be proxied with HTTPS from day one (add to the DNS-change checklist).

## 4. Rollback

HSTS is cached by each browser for the max-age it last saw over HTTPS, so rollback is gradual:
1. Cloudflare → HSTS → set **Max-Age 0** (keep HSTS enabled so the `max-age=0` header is actually sent), or turn
   includeSubDomains off to undo B1/B2. Browsers that revisit over HTTPS drop or shrink the policy.
2. Browsers that do not revisit keep the old policy until it expires — this is why B1 starts at 1 month.
3. A subdomain broken by includeSubDomains is fixed fastest by giving it HTTPS (proxy it through Cloudflare), not by
   waiting for rollback.
4. Preload (not proposed) has no fast rollback.

## 5. Status

| Item | Status |
|---|---|
| Inventory | PARTIAL (owner DNS export required) |
| Stage A | READY — owner applies in the dashboard; not applied |
| Stage B1/B2 | BLOCKED until full coverage is confirmed |
| Preload | NOT PROPOSED |
| Gate G26 / C28 HSTS line | open (low) |
