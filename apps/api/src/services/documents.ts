import fs from 'node:fs';
import path from 'node:path';
import { ALLOWED_MIME, DOC_CATEGORIES, DOC_CATEGORY_LABELS, type DocCategory } from '@solar/shared';
import { db, tx } from '../db/store.js';
import type { Document } from '../db/types.js';
import { config } from '../lib/config.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { nowIso } from '../lib/time.js';
import { stamp, touch, uid } from '../lib/util.js';
import { addActivity, audit, auditDenied, canSeeDocCategory, managersOf, notify, requireLeadAccess, type Ctx } from './core.js';
import { tryCloseOrder } from './finance.js';

export interface UploadFile {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

/** Content sniffing: the extension/MIME header alone is not trusted. */
function sniff(buf: Buffer): string | null {
  if (buf.subarray(0, 4).toString() === '%PDF') return 'application/pdf';
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString() === 'PNG') return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  return null;
}
const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg' };

export function uploadDocument(ctx: Ctx, input: { leadId: string; category: string; documentId?: string; orderId?: string }, file: UploadFile | undefined) {
  if (!file) throw badRequest('Choose a file to upload', { file: 'Required' });
  if (!DOC_CATEGORIES.includes(input.category as DocCategory)) throw badRequest('Invalid document category', { category: 'Invalid' });
  const category = input.category as DocCategory;
  const maxBytes = db().settings.documents.maxSizeMb * 1024 * 1024;
  if (file.size > maxBytes) throw badRequest(`File exceeds ${db().settings.documents.maxSizeMb} MB`, { file: 'Too large' });
  if (/\.(exe|bat|cmd|sh|js|msi|dll|ps1|vbs|jar|com|scr)$/i.test(file.originalname)) throw badRequest('Executable files are not allowed', { file: 'Blocked type' });
  const detected = sniff(file.buffer);
  if (!detected || !(ALLOWED_MIME as readonly string[]).includes(detected)) throw badRequest('Only PDF, JPEG and PNG files are allowed', { file: 'Unsupported type' });

  const lead = db().leads.find((l) => l.id === input.leadId);
  if (!lead) throw notFound('Lead');
  requireLeadAccess(ctx, lead, 'documents', 'upload');
  if (!canSeeDocCategory(ctx.role, category)) {
    auditDenied(ctx, 'documents.upload', 'Document', null, `Category ${category} not permitted for role`);
    throw forbidden(`Your role cannot upload ${DOC_CATEGORY_LABELS[category]}`);
  }

  const fileKey = `${uid()}.${EXT[detected]}`;
  fs.mkdirSync(config.uploadDir, { recursive: true });
  const fullPath = path.join(config.uploadDir, fileKey);
  fs.writeFileSync(fullPath, file.buffer);
  try {
    return tx((d) => {
      const version = {
        version: 1,
        fileKey,
        originalName: path.basename(file.originalname).slice(0, 180),
        mime: detected,
        size: file.size,
        uploaderId: ctx.user.id,
        uploadedAt: nowIso(),
        status: 'PENDING_REVIEW' as const,
        reviewerId: null,
        reviewedAt: null,
        reviewNote: null,
      };
      let doc: Document;
      if (input.documentId) {
        const existing = d.documents.find((x) => x.id === input.documentId && x.leadId === lead.id);
        if (!existing) throw notFound('Document');
        if (existing.status === 'APPROVED') throw conflict('Approved documents cannot be replaced');
        version.version = existing.currentVersion + 1;
        existing.versions.push(version);
        existing.currentVersion = version.version;
        existing.status = 'PENDING_REVIEW';
        touch(existing);
        doc = existing;
      } else {
        const order = d.orders.find((o) => o.leadId === lead.id);
        doc = stamp({ leadId: lead.id, orderId: input.orderId ?? order?.id ?? null, category, status: 'PENDING_REVIEW' as const, currentVersion: 1, versions: [version] });
        d.documents.push(doc);
      }
      addActivity(d, {
        leadId: lead.id,
        actorId: ctx.user.id,
        type: 'DOCUMENT',
        title: `${DOC_CATEGORY_LABELS[category]} uploaded${version.version > 1 ? ` (version ${version.version})` : ''}`,
        notes: 'Pending review',
      });
      for (const r of managersOf(d, lead.ownerId))
        if (r !== ctx.user.id)
          notify(d, r, { type: 'DOC_REVIEW', title: `Document to review: ${DOC_CATEGORY_LABELS[category]}`, body: `${lead.fullName} · ${lead.leadNo}`, link: `/leads/${lead.id}?tab=documents` });
      audit(d, ctx, 'document.upload', 'Document', doc.id, null, { category, version: version.version, size: file.size, mime: detected });
      return doc;
    });
  } catch (err) {
    fs.rmSync(fullPath, { force: true });
    throw err;
  }
}

