/**
 * Origin, base-path and cookie scoping helpers for the OpenAuth flow.
 *
 * The platform runs on several hostnames (the canonical domains, Cloudflare
 * Workers preview deployments and local development) and can be mounted under
 * a reverse-proxy path prefix. Redirect URIs, `Set-Cookie` scopes and post-login
 * redirects all have to agree with the URL the browser actually sees, otherwise
 * the OAuth state/PKCE cookies are not sent back and the callback is rejected.
 */

const LOOPBACK_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "[::1]",
  "::1",
  "0.0.0.0",
]);

// Hosts that belong to the deployment: the canonical website plus every
// dynamic subdomain of our own zone. The Workers preview host used by
// Cloudflare (`<preview>-platform-ai-sdk-pro-next.ai-sdk-pro.workers.dev`)
// lives under the account subdomain, so it is matched by suffix as well.
const EXACT_HOSTS = new Set([
  "ai-sdk.pro",
  "www.ai-sdk.pro",
  "platform.ai-sdk.pro",
  "www.platform.ai-sdk.pro",
]);
const HOST_SUFFIXES = [".ai-sdk.pro", ".ai-sdk-pro.workers.dev"];

function firstHeader(value: string | null): string {
  return value?.split(",")[0]?.trim() ?? "";
}

function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.$/, "");
}

export function isTrustedAuthHostname(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  if (!host) return false;
  if (EXACT_HOSTS.has(host) || LOOPBACK_HOSTS.has(host)) return true;
  return HOST_SUFFIXES.some(suffix => host.endsWith(suffix));
}

function extraTrustedOrigins(): string[] {
  return (process.env.APP_ORIGINS ?? "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);
}

/**
 * The public origin for this request. Behind a reverse proxy `request.url` can
 * describe an internal address, so honour the forwarded host/protocol when the
 * deployment explicitly trusts the proxy.
 */
export function resolveAuthOrigin(request: Request): string {
  let incoming: URL;
  try {
    incoming = new URL(request.url);
  } catch {
    return process.env.PLATFORM_URL?.trim().replace(/\/+$/, "") || "http://localhost:3000";
  }

  if (process.env.TRUST_PROXY === "true") {
    const forwardedHost = firstHeader(request.headers.get("x-forwarded-host"));
    const forwardedProto = firstHeader(request.headers.get("x-forwarded-proto"));
    if (forwardedHost) {
      const protocol = forwardedProto === "http" ? "http" : "https";
      try {
        const candidate = new URL(`${protocol}://${forwardedHost}`);
        if (
          isTrustedAuthHostname(candidate.hostname) &&
          (candidate.protocol === "https:" || LOOPBACK_HOSTS.has(candidate.hostname))
        ) {
          return candidate.origin;
        }
      } catch {
        // Fall back to the request URL below.
      }
    }
  }

  return incoming.origin;
}

export function isTrustedAuthOrigin(request: Request): boolean {
  const origin = resolveAuthOrigin(request);
  try {
    const parsed = new URL(origin);
    if (isTrustedAuthHostname(parsed.hostname)) return true;
    return extraTrustedOrigins().includes(parsed.origin);
  } catch {
    return false;
  }
}

/** Normalize a configured/forwarded prefix to `""` or `/some/path`. */
export function normalizeBasePath(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || trimmed === "/") return "";
  const withLeadingSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeadingSlash.replace(/\/+$/, "");
}

/**
 * Public mount point of the app, e.g. `/z-ey3eiei/platform.ai-sdk.pro-next`.
 * Prefer the explicit `PLATFORM_BASE_PATH` setting and otherwise accept the
 * conventional `X-Forwarded-Prefix` header when the proxy is trusted.
 */
export function resolveAuthBasePath(request: Request): string {
  const configured = normalizeBasePath(process.env.PLATFORM_BASE_PATH);
  if (configured) return configured;
  if (process.env.TRUST_PROXY === "true") {
    const forwarded = normalizeBasePath(firstHeader(request.headers.get("x-forwarded-prefix")));
    if (forwarded) return forwarded;
  }
  return "";
}

/** Cookie `Path` that keeps the auth cookies scoped to the mounted app. */
export function authCookiePath(request: Request): string {
  return resolveAuthBasePath(request) || "/";
}

/** Build an externally visible URL for a platform path (base path aware). */
export function authUrl(request: Request, pathname: string): URL {
  const base = resolveAuthBasePath(request);
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const alreadyMounted = base !== "" && (path === base || path.startsWith(`${base}/`));
  return new URL(alreadyMounted ? path : `${base}${path}`, resolveAuthOrigin(request));
}

/**
 * Cookie domain scope: pinned to the canonical platform host only.
 * Preview deployments (`*.workers.dev`) and local development stay
 * host-only (no Domain attribute).
 */
export function authCookieDomain(request: Request): string {
  try {
    const hostname = normalizeHostname(new URL(resolveAuthOrigin(request)).hostname);
    if (hostname === "platform.ai-sdk.pro") {
      return "; Domain=platform.ai-sdk.pro";
    }
  } catch {
    // Host-only cookies are still correct when the origin cannot be parsed.
  }
  return "";
}

export function isSecureAuthRequest(request: Request): boolean {
  try {
    return new URL(resolveAuthOrigin(request)).protocol === "https:";
  } catch {
    return false;
  }
}
