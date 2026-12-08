import { createApp } from '../apps/api/src/app.js';
import { initializeDb } from '../apps/api/src/bootstrap.js';

// Vercel invokes Express directly; no listener or background timer is started.
initializeDb();

export default createApp();
