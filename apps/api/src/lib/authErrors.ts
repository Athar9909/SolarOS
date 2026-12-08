import { AppError } from './errors.js';

export const unauthorizedErr = () => new AppError(401, 'UNAUTHENTICATED', 'Please sign in');
export const tooMany = () => new AppError(429, 'RATE_LIMITED', 'Too many sign-in attempts. Try again in 15 minutes.');
