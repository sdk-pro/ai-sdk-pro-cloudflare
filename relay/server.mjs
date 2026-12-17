// GitHub egress relay: runs on the VPS (non-Cloudflare egress) because
// direct fetch() from the platform Worker to github.com / api.github.com
// consistently fails TLS handshakes (Cloudflare 525/502 responses).
//
// The Worker calls this relay with the X-Relay-Secret header; the relay
// forwards to GitHub and returns status + body verbatim. Request/response
// bodies (authorization codes, access tokens) are never logged.
//
// Endpoints:
//   GET  /healthz                  -> { ok: true } (no auth)
//   POST /auth/token-exchange      -> forwards JSON {code, redirect_uri,
//                                     client_id, client_secret} to GitHub's
//                                     https://github.com/login/oauth/access_token
//   *    /github-api/<path>        -> forwards to https://api.github.com/<path>
//                                     with the caller's Authorization header
import http from "node:http";
import { timingSafeEqual } from "node:crypto";

const PORT = Number(process.env.PORT || 8899);
const SECRET = process.env.RELAY_SECRET || "";
if (!SECRET) {
  console.error("RELAY_SECRET is required");
  process.exit(1);
}

function secretOk(req) {
  const given = req.headers["x-relay-secret"];
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(SECRET);
  return a.length === b.length && timingSafeEqual(a, b);
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

async function readBody(req, limit = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("request body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://relay.local");
    if (req.method === "GET" && url.pathname === "/healthz") {
      return sendJson(res, 200, { ok: true });
    }
    if (!secretOk(req)) {
      return sendJson(res, 401, { error: "unauthorized" });
    }

    if (req.method === "POST" && url.pathname === "/auth/token-exchange") {
      const parsed = JSON.parse((await readBody(req)).toString("utf8"));
      const { code, redirect_uri, client_id, client_secret } = parsed || {};
      if (typeof code !== "string" || !code || code.length > 2048 ||
          typeof redirect_uri !== "string" || !redirect_uri.startsWith("https://") ||
          typeof client_id !== "string" || !client_id ||
          typeof client_secret !== "string" || !client_secret) {
        return sendJson(res, 400, { error: "invalid_token_exchange_request" });
      }
      const upstream = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ code, redirect_uri, client_id, client_secret }),
        signal: AbortSignal.timeout(20_000),
      });
      const text = await upstream.text();
      res.writeHead(upstream.status, {
        "Content-Type": upstream.headers.get("content-type") || "application/json",
        "Content-Length": Buffer.byteLength(text),
      });
      return res.end(text);
    }

    if (url.pathname.startsWith("/github-api/")) {
      const upstreamPath = url.pathname.slice("/github-api".length) + url.search;
      if (!upstreamPath.startsWith("/")) return sendJson(res, 400, { error: "invalid_path" });
      const headers = {};
      for (const name of ["authorization", "accept", "content-type", "user-agent"]) {
        const value = req.headers[name];
        if (typeof value === "string") headers[name] = value;
      }
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const upstream = await fetch(`https://api.github.com${upstreamPath}`, {
        method: req.method,
        headers,
        body: hasBody ? await readBody(req) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
      const text = await upstream.text();
      res.writeHead(upstream.status, {
        "Content-Type": upstream.headers.get("content-type") || "application/json",
        "Content-Length": Buffer.byteLength(text),
      });
      return res.end(text);
    }

    return sendJson(res, 404, { error: "not_found" });
  } catch (error) {
    console.error("relay error", error instanceof Error ? error.message : "unknown");
    if (!res.headersSent) sendJson(res, 502, { error: "relay_upstream_failed" });
    else res.end();
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`github relay listening on 127.0.0.1:${PORT}`);
});
