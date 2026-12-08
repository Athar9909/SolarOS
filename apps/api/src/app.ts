import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { requireAuth, sessionMiddleware } from './lib/auth.js';
import { config, isVercel } from './lib/config.js';
import { AppError, errorHandler } from './lib/errors.js';
import { log } from './lib/log.js';
import { adminRouter } from './routes/admin.js';
import { authRouter } from './routes/auth.js';
import { commerceRouter } from './routes/commerce.js';
import { leadsRouter, webhookRouter } from './routes/leads.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  // Correlation id + access log (method/path/status/duration only — no PII)
  app.use((req, res, next) => {
    req.requestId = (req.headers['x-request-id'] as string)?.slice(0, 64) || crypto.randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    const start = Date.now();
    res.on('finish', () => {
      if (req.path.startsWith('/api/')) log.info('http', { requestId: req.requestId, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - start });
    });
    next();
  });
  app.use((_req, res, next) => {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  const api = express.Router();
  api.get('/health', (_req, res) => res.json({ ok: true, demoMode: config.demoMode }));
  api.use(webhookRouter);
  api.use(sessionMiddleware);
  api.use('/auth', authRouter);
  api.use(requireAuth);
  api.use(adminRouter);
  api.use(leadsRouter);
  api.use(commerceRouter);
  api.use((_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'API route not found')));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    next();
  });
  app.use('/api/v1', api);
  app.use('/api', (_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'API route not found')));

  // Serve the built web app (npm run demo). In dev, Vite serves the UI and proxies /api.
  if (!isVercel && fs.existsSync(path.join(config.webDist, 'index.html'))) {
    app.use(express.static(config.webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(config.webDist, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}
