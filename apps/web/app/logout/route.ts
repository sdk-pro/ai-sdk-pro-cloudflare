import { getAuth } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const signOutUrl = new URL("/api/auth/sign-out", request.url);
  const signOut = await getAuth().handler(
    new Request(signOutUrl, { method: "POST", headers: request.headers })
  );
  const headers = new Headers({
    Location: new URL("/", request.url).toString(),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  const getSetCookie = (signOut.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (getSetCookie) {
    for (const cookie of getSetCookie.call(signOut.headers)) headers.append("Set-Cookie", cookie);
  } else {
    const cookie = signOut.headers.get("Set-Cookie");
    if (cookie) headers.append("Set-Cookie", cookie);
  }
  return new Response(null, { status: 303, headers });
}
