import "server-only";

const GITHUB_API_ORIGIN = "https://api.github.com";
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 20_000;

export class GitHubPermissionError extends Error {
  constructor(message = "GitHub access was denied.") {
    super(message);
    this.name = "GitHubPermissionError";
  }
}
export class GitHubRateLimitError extends Error {
  constructor() {
    super("GitHub is rate limiting requests.");
    this.name = "GitHubRateLimitError";
  }
}
export class PlatformRequestTimeoutError extends Error {
  constructor() {
    super("The GitHub request timed out.");
    this.name = "PlatformRequestTimeoutError";
  }
}

function githubRelayBase(): string | null {
  const raw = process.env.GITHUB_RELAY_URL?.trim().replace(/\/+$/, "");
  const secret = process.env.GITHUB_RELAY_SECRET?.trim();
  if (!raw || !secret) return null;
  // Tolerate a bare hostname ("relay.ai-sdk.pro") in dashboard settings.
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

/**
 * Fetch a github.com / api.github.com URL. Direct fetch from Workers to
 * GitHub currently fails TLS handshakes (Cloudflare 525/502 on every
 * request shape), so when GITHUB_RELAY_URL + GITHUB_RELAY_SECRET are set,
 * route through the VPS relay (relay/server.mjs) which egresses directly.
 * The relay returns GitHub's status and body verbatim.
 */
async function fetchViaRelay(relay: string, path: string, init: RequestInit): Promise<Response> {
  const bases = [relay];
  try {
    const parsed = new URL(relay);
    if (parsed.protocol === "https:") bases.push(`http://${parsed.host}`);
  } catch {
    // Keep the original base only; the fetch below will surface the error.
  }
  let last: Response | null = null;
  for (const base of bases) {
    const response = await fetch(`${base}${path}`, init);
    const text = await response.text();
    last = new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
    if (!(response.status >= 500 && /^error code:\s*5\d\d/.test(text.trim()))) return last;
    console.error("[github-relay] edge error via", base, response.status, "retrying next scheme if available");
  }
  return last as Response;
}

export async function fetchGithub(url: string, init: RequestInit = {}): Promise<Response> {
  const relay = githubRelayBase();
  if (!relay) return fetch(url, init);
  const target = new URL(url);
  const headers = new Headers(init.headers);
  headers.set("X-Relay-Secret", process.env.GITHUB_RELAY_SECRET?.trim() as string);
  if (target.hostname === "github.com" && target.pathname === "/login/oauth/access_token") {
    let payload: unknown = null;
    try {
      payload = JSON.parse(typeof init.body === "string" ? init.body : "");
    } catch {
      payload = null;
    }
    return fetchViaRelay(relay, "/auth/token-exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Relay-Secret": headers.get("X-Relay-Secret") as string },
      body: JSON.stringify(payload),
      signal: init.signal ?? undefined,
    });
  }
  if (target.hostname === "api.github.com") {
    return fetchViaRelay(relay, `/github-api${target.pathname}${target.search}`, {
      ...init,
      headers,
      signal: init.signal ?? undefined,
    });
  }
  return fetch(url, init);
}

export async function githubRequest<T>(
  path: string,
  accessToken: string,
  signal?: AbortSignal
): Promise<T> {
  const url = new URL(path, GITHUB_API_ORIGIN);
  if (url.origin !== GITHUB_API_ORIGIN || !url.pathname.startsWith("/"))
    throw new Error("Invalid GitHub API path.");
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetchGithub(url.toString(), {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${accessToken}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ai-sdk.pro-repository-import",
      },
      redirect: "manual",
      cache: "no-store",
      signal: requestSignal,
    });
  } catch (error) {
    if (requestSignal.aborted) throw new PlatformRequestTimeoutError();
    throw error;
  }
  if (response.status === 401 || response.status === 403) {
    if (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")
      throw new GitHubRateLimitError();
    throw new GitHubPermissionError();
  }
  if (response.status === 429) throw new GitHubRateLimitError();
  if (!response.ok) {
    // Do not include the provider response body in errors or logs.
    throw new Error(`GitHub request failed with status ${response.status}.`);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("GitHub returned an empty response.");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) throw new Error("GitHub response exceeded the byte limit.");
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as T;
  } catch {
    throw new Error("GitHub returned an invalid response.");
  }
}

export function githubApiPath(...segments: string[]): string {
  return `/${segments.map(segment => encodeURIComponent(segment)).join("/")}`;
}

export { GITHUB_API_ORIGIN };
