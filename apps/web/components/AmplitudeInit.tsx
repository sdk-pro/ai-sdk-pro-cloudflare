"use client";

import { initAll } from "@amplitude/unified";

if (typeof window !== "undefined") {
  initAll("5e0b3f27de696438ef64b60a4a4cc493", {
    analytics: { autocapture: true },
    sessionReplay: { sampleRate: 1 },
  });
}

export default function AmplitudeInit() {
  return null;
}
