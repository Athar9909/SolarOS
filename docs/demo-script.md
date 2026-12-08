# Client demo script (12–15 minutes)

Start from a fresh dataset: Settings → **Reset demo data**, or stop the server and run `npm run reset`.

Run `npm run demo` and open http://localhost:4000. Keep the `demo-files/` folder open for uploads.

Switch roles with the **account switcher** in the top bar. Every account's password is `Demo@123`.

> Talking point to open with: *"Everything you will see is live, stored and permission-checked on the server. The data is fictional and the ad platforms are simulated, so nothing leaves this laptop."*

---

## 1. The owner's view: Priya, Sales Manager (1 min)

1. Sign in as **Priya Sharma**. Point out the Overview:
   - new leads, unassigned and SLA-overdue counts, overdue follow-ups;
   - booked sales, collections and outstanding;
   - installation backlog.
2. The amber banner reads "1 unassigned lead waiting · 2 leads missed the first-contact SLA". Click through to show they are real records.
3. Open the bell: approval requests, SLA escalations and the unassigned alert.

## 2. Leads arrive and are auto-assigned (2–3 min)

Go to **Integrations** (as Priya or Vikram).

1. **Meta Ads → Send test lead.** A lead is created and auto-assigned to **Amit**.
2. **Google Ads → Send test lead.** It goes to **Neha**.
3. **Justdial → Send test lead.** It goes to **Rohit**. This is round robin by employee code. Sameer is skipped because he is not accepting leads.
4. **Replay last event.** The same event ID is acknowledged and no duplicate lead is created (idempotency).
5. **Same phone, new source.** The enquiry is attached to the existing lead as a repeat touchpoint, so the lead is not duplicated and keeps its owner.
6. **Invalid contact.** The event lands in the **Review queue** with the reason. Open the queue and show **Correct & create** and **Dismiss**.
7. Optional: tick **Simulate provider outage** and send a lead. It is stored as *Failed*. Untick the box, then press **Run automation checks** (Overview or Settings) and the event is retried.

## 3. Manager control: the queue and the SLA (1–2 min)

1. On Overview, click **1 unassigned**, open the Justdial lead and choose **Assign → Neha**. The assignment history, timeline and audit entry appear.
2. Click **2 SLA overdue** and open one of Rohit's leads: the SLA timer counts business minutes only (09:00–19:00 IST, Monday–Saturday).
3. Leads list: show the table/kanban toggle, filters, **bulk reassign** and CSV export.

## 4. The salesperson's day: Amit (2–3 min)

Switch to **Amit Verma**.

1. **Leads** shows only Amit's leads. Point out that the Overview and Reports are scoped too.
2. Open the lead he just received:
   - **Log call** → "Interested". First contact is recorded, the stage moves to **Contacted**, and a follow-up is scheduled.
   - **Change stage → Qualified**. The system lists what is missing: site address, required kW and estimated budget. Fill them in with **Edit**, then qualify.
   - Try jumping straight to **Won**: it is refused (illegal transition).
3. **Follow-ups**: Today / Overdue / Upcoming tabs.
4. Plan a **site survey** and assign Suresh.

> Optional permission moment: while signed in as Amit, type `/roles` in the address bar. The page shows "Access denied", and the attempt is written to the audit log.

## 5. Field visit: Suresh, Survey / Installer (1 min)

Switch to **Suresh Kumar**. Only his assigned surveys and installations are visible.

1. Open the survey and complete it: roof type, shading, proposed kW and feasibility.
2. Upload `demo-files/sample-rooftop-photo.png`.
3. Try uploading `blocked-example.exe`. It is rejected (executable blocked; content-type sniffing).

## 6. Documents and quotation with approval (2–3 min)

1. As **Priya**, open the bell and click **Document to review: Electricity bill**. The lead opens on **Documents** with the pending bill: **Approve** it, or **Reject** it with a note and show the replacement version flow.
2. Open quotation **SQ-2026-0029** (12% discount, above the 10% threshold). **Approve** it, or reject it with a reason.
3. Switch to **Amit**. Create a quotation for his qualified lead:
   - choose the **3 kW standard home** package. The total is **₹1,80,000**: ₹1,60,000 + 12.5% illustrative tax.
   - leave the discount at 0% so the payment figures below match. Mention that up to 10% can be sent directly, and anything above needs approval (as with SQ-2026-0029).
   - **Download PDF**, then **Send**.
4. Press **Accept** (record how the customer accepted). Conversion is **blocked**, with the reason "Electricity bill must be uploaded and approved". This is a good rules talking point.
5. As Amit, upload `demo-files/sample-electricity-bill.pdf` on the lead's **Documents** tab. Switch to Priya and **Approve** it.
6. Back as Amit, **Accept** again:
   - the order is created with a price snapshot;
   - the lead becomes **Won**;
   - a draft invoice is created.
   Accepting twice still creates only one order.

## 7. Money: Kavita, Finance (2 min)

Switch to **Kavita Joshi**.

1. **Invoices** → open the draft → **Issue**. A sample invoice number is assigned and the PDF is stored.
2. **Record payment**: ₹54,000 (30% advance), UPI, with a reference. It shows as *pending*, and the balance is unchanged until it is confirmed.
3. **Confirm** the payment. The balance drops to ₹1,26,000 and a receipt PDF is available.
4. Try recording ₹2,00,000. It is refused as an **overpayment**. A reused payment reference is also refused.

## 8. Installation and closure (1–2 min)

1. As **Priya**, open the new order in **Orders**. Assign **Suresh** as installer, pick a date and move it to **Scheduled**. Scheduling is refused without both.
2. Switch to **Suresh**: the order now appears in his list. Move it to **In progress**, tick the checklist, then **Installed**. Steps cannot be skipped.
3. Upload `sample-installation-certificate.pdf`, then approve it as Priya.
4. The order stays **open** because it has a balance due, and the closure blockers are listed.
5. As **Kavita**, record and confirm the final ₹1,26,000. The order **closes automatically** and the warranty record appears. The lead stays **Won**.

## 9. Reports, audit and control (1 min)

1. **Reports**:
   - monthly summary;
   - by source (funnel by first acquisition source, with repeat enquiries shown separately);
   - by employee (targets and attainment);
   - finance ledger.
   - Export CSV and print.
2. **Audit log** (as Vikram): every assignment, approval, payment and permission change, including denied attempts, with before/after diffs.
3. **Roles & permissions**: change a scope (for example, give Sales Executive `leads.export`) and save. It takes effect on the next request.
4. **Settings**: round robin vs least-open, SLA hours, discount threshold, tax, required documents and the pricing catalogue.

Close with **Reset demo data** so the next demo starts clean.

---

### If something goes off-script

- A test lead went to an unexpected person: the round-robin cursor moved because you sent extra leads. That is expected behaviour, so explain the rotation.
- A button is missing: you are probably signed in as a role that is not allowed to use it, which is a good RBAC talking point. Switch account.
- The data is cluttered: use Settings → Reset demo data. It takes about a second.
