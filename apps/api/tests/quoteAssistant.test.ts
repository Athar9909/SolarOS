import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, it } from 'node:test';
import type { Server } from 'node:http';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solaros-quote-ai-'));
process.env.DATA_DIR = dataDir;
process.env.LOG_SILENT = 'true';
process.env.AI_GATEWAY_API_KEY = 'test-only-key-never-use-in-production';

const { buildSeedDb } = await import('../src/seed/seed.js');
const { db, replaceDb } = await import('../src/db/store.js');
const { generateQuoteDraft } = await import('../src/services/quoteAssistant.js');
const { leadFilter } = await import('../src/services/core.js');
const { createApp } = await import('../src/app.js');
replaceDb(buildSeedDb());
const d = db();
const admin = d.users.find((user) => user.email === 'admin@solaros.example')!;
const ctx = { user: admin, role: d.roles.find((role) => role.id === admin.roleId)!, requestId: null };
const lead = d.leads.find((lead) => lead.stage === 'QUALIFIED' && !d.quotations.some((q) => q.leadId === lead.id && q.status === 'ACCEPTED'))!;
const input = { leadId: lead.id, instructions: 'Prepare a 5 kW rooftop system with a 15% discount.' };
const suggestion = { capacityKw: 5, items: [{ catalogId: d.settings.pricing[0].id, quantity: 10, unitPricePaise: 1 }], discountBps: 1500, notes: 'Review before sending.', summary: 'A 5 kW rooftop proposal.', assumptions: ['Survey must confirm suitability.'] };
const modelResponse = (content: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
let server: Server;
let base: string;
before(() => { server = createApp().listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); fs.rmSync(dataDir, { recursive: true, force: true }); });

it('returns an editable suggestion with catalog prices, server totals and approval requirements, without saving', async () => {
  const count = d.quotations.length;
  const proposal = await generateQuoteDraft(ctx, input, async (_url, options) => {
    const request = JSON.parse(options!.body as string);
    assert.equal(request.model, 'openai/gpt-4.1-mini');
    assert.equal(request.response_format.type, 'json_schema');
    assert.ok(!request.messages[1].content.includes(lead.phone));
    assert.ok(!request.messages[1].content.includes(lead.fullName));
    return modelResponse(suggestion);
  });
  assert.equal(proposal.items[0].unitPricePaise, d.settings.pricing[0].unitPricePaise);
  assert.equal(proposal.taxBps, d.settings.quotation.defaultTaxBps);
  assert.equal(proposal.totals.requiresApproval, true);
  assert.ok(proposal.totals.totalPaise > 0);
  assert.equal(d.quotations.length, count);
});

it('checks lead access and qualification before contacting AI', async () => {
  let called = false;
  const provider: typeof fetch = async () => { called = true; return modelResponse(suggestion); };
  const field = d.users.find((user) => user.email === 'field@solaros.example')!;
  await assert.rejects(generateQuoteDraft({ user: field, role: d.roles.find((role) => role.id === field.roleId)!, requestId: null }, input, provider), { status: 403 });
  const unqualified = d.leads.find((lead) => lead.stage === 'NEW')!;
  await assert.rejects(generateQuoteDraft(ctx, { ...input, leadId: unqualified.id }, provider), { status: 422 });
  assert.equal(called, false);
});

it('rejects invented catalog products and malformed model drafts', async () => {
  await assert.rejects(generateQuoteDraft(ctx, input, async () => modelResponse({ ...suggestion, items: [{ catalogId: 'invented-product', quantity: 2 }] })), { code: 'AI_INVALID_DRAFT' });
  await assert.rejects(generateQuoteDraft(ctx, input, async () => modelResponse({ ...suggestion, capacityKw: -1 })), { code: 'AI_INVALID_DRAFT' });
});

it('reports upstream authentication and credit failures without logging the user out', async () => {
  await assert.rejects(generateQuoteDraft(ctx, input, async () => Response.json({}, { status: 401 })), { status: 503, code: 'AI_UNAVAILABLE' });
  await assert.rejects(generateQuoteDraft(ctx, input, async () => Response.json({}, { status: 402 })), { status: 503, code: 'AI_CREDITS_REQUIRED' });
});

it('explains when Vercel account verification is required for AI drafting', async () => {
  const manager = d.users.find((user) => user.email === 'manager@solaros.example')!;
  const managerCtx = { user: manager, role: d.roles.find((role) => role.id === manager.roleId)!, requestId: null };
  await assert.rejects(generateQuoteDraft(managerCtx, input, async () => Response.json({ error: { type: 'customer_verification_required' } }, { status: 403 })), { status: 503, code: 'AI_SETUP_REQUIRED' });
});

it('lists only eligible customers within the quotation creator scope', async () => {
  const login = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'amit@solaros.example', password: 'Demo@123' }) });
  assert.equal(login.status, 200);
  const headers = { cookie: login.headers.get('set-cookie')!.split(';')[0] };
  const response = await fetch(`${base}/api/v1/quotations/eligible-leads`, { headers });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(body.items.length > 0);
  const user = d.users.find((user) => user.email === 'amit@solaros.example')!;
  const inScope = leadFilter({ user, role: d.roles.find((role) => role.id === user.roleId)!, requestId: null }, 'quotations', 'create');
  for (const item of body.items) {
    const customer = d.leads.find((lead) => lead.id === item.id)!;
    assert.ok(inScope(customer));
    assert.ok(['QUALIFIED', 'SURVEY', 'QUOTATION_SENT', 'NEGOTIATION'].includes(customer.stage));
    assert.ok(!d.quotations.some((quote) => quote.leadId === customer.id && quote.status === 'ACCEPTED'));
  }
  const forbidden = await fetch(`${base}/api/v1/quotations/ai-draft`, { method: 'POST', headers, body: '{}' });
  assert.notEqual(forbidden.status, 200);
});

it('keeps fictional customer and quotation URLs stable across fresh demo instances', () => {
  const first = buildSeedDb();
  const originalNow = Date.now;
  let second: ReturnType<typeof buildSeedDb>;
  try {
    Date.now = () => originalNow() + 3 * 60 * 60 * 1000;
    second = buildSeedDb();
  } finally { Date.now = originalNow; }
  assert.deepEqual(second.leads.map((lead) => [lead.leadNo, lead.id]), first.leads.map((lead) => [lead.leadNo, lead.id]));
  assert.deepEqual(second.quotations.map((quote) => [quote.quoteNo, quote.id, quote.leadId]), first.quotations.map((quote) => [quote.quoteNo, quote.id, quote.leadId]));
});
