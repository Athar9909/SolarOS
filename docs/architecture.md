# Architecture notes

## Shape

```
Browser (React SPA) ──fetch /api/v1 (cookie session)──▶ Express API ──▶ services (business rules) ──▶ store (tx)
                                                            │
                                                            ├─ scheduled jobs (every 60 s)
                                                            └─ simulated adapters: Meta / Google / Justdial
```

- **`packages/shared`** holds the domain vocabulary both sides use:
  - stages and allowed transitions;
  - document categories, sources and scopes;
  - the permission catalogue (`RESOURCES`);
  - `computeQuoteTotals`;
  - INR formatting.
- **`apps/api`**:
  - `routes/*` are thin. They parse with zod, call a service and shape the response.
  - `services/*` own every rule: assignment, ingestion, leads, surveys, documents, quotes, finance, reports and jobs.
  - The UI never decides anything the server does not re-check.
- **`apps/web`**:
  - one page per module;
  - `lib/api.ts` (fetch + `useApi`), `lib/app.tsx` (auth context with `can(resource, action)`, toasts);
  - `components/ui.tsx` (design primitives).
  - The UI hides actions the role cannot perform, but the server is the authority.

## Request pipeline

1. A request ID is assigned and returned as `x-request-id`. The access log records method, path, status and duration only, never bodies or contact details.
2. Security headers are added and the JSON body (1 MB) and cookies are parsed.
3. The session cookie is resolved. The server stores only a SHA-256 of the session token.
4. `requireAuth`, then the route.
5. Permission checks:
   - `authorize(ctx, resource, action)` returns the role's scope for that action, or a 403 that is audited.
   - Record-level checks use `leadInScope` (own / assigned / linked / team / all). Lists use `leadFilter`.
6. Errors are serialized as `{ code, message, fieldErrors, requestId }`:
   - 400 validation; 401 unauthenticated; 403 forbidden; 404 not found;
   - 409 conflict (version, duplicate, overpayment);
   - 422 business-rule violation.

## Data and transactions (POC store)

`apps/api/src/db/store.ts` keeps the whole dataset in memory and persists it to `data/db.json`.

- `tx(fn)` runs a synchronous mutation. If it throws, the in-memory snapshot is restored, so nothing partial is saved. On success the file is written atomically (temp file + rename).
- `durable(fn)` is used for audit entries that must survive a rolled-back request, such as a denied action.
- Node runs requests one at a time on the event loop, and `tx` is synchronous. Each transaction is therefore effectively serializable, so idempotency checks and number sequences cannot race.

This is fine for a single-process demo with a few thousand records. It is **not** the production design.

### Moving to PostgreSQL

The services only touch data through `tx((d) => …)`, so the migration is mechanical:

| POC | Production |
|---|---|
| `DB` interfaces in `db/types.ts` | Prisma (or Drizzle) schema: one table per collection. Money as `BIGINT` paise, timestamps as `timestamptz`. |
| `tx(fn)` snapshot/rollback | `prisma.$transaction(fn, { isolationLevel: 'Serializable' })`, or `SELECT … FOR UPDATE` on the lead/order row. |
| Idempotency by lookup inside `tx` | Unique indexes as the final guard. Catch the unique-violation and return the existing row. Indexes: `(source, external_event_id)` on ingestion events; `idempotency_key` and `(method, reference)` on payments; one active order per lead; one non-void invoice per order. |
| `nextNumber()` counters in the JSON | A `sequences` table updated in the same transaction (gap-free numbering), or Postgres sequences where gaps are acceptable. |
| Optimistic `version` on leads | Same column: `UPDATE … WHERE id = $1 AND version = $2`, and 0 rows means 409. |
| `durable()` audit writes | Write the audit row in a separate transaction (or via the outbox) so denials are kept. |
| Files in `data/uploads`, `data/pdfs` | Object storage (S3-compatible) with signed URLs, behind the same permission check, plus virus scanning. |
| In-process `setInterval` jobs | A job runner (pg-boss / BullMQ) with the same idempotent handlers and dedup keys. |
| Outbox marked delivered locally | Real email / SMS / WhatsApp senders that consume the outbox. |

