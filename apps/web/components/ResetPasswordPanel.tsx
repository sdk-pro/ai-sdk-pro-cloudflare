"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, Mail } from "lucide-react";
import { authClient } from "../lib/auth-client";
import { Brand } from "@aisdkpro/ui";
import "./native-auth.css";

export default function ResetPasswordPanel() {
  const [legacyLink, setLegacyLink] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("token")) {
      // Keep legacy reset codes out of history and referrers.
      setLegacyLink(true);
      window.history.replaceState({}, "", "/reset-password");
    }
  }, []);

  async function continueToOpenAuth() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      // Password reset (forgot-password) lives in the OpenAuth password UI;
      // starting the password flow redirects there. Legacy reset tokens from
      // the previous auth system are single-use and cannot be honored here.
      const result = await authClient.signIn.email({ email: "", password: "" });
      if (result.error) setError(result.error.message || "เปิดระบบตั้งรหัสผ่านไม่สำเร็จ");
    } catch {
      setError("เชื่อมต่อระบบตั้งรหัสผ่านไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <header className="auth-topbar">
        <Brand />
        <a href="/login">Back to login</a>
      </header>
      <section className="auth-stage">
        <div className="auth-card">
          <h1>ตั้งรหัสผ่านใหม่</h1>
          <p>
            ระบบรีเซ็ตรหัสผ่านดำเนินการผ่าน OpenAuth
            กดปุ่มด้านล่างเพื่อไปตั้งรหัสผ่านใหม่ที่นั่น
          </p>
          {legacyLink && (
            <p role="alert" className="native-auth-error">
              ลิงก์รีเซ็ตรหัสผ่านเดิมใช้ไม่ได้แล้ว กรุณากดดำเนินการต่อเพื่อตั้งรหัสผ่านใหม่
            </p>
          )}
          {error && (
            <p role="alert" className="native-auth-error">
              {error}
            </p>
          )}
          <button
            type="button"
            className="native-auth-submit"
            disabled={busy}
            onClick={() => { void continueToOpenAuth(); }}
          >
            {busy ? <LoaderCircle className="auth-spin" size={17} /> : <Mail size={17} />}
            ดำเนินการตั้งรหัสผ่านใหม่ผ่าน OpenAuth
          </button>
          <p>
            จำรหัสผ่านได้แล้ว? <a href="/login">เข้าสู่ระบบ</a>
          </p>
        </div>
      </section>
    </main>
  );
}
