import "server-only";

import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import {
  authCookieDomain,
  authCookiePath,
  authUrl,
  isSecureAuthRequest,
  isTrustedAuthOrigin,
  resolveAuthOrigin,
} from "./auth-origin";
import { readCookie } from "./connection-crypto";
import { getPlatformSql } from "./db/client";
import { readConnectedGitHubToken } from "./github-connection";
import { PlatformAuthenticationError } from "./platform-policy";

export const OPENAUTH_ISSUER =
  process.env.OPENAUTH_ISSUER?.trim().replace(/\/+$/, "") ||
  "https://login.ai-sdk.pro";
export const OPENAUTH_CLIENT_ID =
  process.env.OPENAUTH_CLIENT_ID?.trim() || "ai-sdk-pro-platform";

const ACCESS_COOKIE = "aisdkpro_auth_access";
const REFRESH_COOKIE = "aisdkpro_auth_refresh";
const STATE_COOKIE = "aisdkpro_auth_state";
const REDIRECT_COOKIE = "aisdkpro_auth_redirect";
const VERIFIER_COOKIE = "aisdkpro_auth_verifier";
const ACCESS_MAX_AGE = 60 * 60;
const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;

type OpenAuthUser = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  emailVerified: true;
};

type OpenAuthSession = {
  user: OpenAuthUser;
  session: { expiresAt: Date };
  tokens?: { access: string; refresh: string };
};

type OpenAuthTokens = {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
};

function isTimeoutLike(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === "TimeoutError" ||
    error.name === "AbortError" ||
    /timeout|timed out|aborted/i.test(error.message)
  );
}

/**
 * One automatic retry after a fetch-level timeout. The issuer is a separate
 * Worker whose first (cold) hit can take ~16s while later hits take ~0.5s,
 * so the retry almost always lands on a warm issuer. HTTP error responses
 * are returned as-is (never retried) — only thrown fetch errors retry.
 */
async function fetchIssuer(url: string, init: RequestInit, stage: string): Promise<Response> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      if (attempt === 0 && isTimeoutLike(error)) continue;
      throw new Error(`${stage} fetch failed: ${error instanceof Error ? error.message : "unknown"}`);
    }
  }
  throw new Error(`${stage} fetch failed: unknown`);
}

let jwksPromise: Promise<ReturnType<typeof createRemoteJWKSet>> | null = null;
let jwksIssuer = "";

async function getJWKS() {
  if (jwksPromise && jwksIssuer === OPENAUTH_ISSUER) return jwksPromise;
  jwksIssuer = OPENAUTH_ISSUER;
  // The issuer is a separate Worker; its cold-start responses can take well
  // over the defaults (JWKS measured at ~16s on a cold hit), so allow 30s
  // end to end instead of failing the callback on a slow first response.
  const promise = (async () => {
    const response = await fetchIssuer(
      `${OPENAUTH_ISSUER}/.well-known/oauth-authorization-server`,
      { cache: "no-store" },
      "jwks discovery"
    );
    if (!response.ok) throw new Error(`OpenAuth discovery failed (HTTP ${response.status}).`);
    const metadata = (await response.json()) as { jwks_uri?: string; issuer?: string };
    if (!metadata.jwks_uri || metadata.issuer !== OPENAUTH_ISSUER)
      throw new Error("OpenAuth issuer metadata is invalid.");
    return createRemoteJWKSet(new URL(metadata.jwks_uri), { timeoutDuration: 30_000, cacheMaxAge: 60_000 });
  })();
  jwksPromise = promise;
  // Do not cache a rejected discovery for the life of the isolate.
  promise.catch(() => {
    if (jwksPromise === promise) jwksPromise = null;
  });
  return promise;
}

function cookieValue(request: Request, name: string): string | null {
  const value = readCookie(request, name);
  return value ? decodeURIComponent(value) : null;
}

function cookie(
  name: string,
  value: string,
  maxAge: number,
  secure: boolean,
  domain = "",
  path = "/"
) {
  return `${name}=${encodeURIComponent(value)}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}${domain}`;
}

function clearLegacyDomainCookies(request: Request, headers: Headers) {
  // Expire copies scoped to Domain=.ai-sdk.pro from before cookies were
  // pinned to the canonical platform host, so stale duplicates cannot be
  // picked up by readCookie ahead of the current ones.
  const secure = isSecureAuthRequest(request);
  const path = authCookiePath(request);
  for (const name of [ACCESS_COOKIE, REFRESH_COOKIE, STATE_COOKIE, REDIRECT_COOKIE, VERIFIER_COOKIE]) {
    headers.append("Set-Cookie", cookie(name, "", 0, secure, "; Domain=.ai-sdk.pro", path));
  }
}

