import type { NextConfig } from 'next';

/**
 * Workspace packages ship TypeScript source, so Next transpiles them.
 * `pg` stays external: it is a Node driver with optional native bindings.
 */
const config: NextConfig = {
  transpilePackages: ['@wa-archive/core', '@wa-archive/db', '@wa-archive/storage'],
  serverExternalPackages: ['pg'],
  poweredByHeader: false,
};

export default config;
