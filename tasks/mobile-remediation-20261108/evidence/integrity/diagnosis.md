# Exact homepage-integrity diagnosis and prepared rollback

The approved failed candidate is `54542d46dc6425f47a68e80e5110544450d0c768`. Its Git `index.html`, local built public file and immutable Cloudflare deployment response are byte-identical, SHA256 `29ee4deada22192db1cb9ffbed8931ad575470b79274823d7fa4849c659a1773`.

The custom production domain response differs. The established email-only normalizer correctly reverses one Cloudflare-obfuscated email link and one decoder script. The sole remaining difference is an injected module script from `https://static.cloudflareinsights.com/beacon.min.js/...` immediately before `</body>`, carrying a Cloudflare beacon identifier and integrity attribute. See `custom-normalized.diff`, raw captures and `capture.json`.

This excludes a local/build mismatch, incorrect immutable artifact and server-side CMS content injection in the captured response. It identifies an unexpected custom-domain response modification: a Cloudflare Web Analytics beacon. Removing exactly that observed script for diagnosis makes the bytes equal; **the acceptance normalizer does not remove it and the response must still fail verification**. Its presence is not authorized by the application's analytics-off setting. Production CSP remains self-only and must not be widened to execute the script.

Pages project and production deployment-config Web Analytics fields are unset. The financepsuguide.com zone has no Worker routes. Account Web Analytics/RUM site-list access and zone configuration-rule access returned403 using the existing operator credential. Therefore the exact dashboard setting/site identifier has not been directly verified; automatic proxy-level Web Analytics injection is consistent with the observed custom-domain-only modification and Cloudflare's documented behavior, not a claimed metadata fact.

Cloudflare documents that automatic setup injects the snippet for proxied sites, and that the narrow dashboard disable action is **Analytics & Logs → Web Analytics → financepsuguide.com → Manage site → Disable**. That production-setting change requires separate owner approval and has not been performed. Do not change `ANALYTICS_COLLECTION`, Razorpay settings or CSP. Cloudflare also documents that `Cache-Control: public, no-transform` prevents automatic proxy beacon injection; any such response-header correction belongs in a separately reviewed candidate and tests, not a verifier exception.

Sources: [Cloudflare Web Analytics setup](https://developers.cloudflare.com/web-analytics/get-started/), [RUM API auto_install semantics](https://developers.cloudflare.com/api/resources/rum/), [Pages rollback API](https://developers.cloudflare.com/api/resources/pages/subresources/projects/subresources/deployments/methods/rollback/).

## Prepared rollback, not executed

GET-only preparation confirms canonical production remains unaccepted `3b933555-2425-45ac-9b98-10d0dfcc016e` at the exact failed SHA. Last accepted deployment `59b06198-ec10-4f55-9614-2d7cce1516a1` remains a successful production record at source `93ba5a24a0e9d8c83fdcb3b1ba876e3b4de3b830`. Its immutable URL answers200 and its HTML exactly matches accepted Git bytes. LIVE remains false.

The prepared operator control is external to the immutable candidate:

```sh
python3 -B /Users/taylor/Desktop/finance-psu-handover/tools/mobile-remediation-20261108/rollback_prepared.py --execute
```

It defaults to GET-only without `--execute`. Execution requires the exact typed phrase `ROLLBACK MOBILE RELEASE 3b933555-2425-45ac-9b98-10d0dfcc016e TO 59b06198-ec10-4f55-9614-2d7cce1516a1`, rechecks both deployment identities, and uses the standard Cloudflare Pages rollback POST endpoint. It then requires the canonical pointer to identify the accepted target and source. No build, database migration, auth or Razorpay setting operation is included. Owner confirmation has not been supplied. See sanitized preparation and offline controls in this folder.

Rollback alone may leave the separate domain-level beacon injection in place, so accepted source promotion does not prove custom-domain integrity until the unwanted injection is independently resolved and strict acceptance passes.

## Regression controls

`integrity_normalize.py` preserves exactly the established email-anchor and decoder reversals. Five tests pass: legitimate reversal, disagreeing email encodings fail closed, beacon never removed, unrelated text/attribute/script changes survive, and the captured incident remains an integrity failure while Git/local/immutable match. No audit result, old normalizer or old release pin was changed.
