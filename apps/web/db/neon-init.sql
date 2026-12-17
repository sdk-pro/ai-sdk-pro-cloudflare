-- Platform database init for Neon (schema: aisdk_pro)
-- Run on an EMPTY database (Neon Console -> SQL Editor -> paste -> Run,
-- or: psql "$NEON_DATABASE_URL" -f db/neon-init.sql)
--
-- Tables derived from lib/db/schema.ts (Drizzle) plus the raw-SQL tables the
-- routes use directly: workspace_profile, prompt_preset, platform_token,
-- deployment_project, deployment_intake.
--
-- FK note: no FK from *.user_id to "user"("id") on account /
-- imported_repository / workspace_profile / prompt_preset / platform_token.
-- Current code never inserts a "user" row for OpenAuth logins, so those FKs
-- would reject GitHub-connection/import writes for new users. Add them back
-- once login upserts the user row. FKs between app-owned tables are kept.

CREATE SCHEMA IF NOT EXISTS aisdk_pro;

-- ---------------------------------------------------------------------------
-- Auth-era tables (lib/db/schema.ts)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS aisdk_pro."user" (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  email         text NOT NULL,
  email_verified boolean NOT NULL DEFAULT false,
  image         text,
  created_at    timestamptz NOT NULL,
  updated_at    timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS user_email_idx ON aisdk_pro."user" (email);

CREATE TABLE IF NOT EXISTS aisdk_pro.session (
  id         text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  token      text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  ip_address text,
  user_agent text,
  user_id    text NOT NULL REFERENCES aisdk_pro."user" (id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS session_token_idx ON aisdk_pro.session (token);
CREATE INDEX IF NOT EXISTS session_user_id_idx ON aisdk_pro.session (user_id);

CREATE TABLE IF NOT EXISTS aisdk_pro.account (
  id                     text PRIMARY KEY,
  account_id             text NOT NULL,
  provider_id            text NOT NULL,
  user_id                text NOT NULL, -- no FK to "user" (see header note)
  access_token           text,
  refresh_token          text,
  id_token               text,
  access_token_expires_at  timestamptz,
  refresh_token_expires_at timestamptz,
  scope                  text,
  password               text,
  created_at             timestamptz NOT NULL,
  updated_at             timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS account_user_id_idx ON aisdk_pro.account (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS account_provider_account_idx
  ON aisdk_pro.account (provider_id, account_id);

CREATE TABLE IF NOT EXISTS aisdk_pro.verification (
  id         text PRIMARY KEY,
  identifier text NOT NULL,
  value      text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

-- ---------------------------------------------------------------------------
-- Repository snapshots (lib/db/schema.ts + lib/repository-persistence.ts)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS aisdk_pro.imported_repository (
  id                  text PRIMARY KEY,
  user_id             text NOT NULL, -- no FK to "user" (see header note)
  github_id           bigint NOT NULL,
  full_name           text NOT NULL,
  description         text,
  default_branch      text NOT NULL,
  commit_sha          text NOT NULL,
  private             boolean NOT NULL,
  language            text,
  html_url            text NOT NULL,
  imported_at         timestamptz NOT NULL,
  imported_files      integer NOT NULL,
  skipped_files       integer NOT NULL,
  total_bytes         integer NOT NULL,
  snapshot_truncated  boolean NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS imported_repository_user_github_idx
  ON aisdk_pro.imported_repository (user_id, github_id);
CREATE INDEX IF NOT EXISTS imported_repository_user_imported_at_idx
  ON aisdk_pro.imported_repository (user_id, imported_at);

CREATE TABLE IF NOT EXISTS aisdk_pro.repository_file (
  id            text PRIMARY KEY,
  repository_id text NOT NULL REFERENCES aisdk_pro.imported_repository (id) ON DELETE CASCADE,
  path          text NOT NULL,
  bytes         integer NOT NULL,
  language      text,
  content       text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS repository_file_repository_path_idx
  ON aisdk_pro.repository_file (repository_id, path);
CREATE INDEX IF NOT EXISTS repository_file_repository_idx
  ON aisdk_pro.repository_file (repository_id);

-- ---------------------------------------------------------------------------
-- Workspace profile & prompt presets (lib/workspace-data.ts)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS aisdk_pro.workspace_profile (
  user_id      text PRIMARY KEY, -- no FK to "user" (see header note)
  display_name text NOT NULL,
  about_me     text NOT NULL DEFAULT '',
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS aisdk_pro.prompt_preset (
  user_id    text NOT NULL, -- no FK to "user" (see header note)
  slot       integer NOT NULL,
  title      text NOT NULL,
  prompt     text NOT NULL,
  provider   text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, slot)
);

-- ---------------------------------------------------------------------------
-- Platform API tokens (lib/platform-tokens.ts)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS aisdk_pro.platform_token (
  id         uuid PRIMARY KEY,
  user_id    text NOT NULL, -- no FK to "user" (see header note)
  label      text NOT NULL,
  prefix     text NOT NULL,
  digest     text NOT NULL,
  scope      text NOT NULL DEFAULT 'repo:read',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_token_digest_idx
  ON aisdk_pro.platform_token (digest);
CREATE INDEX IF NOT EXISTS platform_token_user_id_idx
  ON aisdk_pro.platform_token (user_id);

-- ---------------------------------------------------------------------------
-- Deployment intake (GitHub webhook + preview routes)
-- Minimal columns referenced by app/api/github/webhook/route.ts,
-- app/api/repositories/[id]/preview/route.ts and
-- app/api/deploy/projects/[id]/deployments/route.ts.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS aisdk_pro.deployment_project (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  repository_id           text NOT NULL REFERENCES aisdk_pro.imported_repository (id) ON DELETE CASCADE,
  github_installation_id  bigint,
  production_branch       text,
  auto_deploy             boolean NOT NULL DEFAULT false,
  created_at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS deployment_project_repository_id_idx
  ON aisdk_pro.deployment_project (repository_id);

CREATE TABLE IF NOT EXISTS aisdk_pro.deployment_intake (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id        uuid NOT NULL REFERENCES aisdk_pro.deployment_project (id) ON DELETE CASCADE,
  delivery_id       uuid NOT NULL,
  target            text NOT NULL,
  target_key        text NOT NULL,
  branch            text NOT NULL,
  commit_sha        text NOT NULL,
  dispatch_status   text NOT NULL DEFAULT 'pending',
  received_at       timestamptz NOT NULL DEFAULT now(),
  dispatch_started_at timestamptz,
  github_run_id     bigint,
  CONSTRAINT deployment_intake_dedupe_key
    UNIQUE (project_id, target, target_key, commit_sha)
);
