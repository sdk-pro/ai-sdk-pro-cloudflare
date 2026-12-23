export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const source = new URL(request.url);
  const target = new URL("/login", source.origin);
  const redirectTo = source.searchParams.get("redirectTo");
  if (redirectTo?.startsWith("/") && !redirectTo.startsWith("//"))
    target.searchParams.set("redirectTo", redirectTo);
  return Response.redirect(target, 303);
}
