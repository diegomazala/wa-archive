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
});

/** Validated runtime configuration. */
export interface Config {
  databaseUrl: string;
  /** Absolute path holding auth state and media. */
  dataDir: string;
  captureMode: 'all' | 'allowlist';
  logLevel: z.infer<typeof EnvSchema>['LOG_LEVEL'];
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
  const { DATABASE_URL, DATA_DIR, CAPTURE_MODE, LOG_LEVEL } = parsed.data;
  return {
    databaseUrl: DATABASE_URL,
    dataDir: isAbsolute(DATA_DIR) ? DATA_DIR : resolve(REPO_ROOT, DATA_DIR),
    captureMode: CAPTURE_MODE,
    logLevel: LOG_LEVEL,
  };
}
