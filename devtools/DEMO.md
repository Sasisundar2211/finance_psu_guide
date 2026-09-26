# Local client demo: runbook (development only)

Everything here runs on this machine. Nothing is deployed, nothing touches production,
and every course, question, PDF and payment is **synthetic** and labelled as such.

## Before the meeting (about 10 minutes)

1. Start **Docker Desktop** and wait until `docker info` works. Then, from `D:\financepsuguide-demo` in Git Bash:
   ```
   docker compose -f docker-compose.dev.yml up -d        # Postgres 18 (container financepsuguide-db-1)
   bash devtools/demo.sh start                           # local R2 stand-in + Django
   ```
2. Open **http://127.0.0.1:8000** (use exactly this host: the PDF stand-in only allows this origin).
   Admin is at **http://127.0.0.1:8000/admin/**.
3. Log in once as each demo account, so nothing is cold during the demo.
4. For the Neon segment (optional), start the Phase 9B app separately:
   ```
   cd /d/financepsuguide-9b/serverless && npx wrangler pages dev public --port 8788
   ```
   Open **http://localhost:8788** (not 127.0.0.1, which Neon Auth refuses) and log in once
   about 5 minutes before showing it, to wake the Neon compute.

`bash devtools/demo.sh setup` creates, migrates and seeds the isolated `finance_psu_demo`
database. It is already done, and rerunning it is idempotent.

## Accounts (passwords are never stored in this repo)

| Account | Role | Set the password with |
|---|---|---|
| `demo_admin` | Django superuser | `bash devtools/demo.sh manage changepassword demo_admin` |
| `demo_student` | verified student, no purchases | `bash devtools/demo.sh manage changepassword demo_student` |

`demo_editor` is an inactive, password-less author of the two demo blog posts.

## Demonstration sequence (about 20 minutes)

1. **Public site** (logged out): home → Courses → a course detail page (validity 3/6/12
   months, prices, "Test Mode" label) → Mock Tests → Blog. Show a phone-width view.
2. **Signup and login**: show the signup page. Log in as `demo_student` → empty dashboard.
3. **Locked content**: open the course while unpaid. Protected pages refuse server-side.
4. **Payment (SIMULATION)**: click Enroll Now. With no Razorpay keys the server refuses to
   start a payment, which is the fail-closed behaviour. Then, in a second Git Bash window:
   ```
   bash devtools/demo.sh pay --student demo_student --course "Financial Accounting Foundations (Demo)" --months 3
   ```
   Explain the output line by line. A tampered signature, a `payment.authorized` event and a
   wrong amount are all refused. Only a signed `payment.captured` event with status
   `captured` grants access, and a replay is idempotent. **Say plainly that this is a
   simulation of Razorpay's webhook: no money moved and no Razorpay test transaction exists.**
5. **Student journey**: refresh the dashboard (course, expiry, progress) → My Courses →
   Continue Learning → open a chapter PDF (no download button, printing allowed, progress
   updates) → Practice MCQs (instant right/wrong with an explanation).
6. **Mock test**: Start test → answer a few questions → reload the page (answers were
   saved to the server) → Submit → server-calculated score.
7. **Admin** (`demo_admin`, `/admin/`): the verified order and the enrollment it granted,
   the attempt with its score, questions, and a chapter with the PDF upload field.
8. **Neon preview of the new platform** (optional, localhost:8788): signup with email
   verification, login, password reset, Google login, and single-device enforcement
   (a second browser displaces the first).

## What not to claim

- Previous Papers are **not implemented**. D29's access tier is still a client decision,
  so the feature is fail-closed.
- The Neon/Cloudflare version currently covers **authentication only**. Courses,
  practice, mocks, payments and PDFs run on the Django reference, which is the functional
  model for the serverless build.
- PDFs are served from a local R2 stand-in with 60-second signed URLs, not from Cloudflare R2.

## After the meeting

`Ctrl+C` stops the server and the R2 stand-in. `docker compose -f docker-compose.dev.yml stop`
stops Postgres. To reset the demo data, drop `finance_psu_demo` and run `setup` again
(this also removes the demo passwords).
