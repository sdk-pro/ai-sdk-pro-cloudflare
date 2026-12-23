export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const url = new URL("/login?mode=signup", request.url);
  return Response.redirect(url, 303);
}
