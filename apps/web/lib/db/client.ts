import "server-only";

import { getCloudflareContext } from "@opennextjs/cloudflare";
import postgres from "postgres";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { dbSchema } from "./schema";

export type PlatformDatabase = PostgresJsDatabase<typeof dbSchema>;
export type PlatformSql = ReturnType<typeof postgres>;

// Kept only so tests can end the most recent client. Production code must
// NOT reuse a client across requests: Workers I/O objects (sockets) are
// bound to the request that created them, and touching them from a later
// request fails with "Cannot perform I/O on behalf of a different request".
// Hyperdrive makes per-request clients cheap (local proxy, origin pooling
// handled by Cloudflare), so create a fresh client on every call.
let lastClient: PlatformSql | null = null;

/**
 * Hyperdrive binding (when configured in wrangler.jsonc) is the reliable
 * path from Workers to Postgres: Cloudflare terminates TLS and pools origin
 * connections. Direct TCP+TLS via postgres.js hangs in the Workers runtime,
 * so prefer the binding whenever it is present.
 */
function hyperdriveConnectionString(): string | null {
  try {
    const env = getCloudflareContext().env as unknown as {
      HYPERDRIVE?: { connectionString?: unknown };
    };
    const value = env?.HYPERDRIVE?.connectionString;
    return typeof value === "string" && value.trim() ? value.trim() : null;
  } catch {
    return null; // Outside the Workers/OpenNext runtime (local dev, tests).
  }
}

function resolveDatabaseUrl(): { url: string; viaHyperdrive: boolean } | null {
  const hyperdrive = hyperdriveConnectionString();
  if (hyperdrive) return { url: hyperdrive, viaHyperdrive: true };
  const url =
    process.env.NEON_DATABASE_URL?.trim() ||
    process.env.NEON_DATABEAS?.trim() ||
    process.env.PLATFORM_DATABASE_URL?.trim() ||
    process.env.DATABASE_URL?.trim();
  return url ? { url, viaHyperdrive: false } : null;
}

export function getPlatformSql(): PlatformSql | null {
  const resolved = resolveDatabaseUrl();
  if (!resolved) return null;
  const { url, viaHyperdrive } = resolved;
  const client = viaHyperdrive
    ? postgres(url, { prepare: false, max: 3, idle_timeout: 5 })
    : postgres(url, { prepare: false, max: 3, idle_timeout: 5, ssl: "verify-full" });
  lastClient = client;
  return client;
}

export function getPlatformDb(): PlatformDatabase | null {
  const sql = getPlatformSql();
  if (!sql) return null;
  return drizzle(sql, { schema: dbSchema });
}

export async function resetDatabaseClientsForTests(): Promise<void> {
  const previous = lastClient;
  lastClient = null;
  if (previous) await previous.end({ timeout: 0 });
}
