import {
  allowedCallbackState,
  beginOpenAuth,
  clearAuthCookies,
  exchangeOpenAuthCode,
  getManagedSession,
  readCallbackRedirect,
  readCodeVerifier,
  setOpenAuthCookies,
  verifyOpenAuthTokens,
} from "@/lib/auth";
import { authUrl, resolveAuthOrigin } from "@/lib/auth-origin";
import { isTrustedMutationOrigin, jsonError, noStoreHeaders } from "@/lib/platform-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ all?: string[] }> };

function redirectResponse(request: Request, path: string, headers = new Headers()) {
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Location", authUrl(request, path).toString());
  return new Response(null, { status: 303, headers });
}

async function handle(request: Request, context: Context) {
  const path = (await context.params).all?.join("/") ?? "";
  if (request.method === "POST" && !isTrustedMutationOrigin(request))
    return jsonError("Invalid request origin.", 403);

  // Legacy callback URLs (BetterAuth-era and the previously deployed
  // direct-GitHub build) are remapped onto the single OpenAuth callback.
  // The authorize step always registers /api/auth/callback as redirect_uri,
  // so the token exchange below must use that URL regardless of the alias
  // GitHub was originally pointed at.
  if (
    request.method === "GET" &&
    (path === "github/callback" || path === "callback/github")
  ) {
    const target = authUrl(request, "/api/auth/callback");
    target.search = new URL(request.url).search;
    return redirectResponse(request, target.pathname + target.search);
  }

  if (path === "callback" && request.method === "GET") {
    const url = new URL(request.url);
    const headers = new Headers();
    try {
      const expectedState = allowedCallbackState(request);
      const state = url.searchParams.get("state");
      const code = url.searchParams.get("code");
      if (url.searchParams.has("error") || !expectedState || !state || state !== expectedState || !code || code.length > 2048)
        throw new Error("Invalid OAuth callback state.");
      const redirectURI = authUrl(request, "/api/auth/callback").toString();
      const tokens = await exchangeOpenAuthCode(code, redirectURI, readCodeVerifier(request) ?? "");
      await verifyOpenAuthTokens(tokens);
      setOpenAuthCookies(request, headers, { ...tokens, state: "" });
      return redirectResponse(request, readCallbackRedirect(request), headers);
    } catch (error) {
      // Server-side only: state/verifier cookies missing or mismatched (proxy
      // or cookie-scope problem) vs. the token exchange being rejected.
      console.error("[auth] callback failed", {
        reason: error instanceof Error ? error.message : "unknown",
        hasExpectedState: Boolean(allowedCallbackState(request)),
        hasState: url.searchParams.has("state"),
        hasCode: url.searchParams.has("code"),
        hasVerifier: Boolean(readCodeVerifier(request)),
        origin: resolveAuthOrigin(request),
      });
      clearAuthCookies(request, headers);
      const reason = error instanceof Error ? error.message : "";
      const issuerError = url.searchParams.get("error");
      const errorCode = issuerError && /^[a-z_]+$/.test(issuerError)
        ? issuerError
        : reason.includes("Invalid OAuth callback state")
        ? "state"
        : reason.includes("token exchange") || reason.includes("authorization code was rejected")
          ? "token"
          : /signature|no matching key|JWKS|discovery|unexpected kid/i.test(reason)
            ? "verify"
            : "other";
      return redirectResponse(request, `/login?auth_error=${errorCode}`, headers);
    }
  }

  if (path === "get-session" && (request.method === "GET" || request.method === "POST")) {
    try {
      const session = await getManagedSession(request, true);
      const headers = noStoreHeaders();
      if (session?.tokens)
        setOpenAuthCookies(request, headers, { ...session.tokens });
      return Response.json(
        {
          user: session?.user ?? null,
          expiresAt: session?.session.expiresAt.toISOString() ?? null,
        },
        { headers }
      );
    } catch {
      return Response.json({ user: null, expiresAt: null }, { headers: noStoreHeaders() });
    }
  }

  if (path === "sign-out" && request.method === "POST") {
    const headers = noStoreHeaders();
    clearAuthCookies(request, headers);
    return Response.json({ success: true }, { headers });
  }

  if (
    (path === "sign-in/social" ||
      path === "sign-in/email" ||
      path === "sign-up/email" ||
      // Legacy password-help endpoints start the OpenAuth password flow,
      // whose UI owns forgot/reset-password.
      path === "request-password-reset" ||
      path === "send-verification-email") &&
    request.method === "POST"
  ) {
    let input: Record<string, unknown> = {};
    try {
      const body = await request.json();
      if (!body || typeof body !== "object" || Array.isArray(body))
        return jsonError("Invalid sign-in request.", 400);
      input = body as Record<string, unknown>;
    } catch {
      return jsonError("Invalid sign-in request.", 400);
    }

    const provider =
      path === "sign-in/social"
        ? input.provider === "github" ? "github" : null
        : "password";
    if (!provider) return jsonError("Only GitHub sign-in is available.", 400);

    const callbackURL = typeof input.callbackURL === "string" ? input.callbackURL : "/";
    let redirectTo = "/";
    try {
      const candidate = new URL(callbackURL, authUrl(request, "/"));
      if (candidate.origin === resolveAuthOrigin(request))
        redirectTo = candidate.pathname + candidate.search + candidate.hash;
    } catch {
      return jsonError("Invalid sign-in redirect.", 400);
    }

    try {
      const flow = await beginOpenAuth(request, provider, redirectTo);
      const headers = noStoreHeaders();
      const flowCookies =
        typeof (flow.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie ===
        "function"
          ? (flow.headers as Headers & { getSetCookie: () => string[] }).getSetCookie()
          : [flow.headers.get("Set-Cookie")].filter(Boolean) as string[];
      for (const flowCookie of flowCookies) headers.append("Set-Cookie", flowCookie);
      return Response.json({ url: flow.url }, { headers });
    } catch {
      return jsonError("OpenAuth is not available for this site.", 503);
    }
  }

  if (path === "reset-password" && request.method === "POST")
    return jsonError("Password reset is handled by OpenAuth; continue there to reset your password.", 400);

  if (path === "verify-email" && request.method === "GET")
    return redirectResponse(request, "/login");

  return jsonError("Unsupported authentication operation.", 404);
}

export const GET = handle;
export const POST = handle;
