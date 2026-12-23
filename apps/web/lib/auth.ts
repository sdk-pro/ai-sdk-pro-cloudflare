import "server-only";

import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { getAwsAuthDb } from "./aws-auth-db";
import { authTables } from "./db/schema";
import { readConnectedGitHubToken } from "./github-connection";
import { PlatformAuthenticationError } from "./platform-policy";

function platformOrigin() {
  return (process.env.BETTER_AUTH_URL || process.env.PLATFORM_URL || "https://platform.ai-sdk.pro")
    .trim()
    .replace(/\/+$/, "");
}

function trustedOrigins() {
  return [
    platformOrigin(),
    "https://ai-sdk.pro",
    "https://www.ai-sdk.pro",
    "https://platform.ai-sdk.pro",
  ];
}

async function sendAuthEmail(to: string, subject: string, html: string) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  if (!apiKey || !from) throw new Error("Email delivery is not configured.");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to: [to], subject, html }),
  });
  if (!response.ok) {
    console.error("[auth] email delivery failed", { status: response.status });
    throw new Error("Email delivery failed.");
  }
}

export function getAuth() {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret || secret.length < 32)
    throw new Error("BETTER_AUTH_SECRET must be set to at least 32 characters.");

  const githubClientId = process.env.GITHUB_OAUTH_CLIENT_ID?.trim() ||
    process.env.GITHUB_CLIENT_ID?.trim();
  const githubClientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim() ||
    process.env.GITHUB_CLIENT_SECRET?.trim();

  return betterAuth({
    appName: "ai-sdk.pro",
    baseURL: platformOrigin(),
    basePath: "/api/auth",
    secret,
    database: drizzleAdapter(getAwsAuthDb(), {
      provider: "pg",
      schema: authTables,
    }),
    trustedOrigins: trustedOrigins(),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      sendResetPassword: async ({ user, url }) => {
        await sendAuthEmail(
          user.email,
          "ตั้งรหัสผ่านใหม่สำหรับ ai-sdk.pro",
          `<p>มีคำขอตั้งรหัสผ่านใหม่สำหรับบัญชี ai-sdk.pro</p><p><a href="${url}">ตั้งรหัสผ่านใหม่</a></p><p>หากคุณไม่ได้ขอ ให้ข้ามอีเมลนี้</p>`
        );
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await sendAuthEmail(
          user.email,
          "ยืนยันอีเมลสำหรับ ai-sdk.pro",
          `<p>ยืนยันอีเมลเพื่อเปิดใช้บัญชี ai-sdk.pro</p><p><a href="${url}">ยืนยันอีเมล</a></p>`
        );
      },
    },
    socialProviders: githubClientId && githubClientSecret
      ? {
          github: {
            clientId: githubClientId,
            clientSecret: githubClientSecret,
          },
        }
      : {},
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ["github"],
      },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: ["CF-Connecting-IP"] },
      crossSubDomainCookies: {
        enabled: true,
        domain: ".ai-sdk.pro",
      },
    },
  });
}

export async function getManagedSession(request: Request) {
  return getAuth().api.getSession({ headers: request.headers });
}

export async function getSessionUser(request: Request) {
  return (await getManagedSession(request))?.user ?? null;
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

export function publicUser(value: {
  id: string;
  name: string;
  email: string;
  image?: string | null;
  emailVerified: boolean;
}) {
  return {
    id: value.id,
    name: value.name,
    email: value.email,
    image: value.image ?? null,
    emailVerified: value.emailVerified,
  };
}
