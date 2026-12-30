import { logger } from '@/shared/logging/logger';

export interface SwitchboardLogger {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  debug: (...args: unknown[]) => void;
  diag: (...args: unknown[]) => void;
}

export function createLogger(scope: string): SwitchboardLogger {
  const prefix = `[Switchboard:${scope}]`;
  return {
    info: (...args) => logger.info(prefix, ...args),
    warn: (...args) => logger.warn(prefix, ...args),
    error: (...args) => logger.error(prefix, ...args),
    debug: (...args) => logger.debug(prefix, ...args),
    diag: (...args) => logger.debug(prefix, ...args),
  };
}
