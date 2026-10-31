# Owner operating instructions

The full guide is [`tasks/owner-cms-guide.md`](../owner-cms-guide.md). It covers daily Content Manager work and needs no GitHub, SQL or Cloudflare.

## New: homepage (after D48)

Open **Admin > Homepage**. There are five fixed places: the banner and four cards. For a card you can change its title, short text, picture and status. **Available** makes the card a link to its fixed page; **Coming Soon** removes the link. Changes appear within about 90 seconds. There is no draft step, so check the homepage after saving.

## New: banner text (after the hero release, PR #15)

The heading, the line under it and four highlights are text boxes, up to 40 characters each. Leave a box empty to keep the original wording. Empty them all and save to restore everything. Use a banner picture without words.

## What only you can do

| Task | Where |
|---|---|
| Confirm the Cloudflare deployment | `npx wrangler pages deployment list --project-name finance-psu-guide --environment production` |
| Check the Razorpay key mode | `tasks/evidence/razorpay-activation-2026-10-20/tooling/rzp_key_check.py` |
| Set up backups | `tasks/backup-automation-setup-2026-10-25.md` |
| Roll back the website | Cloudflare Pages: choose the earlier deployment. The database stays as it is |

**Keep to these rules:** don't turn on LIVE payments outside the separate activation release, don't put keys or passwords in GitHub or chat, and don't create a price plan until the key mode is confirmed.
