# SolarOS CRM — POC demo workspace

A working proof of concept of the Solar CRM specification (v1.0): lead intake from Meta / Google / Justdial / manual entry, deduplication, round-robin auto-assignment, the sales pipeline, follow-ups, site survey, documents, quotations with discount approval, orders, invoices, payments, installation, closure, role-based access, reports and an audit trail.

It is a **sample workspace**: every person, phone number, address, price and document is fictional, the ad-platform integrations are local simulators, and no email, SMS, WhatsApp or payment is ever sent.

- **Frontend:** React 19 + Vite 6 + Tailwind CSS v4 (`apps/web`)
- **Backend:** Node.js + Express 5 + TypeScript (`apps/api`)
- **Shared:** domain enums, permission catalogue and money maths (`packages/shared`)
- **Storage (POC):** a transactional JSON file store. See [docs/architecture.md](docs/architecture.md) for the PostgreSQL path.

---

## 1. Run it

Requirements: **Node.js 22** and npm 10+. No database or Docker is needed.

```bash
npm install
npm run dev
```

Open **http://localhost:5173**. The API runs on :4000 and the web dev server proxies `/api` to it. On first start the API seeds the demo data automatically.

### Single-process demo mode (recommended for presenting)

```bash
npm run demo        # builds the web app, then serves UI + API from one process
```

Open **http://localhost:4000**.

### Other commands

| Command | What it does |
|---|---|
| `npm run seed` / `npm run reset` | Wipe `apps/api/data` and write a fresh, deterministic demo dataset. **Stop the server first.** |
| `npm run demo-files` | (Re)generate the fictional upload samples in `demo-files/` |
| `npm test` | 22 end-to-end acceptance tests (spec §15) against a temporary data folder |
| `npm run typecheck` | Type-check shared, API and web |
| `npm run build` | Production build of the web app (`apps/web/dist`) |

You can also reset while the app is running: **Settings → Reset demo data** (Administrator only). You stay signed in.

Configuration is optional. Copy `.env.example` to `.env` only if you need to change a default; it contains no secrets.

---

## 2. Demo accounts

Every account uses the password **`Demo@123`**. In demo mode the login page lists them, and the account switcher in the top bar changes role in one click.

| Person | Email | Role | What they see |
|---|---|---|---|
| Vikram Rao | admin@solaros.example | Administrator | Everything, plus roles, settings, audit and demo reset |
| Priya Sharma | manager@solaros.example | Sales Manager | Team pipeline, assignment, approvals, reports |
| Amit Verma | amit@solaros.example | Sales Executive (S101) | Own leads, follow-ups, quotations |
| Neha Gupta | neha@solaros.example | Sales Executive (S102) | Own leads |
| Rohit Yadav | rohit@solaros.example | Sales Executive (S103) | Own leads (has two SLA-overdue leads) |
| Sameer Khan | sameer@solaros.example | Sales Executive (S104, Kanpur) | Not accepting leads, so skipped by round robin |
| Suresh Kumar | field@solaros.example | Survey / Installer | Assigned surveys and installations only |
| Kavita Joshi | finance@solaros.example | Finance / Accounts | Invoices, payments and finance reports |

### Seeded scenarios, ready to show

| Scenario | Where |
|---|---|
| The next three new leads go Amit → Neha → Rohit (round robin) | Integrations → Send test lead |
| Lead waiting in the unassigned queue (the newest lead, Justdial) | Overview banner / Leads → Unassigned |
| Two leads past the 30-minute first-contact SLA (Rohit) | Overview → SLA overdue |
| Quotation with a 12% discount awaiting manager approval (SQ-2026-0029) | Quotations / manager's notifications |
| Electricity bill awaiting review | Priya's notifications → Document to review |
| Invalid Meta event (bad phone number) in the review queue | Integrations → Review queue |
| Orders at every installation stage, some with balances due | Orders, Invoices, Payments |

The full presenter walkthrough (12–15 minutes) is in **[docs/demo-script.md](docs/demo-script.md)**.

---

## 3. What is real and what is simulated

**Real, persisted and enforced on the server:**

- Authentication: bcrypt-hashed passwords, httpOnly session cookie, login rate limit.
- Deny-by-default permissions: every request is checked against `resource.action → scope`, including record-level checks. Denied attempts are audited.
- Workflow rules:
  - stage transitions with their requirements;
  - discount approval;
  - documents required before an order or closure;
  - idempotent conversion;
  - payment confirmation before the balance changes;
  - overpayment and duplicate-reference protection;
  - closure blockers.
- Money is stored as integer paise and rounded half-up. Times are stored in UTC and shown in IST; reports use IST calendar boundaries.
- Scheduled automation runs every 60 seconds: SLA breaches, overdue follow-ups, quote expiry, overdue balances and ingestion retry with backoff. Alerts are deduplicated.
- PDFs are generated for quotations, invoices and receipts. Each is marked "SAMPLE / NOT A TAX INVOICE".
- File uploads:
  - content-sniffed, so only PDF, PNG and JPEG are accepted;
  - executables are blocked;
  - 10 MB limit;
  - downloads are permission-checked.
- CSV export is protected against formula injection.

**Simulated in this POC:**

