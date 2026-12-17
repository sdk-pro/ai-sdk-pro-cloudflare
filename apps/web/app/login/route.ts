import { openAuthLoginRedirect } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The old login page is gone: /login sends the browser straight to the
// OpenAuth UI on login.ai-sdk.pro (password by default, GitHub with
// ?provider=github). The callback lands on /api/auth/callback.
export const GET = openAuthLoginRedirect;
