import type { Ctx } from './services/core.js';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      ctx?: Ctx;
    }
  }
}

export {};