export function reviewDocument(ctx: Ctx, docId: string, decision: 'APPROVED' | 'REJECTED', note: string) {
  return tx((d) => {
    const doc = d.documents.find((x) => x.id === docId);
    if (!doc) throw notFound('Document');
    const lead = d.leads.find((l) => l.id === doc.leadId)!;
    requireLeadAccess(ctx, lead, 'documents', 'review');
    if (!canSeeDocCategory(ctx.role, doc.category)) throw forbidden('Your role cannot review this category');
    if (doc.status !== 'PENDING_REVIEW') throw conflict(`Document is already ${doc.status.toLowerCase().replace('_', ' ')}`);
    if (decision === 'REJECTED' && !note?.trim()) throw badRequest('A reason is required to reject', { note: 'Required' });
    const v = doc.versions.find((x) => x.version === doc.currentVersion)!;
    if (v.uploaderId === ctx.user.id && ctx.role.key !== 'ADMIN') throw forbidden('You cannot review a document you uploaded');
    v.status = decision;
    v.reviewerId = ctx.user.id;
    v.reviewedAt = nowIso();
    v.reviewNote = note || null;
    doc.status = decision;
    touch(doc);
    addActivity(d, {
      leadId: lead.id,
      actorId: ctx.user.id,
      type: 'DOCUMENT',
      title: `${DOC_CATEGORY_LABELS[doc.category]} ${decision === 'APPROVED' ? 'approved' : 'rejected'} (v${v.version})`,
      notes: note,
    });
    notify(d, v.uploaderId, {
      type: 'DOC_REVIEWED',
      title: `${DOC_CATEGORY_LABELS[doc.category]} ${decision.toLowerCase()}`,
      body: decision === 'REJECTED' ? `Reason: ${note}. Please upload a replacement.` : `${lead.fullName}`,
      link: `/leads/${lead.id}?tab=documents`,
    });
    audit(d, ctx, `document.${decision === 'APPROVED' ? 'approve' : 'reject'}`, 'Document', doc.id, { status: 'PENDING_REVIEW' }, { status: decision, version: v.version }, note);
    if (decision === 'APPROVED') {
      const order = d.orders.find((o) => o.leadId === lead.id);
      if (order) tryCloseOrder(d, order, ctx);
    }
    return doc;
  });
}

export function documentForDownload(ctx: Ctx, docId: string, versionNo?: number) {
  const d = db();
  const doc = d.documents.find((x) => x.id === docId);
  if (!doc) throw notFound('Document');
  const lead = d.leads.find((l) => l.id === doc.leadId)!;
  requireLeadAccess(ctx, lead, 'documents', 'read');
  if (!canSeeDocCategory(ctx.role, doc.category)) {
    auditDenied(ctx, 'documents.download', 'Document', doc.id, `Category ${doc.category} restricted`);
    throw forbidden('This document category is restricted for your role');
  }
  const v = doc.versions.find((x) => x.version === (versionNo ?? doc.currentVersion));
  if (!v) throw notFound('Document version');
  const full = path.join(config.uploadDir, v.fileKey);
  if (!full.startsWith(config.uploadDir) || !fs.existsSync(full)) throw notFound('File');
  return { path: full, mime: v.mime, name: v.originalName };
}

export function listDocuments(ctx: Ctx, leadId: string) {
  const d = db();
  const lead = d.leads.find((l) => l.id === leadId);
  if (!lead) throw notFound('Lead');
  requireLeadAccess(ctx, lead, 'documents', 'read');
  return d.documents
    .filter((x) => x.leadId === leadId && canSeeDocCategory(ctx.role, x.category))
    .map((x) => ({
      ...x,
      versions: x.versions.map((v) => ({ ...v, uploaderName: d.users.find((u) => u.id === v.uploaderId)?.name, reviewerName: d.users.find((u) => u.id === v.reviewerId)?.name })),
    }));
}
