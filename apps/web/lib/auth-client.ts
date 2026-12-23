"use client";

import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({
  baseURL: typeof window === "undefined" ? "https://platform.ai-sdk.pro" : window.location.origin,
  basePath: "/api/auth",
});
