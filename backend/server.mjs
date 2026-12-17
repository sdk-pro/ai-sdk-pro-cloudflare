// Deploy backend (new, clean-room): the missing half of the deployment flow.
//
// Wiring (successor to the retired deploy-staging service):
//   Platform Worker --(HMAC-signed bridge API)--> THIS SERVICE
//   GitHub webhook -> Worker -> aisdk_pro.deployment_intake (the queue)
//   THIS SERVICE polls deployment_intake, claims pending rows, builds and
//   deploys them, and marks dispatch_status/github_run_id on completion.
//
// The Worker never builds customer code itself. This service runs on the
// VPS so it can use the GitHub App private key to mint installation tokens
// and run builds in isolation.
//
// Env (see README.md): DATABASE_URL, PLATFORM_BRIDGE_SECRET,
// GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY_PATH, ENABLE_DISPATCHER, PORT.
import http from "node:http";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import postgres from "postgres";

const PORT = Number(process.env.PORT || 8901);
const BRIDGE_SECRET = process.env.PLATFORM_BRIDGE_SECRET || "";
const DATABASE_URL = process.env.DATABASE_URL || "";
const GITHUB_APP_ID = process.env.GITHUB_APP_ID || "";
const GITHUB_APP_PRIVATE_KEY_PATH = process.env.GITHUB_APP_PRIVATE_KEY_PATH || "";
const DISPATCHER_ENABLED = process.env.ENABLE_DISPATCHER === "true";
const POLL_MS = Number(process.env.POLL_MS || 5000);

if (!DATABASE_URL) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}
if (Buffer.byteLength(BRIDGE_SECRET, "utf8") < 32) {
  console.error("PLATFORM_BRIDGE_SECRET must be at least 32 bytes");
  process.exit(1);
}

const sql = postgres(DATABASE_URL, { prepare: false, max: 3, ssl: "require" });

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}