Key indexes:

- `leads(owner_id, stage)`
- `leads(phone)` and `leads(email)` (dedup)
- `follow_ups(assignee_id, status, due_at)`
- `payments(invoice_id, status)`
- `audit_logs(entity_type, entity_id, at)`

## Domain rules worth knowing

### Deduplication

- Phone numbers are normalized to E.164 (+91). Emails are lower-cased.
- A match against a non-LOST lead attaches the new enquiry as a **touchpoint**; the owner and stage are unchanged.
- More than one match sends the event to the review queue.
- A replay with the same `(source, externalEventId)` returns `DUPLICATE_DELIVERY` and creates nothing.

### Assignment

- **Round robin** walks eligible sales users in employee-code order from a stored cursor. Eligible means:
  - an active user;
  - in a role that receives leads;
  - accepting leads;
  - under capacity;
  - optionally, in the lead's branch.
- **Least-open** picks the user with the lightest workload.
- If nobody is eligible, the lead goes to the **unassigned queue** and managers are alerted.
- The queue is retried when availability, capacity or assignment settings change.

### First-contact SLA

- The SLA is measured in business minutes: 09:00–19:00 IST, Monday–Saturday, by default.
- It is met by the first call, meeting or WhatsApp log with a contact outcome.
- Breaches alert the owner and the managers once (dedup key).

### Stages

- Transitions are whitelisted in `STAGE_TRANSITIONS`, and some carry requirements:
  - **Qualified** needs an address, required kW and a budget.
  - **Survey** needs a planned survey or a waiver.
  - **Lost** needs a reason.
- **Won** is reachable only through quotation acceptance.
- Manager corrections need a reason and are audited.

### Quotations

- The server always recomputes totals. Line amounts are in paise; discount and tax are in basis points, rounded half-up.
- A discount above the threshold (10%) requires approval before sending.
- Sent quotations are immutable; revisions create a new version and supersede the old one.
- Expiry is checked by a job.

### Conversion

This is one transaction:

1. accept;
2. customer;
3. order with an immutable snapshot of the quotation;
4. lead WON;
5. invoice draft, or an issued invoice if configured.

- It is idempotent: an order already existing for the lead is returned.
- It is blocked until the configured documents (default: electricity bill) are approved.

### Payments

- Payments start as *pending* and only *confirmed* payments reduce the balance.
- Reversal needs a reason.
- Overpayment and duplicate references are refused (409).
- A form-level idempotency key protects against double submission.

### Closure

- An order closes automatically when installation is handed over, the balance is zero and the required documents (default: installation certificate) are approved.
- A warranty record is created on closure.

### Reports

- Cohort reports are by lead creation date (IST). Booked sales are by conversion date. Collections are confirmed payments by payment date, net of reversals.
- Source funnels use each lead's *first* acquisition source and the furthest stage it reached.
- Every report and export applies the caller's scope.

## Security posture (POC)

- **Passwords and login:** passwords are bcrypt-hashed (cost 10). Login is limited to 10 attempts per 15 minutes per IP and email. The session cookie is httpOnly with SameSite=Lax; set `COOKIE_SECURE=true` behind HTTPS.
- **Validation and permissions:** every input is validated with zod. Permissions deny by default. The Administrator role is locked, and the last active admin cannot be removed or deactivated.
- **Uploads:** the type is sniffed from the bytes (PDF / PNG / JPEG) and executables are refused. Files are stored under random keys and served only through a permission-checked route (downloaded as an attachment by default).
- **CSV and logs:** CSV cells that start with `= + - @` are escaped. Logs contain no names, phone numbers or emails.
- **Webhooks:** disabled by default. If enabled, they require a shared secret compared in constant time. Production should add the provider's signature verification.
