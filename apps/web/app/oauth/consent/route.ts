import { openAuthLoginRedirect } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Legacy platform-registration entry point: straight to the OpenAuth UI.
export const GET = openAuthLoginRedirect;