async function readBody(req, limit = 65_536) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("request body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function verifyBridge(req, rawBody) {
  const timestamp = req.headers["x-aisdk-timestamp"];
  const signature = req.headers["x-aisdk-signature"];
  if (typeof timestamp !== "string" || typeof signature !== "string") return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 300_000) return false;
  const digest = createHash("sha256").update(rawBody).digest("hex");
  const signingText = ["POST", "/internal/workspace", timestamp, digest].join("\n");
  const expected = createHmac("sha256", BRIDGE_SECRET).update(signingText).digest();
  let given;
  try {
    given = Buffer.from(signature, "hex");
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function actorUserId(githubId) {
  const rows = await sql`
    SELECT user_id FROM aisdk_pro.account
    WHERE provider_id = 'github-repository' AND account_id = ${String(githubId)}
    LIMIT 1`;
  return rows[0]?.user_id ?? null;
}

function projectView(row) {
  return {
    id: String(row.id),
    name: String(row.full_name).split("/")[1] || String(row.full_name),
    repo_full_name: row.full_name,
    repo_id: Number(row.github_id),
    branch: row.production_branch || row.default_branch,
    framework: "auto",
    output_dir: null,
    active_deployment_id: null,
  };
}

async function ownedProjectRow(userId, projectId) {
  const rows = await sql`
    SELECT p.id, p.repository_id, p.production_branch, p.github_installation_id,
           repo.full_name, repo.github_id, repo.default_branch, repo.commit_sha, repo.user_id
    FROM aisdk_pro.deployment_project p
    JOIN aisdk_pro.imported_repository repo ON repo.id = p.repository_id
    WHERE p.id = ${projectId} AND repo.user_id = ${userId}
    LIMIT 1`;
  return rows[0] ?? null;
}

async function handleBridgeOperation(body) {
  const { actor, operation } = body || {};
  if (!actor || !Number.isSafeInteger(actor.githubId) || typeof actor.login !== "string") {
    return { status: 400, value: { error: "Invalid actor." } };
  }
  const userId = await actorUserId(actor.githubId);
  if (!userId) return { status: 403, value: { error: "GitHub account is not connected to a platform user." } };

  if (operation === "list") {
    const rows = await sql`
      SELECT p.id, p.production_branch, repo.full_name, repo.github_id, repo.default_branch
      FROM aisdk_pro.deployment_project p
      JOIN aisdk_pro.imported_repository repo ON repo.id = p.repository_id
      WHERE repo.user_id = ${userId}
      ORDER BY p.created_at DESC`;
    return {
      status: 200,
      value: {
        projects: rows.map((r) => projectView({ ...r })),
        routingReady: true,
        frameworkBuilds: false,
        projectDomain: "preview.ai-sdk.pro",
      },
    };
  }

  if (operation === "import") {
    const { name, repository, repoId, installationId } = body;
    if (typeof name !== "string" || typeof repository !== "string" || !Number.isSafeInteger(repoId)) {
      return { status: 400, value: { error: "Invalid import request." } };
    }
    const repos = await sql`
      SELECT id, default_branch FROM aisdk_pro.imported_repository
      WHERE user_id = ${userId} AND github_id = ${repoId} AND full_name = ${repository}
      LIMIT 1`;
    if (!repos[0]) {
      return { status: 400, value: { error: "Import the repository snapshot first, then create the project." } };
    }
    const existing = await sql`
      SELECT id FROM aisdk_pro.deployment_project WHERE repository_id = ${repos[0].id} LIMIT 1`;
    if (existing[0]) {
      return { status: 200, value: { id: String(existing[0].id), hostname: `${name}.preview.ai-sdk.pro` } };
    }
    const inserted = await sql`
      INSERT INTO aisdk_pro.deployment_project (repository_id, github_installation_id, production_branch, auto_deploy)
      VALUES (${repos[0].id}, ${installationId ?? null}, ${repos[0].default_branch}, false)
      RETURNING id`;
    return { status: 201, value: { id: String(inserted[0].id), hostname: `${name}.preview.ai-sdk.pro` } };
  }

  if (operation === "history") {
    const project = await ownedProjectRow(userId, body.projectId);
    if (!project) return { status: 404, value: { error: "Project not found." } };
    const rows = await sql`
      SELECT delivery_id, commit_sha, dispatch_status, received_at, dispatch_started_at, github_run_id
      FROM aisdk_pro.deployment_intake
      WHERE project_id = ${project.id}
      ORDER BY received_at DESC LIMIT 50`;
    const repoName = String(project.full_name).split("/")[1] || "app";
    const statusMap = { pending: "queued", dispatching: "building", submitted: "success", rejected: "failed" };
    return {
      status: 200,
      value: {
        deployments: rows.map((r) => ({
          id: String(r.delivery_id),
          commit_sha: r.commit_sha,
          status: statusMap[r.dispatch_status] || "queued",
          url: r.dispatch_status === "submitted" ? `https://${repoName}.preview.ai-sdk.pro` : null,
          created_at: new Date(r.received_at).getTime(),
          finished_at: r.dispatch_status === "submitted" && r.dispatch_started_at
            ? new Date(r.dispatch_started_at).getTime()
            : null,
        })),
      },
    };
  }

  if (operation === "deploy") {
    const project = await ownedProjectRow(userId, body.projectId);
    if (!project) return { status: 404, value: { error: "Project not found." } };
    const deliveryId = randomUUID();
    const targetKey = `manual:${project.commit_sha}:${deliveryId}`;
    await sql`
      INSERT INTO aisdk_pro.deployment_intake (project_id, delivery_id, target, target_key, branch, commit_sha)
      VALUES (${project.id}, ${deliveryId}, 'production', ${targetKey}, ${project.default_branch}, ${project.commit_sha})`;
    return { status: 202, value: { queued: true, deploymentId: deliveryId } };
  }

  return { status: 400, value: { error: "Unsupported operation." } };
}

// ---------------------------------------------------------------------------
// Dispatcher (queue consumer). Disabled until the build step is implemented
// so no intake rows are claimed and rejected prematurely.
// ---------------------------------------------------------------------------
async function executeBuild(row) {
  // TODO(build-step): mint a GitHub App installation token with
  // GITHUB_APP_PRIVATE_KEY_PATH, clone the repo at row.commit_sha, build in
  // an isolated Docker container with CPU/memory/time limits, publish the
  // output under /srv/apps/<project_id>/current for the preview vhost, then
  // mark the row submitted. Until then, failing loudly is safer than
  // pretending a deploy happened.
  throw new Error("build step not implemented yet");
}

async function claimNextIntake() {
  const rows = await sql`
    UPDATE aisdk_pro.deployment_intake
    SET dispatch_status = 'dispatching', dispatch_started_at = now()
    WHERE id = (
      SELECT id FROM aisdk_pro.deployment_intake
      WHERE dispatch_status = 'pending'
      ORDER BY received_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING id, project_id, delivery_id, target, target_key, branch, commit_sha`;
  return rows[0] ?? null;
}

async function dispatcherTick() {
  if (!DISPATCHER_ENABLED) return;
  try {
    const row = await claimNextIntake();
    if (!row) return;
    try {
      await executeBuild(row);
      await sql`UPDATE aisdk_pro.deployment_intake SET dispatch_status = 'submitted' WHERE id = ${row.id}`;
    } catch (error) {
      console.error("dispatch failed", row.delivery_id, error instanceof Error ? error.message : "unknown");
      await sql`UPDATE aisdk_pro.deployment_intake SET dispatch_status = 'rejected' WHERE id = ${row.id}`;
    }
  } catch (error) {
    console.error("dispatcher tick failed", error instanceof Error ? error.message : "unknown");
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://backend.local");
    if (req.method === "GET" && url.pathname === "/healthz") {
      return sendJson(res, 200, {
        ok: true,
        dispatcherEnabled: DISPATCHER_ENABLED,
        githubAppConfigured: Boolean(GITHUB_APP_ID && GITHUB_APP_PRIVATE_KEY_PATH),
      });
    }
    if (req.method === "POST" && url.pathname === "/internal/workspace") {
      const rawBody = await readBody(req);
      if (!verifyBridge(req, rawBody)) return sendJson(res, 401, { error: "Invalid bridge signature." });
      let body;
      try {
        body = JSON.parse(rawBody.toString("utf8"));
      } catch {
        return sendJson(res, 400, { error: "Invalid JSON body." });
      }
      const result = await handleBridgeOperation(body);
      return sendJson(res, result.status, result.value);
    }
    return sendJson(res, 404, { error: "not_found" });
  } catch (error) {
    console.error("backend error", error instanceof Error ? error.message : "unknown");
    if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
    else res.end();
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`deploy backend listening on 127.0.0.1:${PORT} dispatcher=${DISPATCHER_ENABLED}`);
});
setInterval(() => { void dispatcherTick(); }, POLL_MS);
