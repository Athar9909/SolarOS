import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { log } from './log.js';

export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fieldErrors?: Record<string, string>,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, fieldErrors?: Record<string, string>) => new AppError(400, 'VALIDATION_ERROR', msg, fieldErrors);
export const unauthorized = (msg = 'Please sign in') => new AppError(401, 'UNAUTHENTICATED', msg);
export const forbidden = (msg = 'You do not have permission to perform this action') => new AppError(403, 'FORBIDDEN', msg);
export const notFound = (what = 'Record') => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (msg: string, code = 'CONFLICT') => new AppError(409, code, msg);
export const illegal = (msg: string, code = 'ILLEGAL_TRANSITION') => new AppError(422, code, msg);

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const requestId = req.requestId ?? null;
  if (err instanceof ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of err.issues) fieldErrors[issue.path.join('.') || '_'] = issue.message;
    res.status(400).json({ code: 'VALIDATION_ERROR', message: 'Please correct the highlighted fields', fieldErrors, requestId });
    return;
  }
  if (err instanceof AppError) {
    res.status(err.status).json({ code: err.code, message: err.message, fieldErrors: err.fieldErrors ?? null, requestId });
    return;
  }
  const e = err as { type?: string; code?: string; message?: string };
  if (e?.code === 'LIMIT_FILE_SIZE') {
    res.status(400).json({ code: 'FILE_TOO_LARGE', message: 'File exceeds the configured size limit', fieldErrors: null, requestId });
    return;
  }
  if (e?.type === 'entity.parse.failed') {
    res.status(400).json({ code: 'INVALID_JSON', message: 'Malformed JSON body', fieldErrors: null, requestId });
    return;
  }
  log.error('unhandled_error', { requestId, message: e?.message ?? String(err) });
  res.status(500).json({ code: 'INTERNAL_ERROR', message: 'Something went wrong. Reference: ' + requestId, fieldErrors: null, requestId });
}
