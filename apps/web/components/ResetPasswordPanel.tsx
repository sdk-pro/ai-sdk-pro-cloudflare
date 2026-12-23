"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, Mail } from "lucide-react";
import { authClient } from "../lib/auth-client";
import { Brand } from "@aisdkpro/ui";
import "./native-auth.css";

export default function ResetPasswordPanel() {
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const resetToken = params.get("token") || "";
    setToken(resetToken);
    if (resetToken) window.history.replaceState({}, "", "/reset-password");
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      if (token) {
        const result = await authClient.resetPassword({ newPassword: password, token });
        if (result.error) throw new Error(result.error.message);
        setSuccess("ตั้งรหัสผ่านใหม่แล้ว เข้าสู่ระบบได้เลย");
      } else {
        const result = await authClient.forgetPassword({ email: email.trim(), redirectTo: "/reset-password" });
        if (result.error) throw new Error(result.error.message);
        setSuccess("หากอีเมลนี้มีบัญชีอยู่ เราจะส่งลิงก์ตั้งรหัสผ่านให้");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "ทำรายการไม่สำเร็จ กรุณาลองอีกครั้ง");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <header className="auth-topbar">
        <Brand />
        <a href="/login">กลับไปหน้าเข้าสู่ระบบ</a>
      </header>
      <section className="auth-stage">
        <div className="auth-card">
          <h1>{token ? "ตั้งรหัสผ่านใหม่" : "ขอลิงก์ตั้งรหัสผ่าน"}</h1>
          <p>{token ? "ตั้งรหัสผ่านใหม่เพื่อกลับเข้าใช้บัญชี" : "กรอกอีเมลที่ใช้สมัคร เราจะส่งลิงก์ให้ทางอีเมล"}</p>
          <form className="native-auth-form" onSubmit={event => void submit(event)}>
            {!token ? (
              <>
                <label htmlFor="reset-email">อีเมล</label>
                <input id="reset-email" type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} />
              </>
            ) : (
              <>
                <label htmlFor="reset-password">รหัสผ่านใหม่</label>
                <input id="reset-password" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={event => setPassword(event.target.value)} />
              </>
            )}
            {error && <p role="alert" className="native-auth-error">{error}</p>}
            {success && <p role="status" className="native-auth-success">{success}</p>}
            <button className="native-auth-submit" type="submit" disabled={busy}>
              {busy ? <LoaderCircle className="auth-spin" size={17} /> : <Mail size={17} />}
              {token ? "บันทึกรหัสผ่านใหม่" : "ส่งลิงก์ทางอีเมล"}
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}
