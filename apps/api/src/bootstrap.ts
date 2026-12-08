import { dbExists, loadDb, replaceDb } from './db/store.js';
import { config } from './lib/config.js';
import { log } from './lib/log.js';
import { buildSeedDb } from './seed/seed.js';

/** Initialize once per Node process, including a Vercel function cold start. */
export function initializeDb() {
  if (!dbExists()) {
    log.info('db.seed_on_first_start', { file: config.dbFile });
    replaceDb(buildSeedDb());
  }
  loadDb();
}
