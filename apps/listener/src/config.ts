/** Environment configuration, validated once at startup. */

import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** Repository root (apps/listener/src → ../../..), so relative paths don't depend on the cwd pnpm uses. */
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required (copy .env.example to .env)'),
  DATA_DIR: z.string().default('./data'),
  // Safe default: nothing is stored until a chat is explicitly tracked.
  CAPTURE_MODE: z.enum(['all', 'allowlist']).default('allowlist'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  MEDIA_MAX_MB: z.coerce.number().positive().default(64),
  // 0 disables the endpoint.
  HEALTH_PORT: z.coerce.number().int().min(0).max(65535).default(4100),
});

/** Validated runtime configuration. */
export interface Config {
  databaseUrl: string;
  /** Absolute path holding auth state and media. */
  dataDir: string;
  captureMode: 'all' | 'allowlist';
  logLevel: z.infer<typeof EnvSchema>['LOG_LEVEL'];
  /** Media larger than this (bytes) is not downloaded. */
  mediaMaxBytes: number;
  /** Port of the local health endpoint; 0 = disabled. */
  healthPort: number;
}

/**
 * Loads `<repo>/.env` if present, validates the environment and resolves paths.
 * Throws with a readable message listing every invalid variable.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  if (env === process.env) {
    try {
      process.loadEnvFile(join(REPO_ROOT, '.env'));
    } catch {
      // No .env file: rely on the real environment.
    }
  }
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  const { DATABASE_URL, DATA_DIR, CAPTURE_MODE, LOG_LEVEL, MEDIA_MAX_MB, HEALTH_PORT } =
    parsed.data;
  return {
    databaseUrl: DATABASE_URL,
    dataDir: isAbsolute(DATA_DIR) ? DATA_DIR : resolve(REPO_ROOT, DATA_DIR),
    captureMode: CAPTURE_MODE,
    logLevel: LOG_LEVEL,
    mediaMaxBytes: Math.round(MEDIA_MAX_MB * 1024 * 1024),
    healthPort: HEALTH_PORT,
  };
}
