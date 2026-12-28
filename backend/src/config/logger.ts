import pino, {type Logger as PinoLogger} from 'pino';

export type Logger = PinoLogger;

export function createLogger(service: string, level?: string): Logger {
  return pino({
    level: level ?? process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
    base: {service},
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