- **Meta, Google and Justdial adapters.** The test buttons produce events in the same normalized contract a production adapter would use. Live webhooks are disabled by default.
- **Notifications.** They are in-app only; the outbox is marked delivered without sending anything.
- **Tax rate and prices.** The 12.5% tax rate and the price list are illustrative, not tax advice or a market offer.

**Deliberately deferred (out of POC scope):**

- live ad-platform credentials, OAuth and signature verification;
- SMS, WhatsApp and email delivery;
- a payment gateway and bank reconciliation;
- GST e-invoicing and IRN, and statutory numbering;
- object storage and virus scanning for uploads;
- SSO and MFA;
- multi-company tenancy;
- a mobile or offline field app;
- regional languages.

---

## 4. Repository layout

```
apps/
  api/            Express API — routes/, services/ (business rules), db/ (store + types), seed/, tests/
  web/            React SPA — pages/, components/, lib/ (API client, auth, formatting)
packages/
  shared/         Enums, stage transitions, permission catalogue, quote maths, INR formatting
demo-files/       Fictional files to upload during the demo (incl. a blocked .exe)
docs/             Architecture notes and the demo script
```

Key rules:

- **Rounding:** line totals are computed in paise. Discount and tax are applied in basis points with half-up rounding at each step: subtotal → discount → taxable → tax → total. This lives in `computeQuoteTotals` in `packages/shared`, and the server recomputes every figure, so totals sent by the client are never trusted.
- **Example:** the 3 kW package is ₹1,60,000 + 12.5% tax = **₹1,80,000**. A 30% advance is ₹54,000, leaving a balance of ₹1,26,000.

## 5. Troubleshooting

- **"Could not start the API on port 4000"**: another instance is still running. Stop it, or set `PORT` in `.env`. If you change the port, update `vite.config.ts` too.
- **The data looks odd after experimenting**: use Settings → Reset demo data, or stop the server and run `npm run reset`.
- **A PDF shows "Rs." instead of "₹"**: this is intentional. The built-in PDF fonts have no rupee glyph; the web UI uses ₹.
## 6. Vercel demo deployment

Deploy this repository as **one Vercel project** with the Root Directory left at
the repository root (`.`). `vercel.json` sets the install command (`npm ci`),
build command (`npm run build`), and output directory (`apps/web/dist`). The React
frontend is served as static files; `/api/*` runs the Express API as one Node.js
function. Frontend routes such as `/leads` also work when opened directly.
The shared package is compiled to JavaScript during installation and builds so
the Node.js function does not need to resolve TypeScript package entry points.

Connect `Athar9909/SolarOS`, choose the `main` production branch, and deploy. For
an existing project, remove any `apps/web` Root Directory override before
redeploying. Both the web UI and `/api/v1/health` should return successfully.
Sign in with `admin@solaros.example` and `Demo@123`, or choose a demo account.

This is a **temporary demo**, using `/tmp/solaros` for the JSON database, uploads,
and generated PDFs. Data can reset on a cold start or redeployment,
and separate function instances have separate data. Use a persistent database
and object storage before relying on saved records. Do not set `DATA_DIR` to a
repository path on Vercel, because the deployed files are read-only. HTTPS
cookies are enabled automatically on Vercel. Live webhooks remain disabled.

Set a random **SESSION_SECRET** of at least 32 characters as a Vercel secret in
each environment you deploy. Vercel demo logins use signed HTTP-only cookies,
valid for `SESSION_HOURS` (12 by default), so a function restart or a request to
another instance does not sign you out. Keep the secret stable across deployments.
Signing out clears the browser cookie; immediate server-side token revocation
requires a shared session store. Local deployments continue to use stored sessions.
The function runs in Mumbai (`bom1`) to reduce latency for Indian users.

Pages load on demand. Shared directory reads are cached briefly, concurrent reads
are combined, and badge polling pauses in hidden tabs. Touch scrolling stays
enabled while pinch, double-tap, and trackpad pinch zoom are suppressed where
the browser permits it.

Background timers do not run in the Vercel entry point. Use the existing
administrator **Run jobs** control for demo automation. File uploads must fit
Vercel's function request limit (4.5 MB including multipart overhead), even
though the local demo permits 10 MB files.

## 7. Prepare a quotation

Open **Quotations → Prepare quotation**, select a qualified customer, and choose
**Create manually** or **Use AI**. The same options are available from a lead's
Quotations tab. Only qualified, survey, quotation-sent and negotiation leads in
your quotation permissions are eligible; leads with accepted quotations are excluded.

Manual preparation supports packages, price-list items and custom lines. AI
preparation accepts a plain-language requirement and returns a preview of catalog
items, quantities, assumptions and totals. Choose **Use suggestion in quotation**
to fill the editor, review or edit it, then **Save draft**. Generation never saves,
approves or sends a quotation. Prices and taxes come from the configured catalog
and quotation policy, and manager approval still applies to discounts above the threshold.

The server calls Vercel AI Gateway using project OIDC authentication on Vercel.
For local development, configure `AI_GATEWAY_API_KEY` privately. The default model
is `openai/gpt-4.1-mini`; `AI_QUOTE_MODEL` can select another compatible model with
JSON Schema output support. AI Gateway credits must be available, and the account
owner may need to complete AI Gateway verification in Vercel. Provider errors
leave the editor intact, and manual preparation stays available. Only requirement
capacity, city, budget, configured products and the user's instructions are sent
to the model; the server does not add customer names, phone numbers or addresses.
