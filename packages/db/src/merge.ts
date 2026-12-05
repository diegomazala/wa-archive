/**
 * Postgres rejects an `INSERT … ON CONFLICT DO UPDATE` that touches the same row twice, so rows
 * sharing a key inside one batch must be merged in memory first.
 */

/**
 * Merges items with the same key. Later items win field by field, but `null`/`undefined` never
 * overwrites a known value (an event that doesn't mention a name must not erase it).
 */
export function mergeByKey<T extends object>(items: readonly T[], keyOf: (item: T) => string): T[] {
  const merged = new Map<string, T>();
  for (const item of items) {
    const key = keyOf(item);
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, { ...item });
      continue;
    }
    const next: Record<string, unknown> = { ...(existing as Record<string, unknown>) };
    for (const [field, value] of Object.entries(item)) {
      if (value !== null && value !== undefined) next[field] = value;
    }
    merged.set(key, next as T);
  }
  return [...merged.values()];
}
