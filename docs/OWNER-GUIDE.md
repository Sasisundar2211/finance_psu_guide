# Finance PSU Guide — Owner Guide (day-to-day CMS)

For: the site owner. Applies to production D92 (7 December 2026). Live site: https://financepsuguide.com · Admin: https://financepsuguide.com/admin/
Technical facts and recovery: [PRODUCTION-STATUS-20261207.md](PRODUCTION-STATUS-20261207.md). Never paste passwords, keys, card details or full student phone numbers into chats, screenshots or e-mails.

## Five rules to remember

1. **Study Material appears only when both the Subject and the File are published.** A published subject with no published file shows nothing to students. Admin flags this with "No published files: students see nothing in this … yet".
2. **Free or Paid (₹) can be set at every level:** course or bundle, subject, chapter, file, previous paper, question set and mock test. A price always wins. A Free subject, chapter or course never opens an item that has its own price. Marking an item Free removes its prices, and setting a price removes Free.
3. **Check what students see in an Incognito/Private window.** When you are signed in as the owner, you see everything, plus notes such as "Owner preview · Students see: Buy ₹X". Owner preview tells you what is locked. An Incognito window (signed out, or signed in as a test student) shows what a student actually gets.
4. **When you refund a payment in Razorpay, also revoke the access in Admin → Students.** A refund does not remove access by itself. Open the student, click **Revoke** next to the course/bundle or mock test, enter a reason, and confirm. Single subject, chapter, file or paper purchases have no Revoke button yet; see "Known gap" below.
5. **Changes reach the homepage and public pages within about 10 seconds.** Announcements show on the next page load.

## Signing in

Sign in with your owner e-mail and password, or with Google, at `/accounts/login/`. You land on `/admin/`. Only one session is active at a time: a newer login signs out the older one. Sign out when you finish on a shared device.

## The Admin tabs

### Courses & Pricing (bundles)
- **Create** a course or bundle (it starts unpublished), then add name, optional thumbnail, linked subjects and linked previous papers ("Add to course…" on a paper row).
- **Set a price:** sale price in ₹, optional Original price, access days after purchase, and On sale / Remove from sale. Alternatively, mark the course Free.
- Publish when it is ready. A bundle purchase opens everything it links.

### Study Resources (Study Material)
- The levels are **Subject → Chapter → File**. Upload original PDFs only. New subjects and new files start **unpublished**.
- Click **Publish** on the subject **and** on each file. A chapter can be unpublished on its own.
- Each level has **Free or Paid**. With Paid you enter a ₹ price; save it with **Save price**.
- Students see **Free**, **₹X**, or **Locked · ₹X** with **Buy full subject**, **Buy full chapter** or **Buy this file**. Payment goes through the single-item `/buy/` checkout.
- Each chapter row reports its Practice MCQs ("N questions — shown on site" / "0 questions — hidden on site").

### Previous Papers
- Papers are grouped by Subject / Category. Upload the original paper and keep its real name and year. Do not invent metadata.
- Each paper is Free (Public or Signed-in) or Paid with its own ₹ price. A priced paper shows "Locked · ₹X" and "Buy this paper · ₹X".

### Model Question Sets
- These are AAI Finance question-set PDFs grouped by topic, shown on `/model-question-sets/`, not in Study Material.
- They are free for registered students unless you set a price on an item.

### Mock Tests
- **Import from PDF:** choose the PDF. It is read in your browser and nothing is uploaded to another service. Both the PSU Finance Elite and the AAI formats are supported. Check the questions it found, then:
  - choose **Free or Paid** (₹ and days);
  - choose where the test appears (subject/chapter);
  - **Save as Draft**;
  - publish last.
  
  No course is pre-ticked.
- A scanned PDF, or a PDF with no readable questions, cannot be saved. Use **Create Mock Test** to type questions instead.
- A priced test is locked for everyone who has not paid for it, including students of the free AAI bundle.

### Practice MCQs
Add or import questions per chapter. The Practice link appears on the site only when a chapter has at least one published question.

### Blog
**Save as unpublished**, edit with **Save changes**, then **Publish** or **Unpublish**. Never post invented exam notifications or results.

### Announcements
Write a short message, set its priority and start/end time, then publish. Published announcements show in the top bar of every page, highest priority first, up to 5. The highest-priority one also shows to visitors as a popup. Changes show on the next page load. Unpublish an announcement when it is out of date.

### Homepage
- Edit the banner text (**Save banner text**) and each of the four cards (**Save card**). Each save confirms "Saved — live on homepage within ~10 seconds".
- To bring back the original wording, clear a field and save. Use **Restore original artwork** to bring back an original image.
- **View live homepage ↗** opens the site in a new tab.
- A card shows Available Now while at least one item in it is published, unless you pin it.

### Students
- Search by name, e-mail or phone. Each student shows their PIN Code and a masked phone number. **Reveal number** is owner-only and audited. Never copy full numbers into chats or screenshots.
- **Grant access** / **Grant mock access** give access without payment. This is an owner grant, not a payment; a reason is required and is kept in the audit log.
- **Revoke** (course/bundle) and **Revoke mock access** remove access at once. Use them after every refund.

### Analytics
- The page updates live: a Last synced time (IST), **Refresh now**, and an automatic refresh every 60 seconds while the tab is open.
- Three groups of figures: Users; Revenue & orders (₹); and Content & learning.
- Pick a range (Today, Yesterday, 7 days, 30 days, or custom dates), then use **Download CSV** or **Save as PDF** (in the print dialog choose Destination: Save as PDF, A4).
- **Website traffic collection is off** until the Privacy Policy wording for it is approved. A single note replaces the traffic rows on screen and in both files.
- The files contain no names, e-mails or phone numbers. Store them in your own drive.

## Known gap: refunds of single-item purchases

Admin → Students can revoke **course/bundle** and **mock-test** access. A purchase of a single **subject, chapter, file or previous paper** has no Revoke button. After a refund, access stays until its access period ends. If you need such access removed early, ask your developer, quoting the student and the item. Do not edit the database yourself.

## Before you change anything important

- After publishing or pricing, check the page in an Incognito window, both signed out and as a test student.
- Do not delete a subject or chapter that someone has bought: the system refuses, by design. Unpublish instead.
- Do not switch website-traffic collection on, and do not change Razorpay settings, without your developer.
