import { getPlatformSql } from "@/lib/db/client";
import { getPlatformConfig, noStoreHeaders, platformStatus, resolvePublicOrigin } from "@/lib/platform-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function databaseReachable(): Promise<boolean> {
  const sql = getPlatformSql();
  if (!sql) return false;
  try {
    await sql`SELECT 1`;
    return true;
  } catch (error) {
    const cause = (error as { cause?: unknown })?.cause;
    console.error(
      "[db-status] ping failed",
      `${error instanceof Error ? error.message : "unknown"}${cause instanceof Error ? ` | cause: ${cause.message}` : ""}`
    );
    return false;
  }
}

export async function GET(request: Request) {
  const configured = Boolean(getPlatformSql());
  const config = getPlatformConfig();
  const relayRaw = process.env.GITHUB_RELAY_URL?.trim().replace(/\/+$/, "");
  let relayHost: string | null = null;
  if (relayRaw) {
    try {
      relayHost = new URL(/^https?:\/\//i.test(relayRaw) ? relayRaw : `https://${relayRaw}`).host;
    } catch {
      relayHost = "invalid";
    }
  }
  return Response.json(
    {
      ...platformStatus(),
      database: { configured, reachable: await databaseReachable() },
      // Client ID is a public identifier (present in every authorize URL);
      // reporting it lets the owner verify the Worker is configured with the
      // intended OAuth app without unmasking secrets in the dashboard.
      github: {
        configured: config.githubConfigured,
        clientId: config.githubClientId || null,
        appSlug: config.githubAppSlug,
        callbackUrl: new URL("/api/connections/github/callback", resolvePublicOrigin(request, config)).toString(),
        relayConfigured: Boolean(process.env.GITHUB_RELAY_URL?.trim() && process.env.GITHUB_RELAY_SECRET?.trim()),
        relayHost,
      },
    },
    { headers: noStoreHeaders() }
  );
}