export function clearAuthCookies(request: Request, headers: Headers) {
  const secure = isSecureAuthRequest(request);
  const domain = authCookieDomain(request);
  const path = authCookiePath(request);
  for (const name of [ACCESS_COOKIE, REFRESH_COOKIE, STATE_COOKIE, REDIRECT_COOKIE, VERIFIER_COOKIE]) {
    headers.append("Set-Cookie", cookie(name, "", 0, secure, domain, path));
  }
  clearLegacyDomainCookies(request, headers);
}

export function setOpenAuthCookies(
  request: Request,
  headers: Headers,
  tokens: { access: string; refresh: string; state?: string }
) {
  const secure = isSecureAuthRequest(request);
  const domain = authCookieDomain(request);
  const path = authCookiePath(request);
  headers.append("Set-Cookie", cookie(ACCESS_COOKIE, tokens.access, ACCESS_MAX_AGE, secure, domain, path));
  headers.append("Set-Cookie", cookie(REFRESH_COOKIE, tokens.refresh, REFRESH_MAX_AGE, secure, domain, path));
  if (tokens.state !== undefined) {
    headers.append("Set-Cookie", cookie(STATE_COOKIE, tokens.state, tokens.state ? 600 : 0, secure, domain, path));
    if (!tokens.state) {
      headers.append("Set-Cookie", cookie(REDIRECT_COOKIE, "", 0, secure, domain, path));
      headers.append("Set-Cookie", cookie(VERIFIER_COOKIE, "", 0, secure, domain, path));
    }
  }
  clearLegacyDomainCookies(request, headers);
}

function parseOpenAuthUser(payload: JWTPayload): OpenAuthUser {
  const properties = payload.properties;
  if (
    payload.type !== "user" ||
    payload.mode !== "access" ||
    !properties ||
    typeof properties !== "object" ||
    Array.isArray(properties)
  ) {
    throw new Error("OpenAuth token has no user subject.");
  }
  const subject = properties as Record<string, unknown>;
  if (typeof subject.id !== "string" || typeof subject.email !== "string")
    throw new Error("OpenAuth token is missing the verified account email.");
  const email = subject.email.trim().toLowerCase();
  if (!email.includes("@")) throw new Error("OpenAuth token email is invalid.");
  return {
    id: subject.id,
    email,
    name: email.split("@")[0] || email,
    image: null,
    emailVerified: true,
  };
}

async function verifyAccessToken(access: string) {
  const keySet = await getJWKS();
  const options = { issuer: OPENAUTH_ISSUER, audience: OPENAUTH_CLIENT_ID } as const;
  let result: Awaited<ReturnType<typeof jwtVerify>> | undefined;
  try {
    result = await jwtVerify(access, keySet, options);
  } catch (error) {
    // Slow/cold JWKS fetch (or a just-rotated key): force one reload + retry.
    // Verification is read-only, so retrying cannot corrupt anything.
    const retryable =
      isTimeoutLike(error) ||
      (error instanceof Error && /no matching key/i.test(error.message));
    if (!retryable) throw error;
    await keySet.reload().catch(() => undefined);
    result = await jwtVerify(access, keySet, options);
  }
  const user = parseOpenAuthUser(result.payload);
  const exp = result.payload.exp;
  if (typeof exp !== "number") throw new Error("OpenAuth token has no expiry.");
  return { user, expiresAt: new Date(exp * 1000), exp };
}

