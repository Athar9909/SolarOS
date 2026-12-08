// Structured logger. Never pass customer PII (names, phones, emails) into log fields.
type Fields = Record<string, unknown>;
function emit(level: string, msg: string, fields: Fields = {}) {
  if (process.env.LOG_SILENT === 'true') return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields });
  if (level === 'error') console.error(line);
  else console.log(line);
}
export const log = {
  info: (msg: string, f?: Fields) => emit('info', msg, f),
  warn: (msg: string, f?: Fields) => emit('warn', msg, f),
  error: (msg: string, f?: Fields) => emit('error', msg, f),
};
