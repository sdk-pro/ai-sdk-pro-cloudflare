import { openAuthLoginRedirect } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Registration happens inside the OpenAuth password UI (it has its own
// register flow), so /signup goes straight there.
export const GET = openAuthLoginRedirect;
