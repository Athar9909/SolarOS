import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REPO_ROOT = path.resolve(API_ROOT, '..', '..');
export const isVercel = process.env.VERCEL === '1';

// Minimal .env loader (no dependency). Real env vars take precedence.
for (const file of [path.join(REPO_ROOT, '.env'), path.join(API_ROOT, '.env')]) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  dataDir: path.resolve(REPO_ROOT, process.env.DATA_DIR ?? (isVercel ? path.join(os.tmpdir(), 'solaros') : 'apps/api/data')),
  get dbFile() {
    return path.join(this.dataDir, 'db.json');
  },
  get uploadDir() {
    return path.join(this.dataDir, 'uploads');
  },
  get pdfDir() {
    return path.join(this.dataDir, 'pdfs');
  },
  webDist: path.join(REPO_ROOT, 'apps', 'web', 'dist'),
  demoMode: (process.env.DEMO_MODE ?? 'true') === 'true',
  sessionHours: Number(process.env.SESSION_HOURS ?? 12),
  sessionSecret: process.env.SESSION_SECRET ?? '',
  aiGatewayApiKey: process.env.AI_GATEWAY_API_KEY ?? '',
  aiQuoteModel: process.env.AI_QUOTE_MODEL ?? 'openai/gpt-4.1-mini',
  cookieSecure: (process.env.COOKIE_SECURE ?? String(isVercel)) === 'true',
  webhooksEnabled: process.env.WEBHOOKS_ENABLED === 'true',
  webhookSecret: process.env.WEBHOOK_SHARED_SECRET ?? '',
  jobIntervalSec: Number(process.env.JOB_INTERVAL_SEC ?? 60),
  disableJobs: (process.env.DISABLE_JOBS ?? String(isVercel)) === 'true',
};
