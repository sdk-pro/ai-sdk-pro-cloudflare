"use client";

import { useEffect, useState } from "react";
import { Github, LoaderCircle, Mail } from "lucide-react";
import { Brand } from "@aisdkpro/ui";
import { authClient } from "../lib/auth-client";
import "./native-auth.css";

type Mode = "signin" | "signup" | "forgot";

function safeRedirect(value: string | null) {
  return value && value.startsWith("/") && !value.startsWith("//") ? value : "/";
}

export default function NativeAuthPanel() {
  const params = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const [mode, setMode] = useState<Mode>("signin");
  const redirectTo = safeRedirect(params.get("redirectTo"));
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("mode") === "signup")
      setMode("signup");
  }, []);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      if (mode === "signup") {
        const result = await authClient.signUp.email({
          name: name.trim(),
          email: email.trim(),
          password,
          callbackURL: redirectTo,
        });
        if (result.error) throw new Error(result.error.message);
        setSuccess("ส่งลิงก์ยืนยันไปที่อีเมลแล้ว โปรดเปิดลิงก์เพื่อใช้งานบัญชี");
      } else if (mode === "forgot") {
        const result = await authClient.forgetPassword({
          email: email.trim(),
          redirectTo: "/reset-password",
        });
        if (result.error) throw new Error(result.error.message);
        setSuccess("หากอีเมลนี้มีบัญชีอยู่ เราจะส่งลิงก์ตั้งรหัสผ่านให้");
      } else {
        const result = await authClient.signIn.email({
          email: email.trim(),
          password,
          callbackURL: redirectTo,
        });
        if (result.error) throw new Error(result.error.message);
        window.location.assign(redirectTo);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "ทำรายการไม่สำเร็จ กรุณาลองอีกครั้ง");
    } finally {
      setBusy(false);
    }
  }

  async function signInGithub() {
    setBusy(true);
    setError("");
    try {
      const result = await authClient.signIn.social({
        provider: "github",
        callbackURL: redirectTo,
        errorCallbackURL: "/login?auth_error=github",
      });
      if (result.error) throw new Error(result.error.message);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "เข้าสู่ระบบด้วย GitHub ไม่สำเร็จ");
      setBusy(false);
    }
  }

  const title = mode === "signup" ? "สร้างบัญชี" : mode === "forgot" ? "ตั้งรหัสผ่านใหม่" : "เข้าสู่ระบบ";
  return (
    <main className="auth-page">
      <header className="auth-topbar">
        <Brand />
        <a href="/">กลับหน้าแรก</a>
      </header>
      <section className="auth-stage">
        <div className="auth-card">
          <h1>{title}</h1>
          <p>เข้าสู่แพลตฟอร์ม ai-sdk.pro ด้วยอีเมลหรือ GitHub</p>
          {mode !== "forgot" && (
            <button className="native-auth-submit" type="button" disabled={busy} onClick={() => void signInGithub()}>
              {busy ? <LoaderCircle className="auth-spin" size={17} /> : <Github size={17} />}
              เข้าสู่ระบบด้วย GitHub
            </button>
          )}
          <div className="native-auth">
            {mode !== "forgot" && (
              <div className="native-auth-switch" role="tablist" aria-label="รูปแบบบัญชี">
                <button type="button" className={mode === "signin" ? "active" : ""} onClick={() => { setMode("signin"); setError(""); setSuccess(""); }}>
                  เข้าสู่ระบบ
                </button>
                <button type="button" className={mode === "signup" ? "active" : ""} onClick={() => { setMode("signup"); setError(""); setSuccess(""); }}>
                  สมัครบัญชี
                </button>
              </div>
            )}
            <form className="native-auth-form" onSubmit={event => void submit(event)}>
              {mode === "signup" && (
                <>
                  <label htmlFor="auth-name">ชื่อที่แสดง</label>
                  <input id="auth-name" autoComplete="name" required value={name} onChange={event => setName(event.target.value)} />
                </>
              )}
              <label htmlFor="auth-email">อีเมล</label>
              <input id="auth-email" type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} />
              {mode !== "forgot" && (
                <>
                  <label htmlFor="auth-password">รหัสผ่าน</label>
                  <input id="auth-password" type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={8} required value={password} onChange={event => setPassword(event.target.value)} />
                </>
              )}
              {error && <p role="alert" className="native-auth-error">{error}</p>}
              {success && <p role="status" className="native-auth-success">{success}</p>}
              <button className="native-auth-submit" type="submit" disabled={busy}>
                {busy ? <LoaderCircle className="auth-spin" size={17} /> : <Mail size={17} />}
                {mode === "signup" ? "สมัครและส่งอีเมลยืนยัน" : mode === "forgot" ? "ส่งลิงก์ตั้งรหัสผ่าน" : "เข้าสู่ระบบด้วยอีเมล"}
              </button>
              <div className="native-auth-foot">
                {mode === "signin" && <button type="button" onClick={() => { setMode("forgot"); setError(""); setSuccess(""); }}>ลืมรหัสผ่าน?</button>}
                {mode === "forgot" && <button type="button" onClick={() => { setMode("signin"); setError(""); setSuccess(""); }}>กลับไปเข้าสู่ระบบ</button>}
              </div>
            </form>
          </div>
        </div>
      </section>
    </main>
  );
}