async function refreshTokens(refresh: string): Promise<OpenAuthTokens> {
  const response = await fetchIssuer(
    `${OPENAUTH_ISSUER}/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refresh,
      }),
      cache: "no-store",
    },
    "token refresh"
  );
  if (!response.ok) throw new Error(`OpenAuth refresh token was rejected (HTTP ${response.status}).`);
  const tokens = (await response.json()) as Partial<OpenAuthTokens>;
  if (
    typeof tokens.access_token !== "string" ||
    typeof tokens.refresh_token !== "string"
  ) {
    throw new Error("OpenAuth returned an invalid refreshed session.");
  }
  return tokens as OpenAuthTokens;
}

export async function getManagedSession(
  request: Request,
  refresh = false
): Promise<OpenAuthSession | null> {
  const access = cookieValue(request, ACCESS_COOKIE);
  // The access cookie expires after an hour, long before the refresh cookie.
  // Always fall through to a refresh-token exchange when the access token is
  // missing or invalid instead of reporting the user as signed out on the
  // first request after the hour is up.
  const refreshToken = cookieValue(request, REFRESH_COOKIE);
  if (access) {
    try {
      const verified = await verifyAccessToken(access);
      if (refresh && refreshToken && verified.exp <= Math.floor(Date.now() / 1000) + 120) {
        const tokens = await refreshTokens(refreshToken);
        const refreshed = await verifyAccessToken(tokens.access_token);
        return {
          user: refreshed.user,
          session: { expiresAt: refreshed.expiresAt },
          tokens: { access: tokens.access_token, refresh: tokens.refresh_token },
        };
      }
      return { user: verified.user, session: { expiresAt: verified.expiresAt } };
    } catch {
      // Expired or invalid access token: try the refresh token below.
    }
  }
  if (!refreshToken) return null;
  try {
    const tokens = await refreshTokens(refreshToken);
    const verified = await verifyAccessToken(tokens.access_token);
    return {
      user: verified.user,
      session: { expiresAt: verified.expiresAt },
      tokens: { access: tokens.access_token, refresh: tokens.refresh_token },
    };
  } catch {
    return null;
  }
}

export async function getSessionUser(request: Request) {
  const session = await getManagedSession(request);
  return session?.user ?? null;
}

export async function requireSessionUser(request: Request) {
  const user = await getSessionUser(request);
  if (!user) throw new PlatformAuthenticationError();
  return user;
}

export class GitHubConnectionRequiredError extends Error {
  constructor(message = "Connect GitHub in account settings.") {
    super(message);
    this.name = "GitHubConnectionRequiredError";
  }
}

export async function getGitHubAccessToken(_request: Request, userId: string) {
  const token = await readConnectedGitHubToken(userId);
  if (!token) throw new GitHubConnectionRequiredError();
  return token;
}

export function publicUser(value: OpenAuthUser) {
  return {
    id: value.id,
    name: value.name,
    email: value.email,
    image: value.image,
    emailVerified: true,
  };
}

export async function beginOpenAuth(
  request: Request,
  provider: "github" | "password",
  redirectTo = "/"
) {
  if (!isTrustedAuthOrigin(request)) throw new Error("This sign-in origin is not allowed.");
  const safeRedirect = redirectTo.startsWith("/") && !redirectTo.startsWith("//")
    ? redirectTo
    : "/";
  const state = crypto.randomUUID();
  // PKCE: this is a public client (no client secret), so the code exchange
  // proves possession with the verifier kept in an HttpOnly cookie.
  const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = Buffer.from(digest).toString("base64url");
  const redirectURI = authUrl(request, "/api/auth/callback").toString();
  const authorize = new URL(`${OPENAUTH_ISSUER}/authorize`);
  authorize.searchParams.set("client_id", OPENAUTH_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", redirectURI);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("provider", provider);
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("code_challenge", challenge);
  authorize.searchParams.set("code_challenge_method", "S256");
  const headers = new Headers();
  const secure = isSecureAuthRequest(request);
  const domain = authCookieDomain(request);
  const path = authCookiePath(request);
  headers.append("Set-Cookie", cookie(STATE_COOKIE, state, 600, secure, domain, path));
  headers.append("Set-Cookie", cookie(REDIRECT_COOKIE, safeRedirect, 600, secure, domain, path));
  headers.append("Set-Cookie", cookie(VERIFIER_COOKIE, verifier, 600, secure, domain, path));
  return { url: authorize.toString(), state, redirectTo: safeRedirect, headers, redirectURI };
}

export function readCodeVerifier(request: Request) {
  return cookieValue(request, VERIFIER_COOKIE);
}

/**
 * Browser entry point for /login (and /signup): sends the user straight to
 * the OpenAuth UI on the login domain, carrying the state/PKCE cookies that
 * /api/auth/callback needs. `?provider=github` selects GitHub; the default
 * is the OpenAuth password UI.
 */
export async function openAuthLoginRedirect(request: Request) {
  const headers = new Headers();
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  // Break the loop: a failed callback lands here with ?auth_error=1 (an
  // expired session with ?expired=1). Starting a fresh OpenAuth flow
  // automatically would bounce platform -> login.ai-sdk.pro -> callback ->
  // /login forever when the callback keeps failing, leaving the browser
  // spinning on a blank page. Show a static page with a manual retry instead.
  const params = new URL(request.url).searchParams;
  const redirectTo = validateCallbackRedirect(params.get("redirectTo"), request);
  const startUrl = (github: boolean) => {
    const qs = new URLSearchParams({ start: "1" });
    if (github) qs.set("provider", "github");
    if (redirectTo !== "/") qs.set("redirectTo", redirectTo);
    return authUrl(request, `/login?${qs.toString()}`).toString();
  };
  const authError = params.get("auth_error");
  const failure = authError ? "auth_error" : params.get("expired") === "1" ? "expired" : null;
  if (failure) {
    const codeMessages: Record<string, string> = {
      state: "ข้อมูลยืนยันการเข้าสู่ระบบไม่ตรงกัน (state)",
      token: "แลก token กับตัวล็อกอินไม่ผ่าน (token)",
      verify: "ตรวจลายเซ็นไม่ผ่าน (verify)",
      server_error: "ตัวล็อกอินติดต่อผู้ให้บริการภายนอกไม่ได้ (server_error)",
    };
    const message =
      failure === "expired"
        ? "Session หมดอายุแล้ว กรุณาเข้าสู่ระบบอีกครั้ง<br>Your session has expired. Please sign in again."
        : `${codeMessages[authError ?? ""] ?? "เข้าสู่ระบบไม่สำเร็จ อาจเกิดจากคุกกี้หมดอายุหรือถูกเคลียร์ระหว่างทาง"}<br>Sign-in did not complete — please try again.`;
    const retry = startUrl(false);
    return new Response(
      `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in — ai-sdk.pro</title></head><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:1rem;text-align:center"><main><p>${message}</p><p><a href="${retry}">เข้าสู่ระบบอีกครั้ง · Sign in again</a></p></main></body></html>`,
      { status: 200, headers: new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }) }
    );
  }
  if (params.get("start") !== "1") {
    return new Response(
      `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>เข้าสู่ระบบ — ai-sdk.pro</title></head><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:1rem;text-align:center"><main><h1>เข้าสู่ระบบ</h1><p><a href="${startUrl(false)}">เข้าสู่ระบบด้วยอีเมล</a></p></main></body></html>`,
      { status: 200, headers: new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }) }
    );
  }
  try {
    const provider = params.get("provider") === "github" ? "github" : "password";
    const flow = await beginOpenAuth(request, provider, redirectTo);
    const flowCookies =
      typeof (flow.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie ===
      "function"
        ? (flow.headers as Headers & { getSetCookie: () => string[] }).getSetCookie()
        : [flow.headers.get("Set-Cookie")].filter(Boolean) as string[];
    for (const flowCookie of flowCookies) headers.append("Set-Cookie", flowCookie);
    headers.set("Location", flow.url);
  } catch (error) {
    console.error("[auth] Unable to start the OpenAuth flow.", error);
    headers.set("Location", authUrl(request, "/").toString());
  }
  return new Response(null, { status: 303, headers });
}

