import { eq } from "drizzle-orm";
import { requireSessionUser } from "@/lib/auth";
import { getPlatformDb } from "@/lib/db/client";
import { account } from "@/lib/db/schema";
import {
  noStoreHeaders,
  jsonError,
  safePlatformError,
} from "@/lib/platform-policy";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const user = await requireSessionUser(request);
    const db = getPlatformDb();
    if (!db) return jsonError("Account storage is unavailable.", 503);
    const linked = await db
      .select({ providerId: account.providerId })
      .from(account)
      .where(eq(account.userId, user.id));
    return Response.json(
      {
        github: linked.some(row => row.providerId === "github-repository"),
        githubLogin: linked.some(row => row.providerId === "github"),
        password: linked.some(row => row.providerId === "credential"),
        authProvider: "openauth",
        emailVerified: true,
        email: user.email,
      },
      { headers: noStoreHeaders() }
    );
  } catch (error) {
    console.error("[connected-accounts] GET failed", `${error instanceof Error ? error.message : "unknown"}${(error as { cause?: unknown })?.cause instanceof Error ? ` | cause: ${((error as { cause: Error }).cause.message)}` : ""}`);
    const safe = safePlatformError(error);
    return jsonError(safe.message, safe.status);
  }
}
