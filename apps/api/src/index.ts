import { createApp } from './app.js';
import { initializeDb } from './bootstrap.js';
import { config } from './lib/config.js';
import { log } from './lib/log.js';
import { startJobs } from './services/jobs.js';

initializeDb();

const app = createApp();
app.listen(config.port, (err?: Error) => {
  if (err) {
    // Express 5 passes listen errors here (e.g. EADDRINUSE). Fail loudly so a stale server isn't mistaken for this one.
    console.error(`\nCould not start the API on port ${config.port}: ${err.message}\nIs another SolarOS server already running? Stop it or set PORT in .env.\n`);
    process.exit(1);
  }
  log.info('server.started', { url: `http://localhost:${config.port}`, demoMode: config.demoMode, dataDir: config.dataDir });
  if (!config.disableJobs) startJobs(config.jobIntervalSec);
});