export function readOAuthState(request: Request) {
  return cookieValue(request, STATE_COOKIE);
}

/** Safe post-login path captured when the flow began (falls back to "/"). */
export function readCallbackRedirect(request: Request) {
  return validateCallbackRedirect(cookieValue(request, REDIRECT_COOKIE), request);
}

export function validateCallbackRedirect(input: string | null, request: Request) {
  if (!input || !input.startsWith("/") || input.startsWith("//")) return "/";
  const candidate = new URL(input, authUrl(request, "/"));
  return candidate.origin === resolveAuthOrigin(request)
    ? candidate.pathname + candidate.search + candidate.hash
    : "/";
}

export async function exchangeOpenAuthCode(code: string, redirectURI: string, verifier = "") {
  const body = new URLSearchParams({
    code,
    redirect_uri: redirectURI,
    grant_type: "authorization_code",
    client_id: OPENAUTH_CLIENT_ID,
  });
  if (verifier) body.set("code_verifier", verifier);
  const response = await fetchIssuer(
    `${OPENAUTH_ISSUER}/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      cache: "no-store",
    },
    "token exchange"
  );
  if (!response.ok) throw new Error(`OpenAuth authorization code was rejected (HTTP ${response.status}).`);
  const tokens = (await response.json()) as Partial<OpenAuthTokens>;
  if (typeof tokens.access_token !== "string" || typeof tokens.refresh_token !== "string")
    throw new Error("OpenAuth returned an invalid session.");
  return { access: tokens.access_token, refresh: tokens.refresh_token };
}

export function allowedCallbackState(request: Request) {
  return readOAuthState(request);
}

/**
 * Best-effort sync of the OpenAuth user into the Neon `user` table so rows
 * exist for joins/FKs and admin views. Login must never fail because the
 * database is unreachable, so errors are only logged.
 */
async function syncOpenAuthUser(user: OpenAuthUser): Promise<void> {
  try {
    const sql = getPlatformSql();
    if (!sql) return;
    await sql`INSERT INTO aisdk_pro."user" (id, name, email, email_verified, image, created_at, updated_at)
      VALUES (${user.id}, ${user.name}, ${user.email}, true, ${user.image}, now(), now())
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email,
        email_verified = true, image = EXCLUDED.image, updated_at = now()`;
  } catch (error) {
    console.error("[auth] user sync failed", error instanceof Error ? error.message : "unknown");
  }
}

export async function verifyOpenAuthTokens(tokens: { access: string; refresh: string }) {
  const verified = await verifyAccessToken(tokens.access);
  await syncOpenAuthUser(verified.user);
  return { ...verified, tokens };
}
