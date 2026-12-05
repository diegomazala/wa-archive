/** Structured logging (pino). Pretty output in a terminal, JSON otherwise. */

import pino, { type Logger } from 'pino';

export type { Logger };

/** Creates the root logger. */
export function createLogger(level: string): Logger {
  return pino({
    level,
    ...(process.stdout.isTTY && {
      transport: {
        target: 'pino-pretty',
        options: { translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' },
      },
    }),
  });
}
