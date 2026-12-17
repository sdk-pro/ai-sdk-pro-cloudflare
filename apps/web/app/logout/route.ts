import { clearAuthCookies } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Clearing the platform session cookies, then handing over to the issuer
// logout page which confirms the sign-out to the user.
export async function GET(request: Request) {
  const headers = new Headers();
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  clearAuthCookies(request, headers);
  headers.set("Location", "https://login.ai-sdk.pro/logout");
  return new Response(null, { status: 303, headers });
}
