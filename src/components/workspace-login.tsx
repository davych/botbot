"use client";

import { useState } from "react";
import { createAuthClient } from "better-auth/react";
import { BotMessageSquareIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const authClient = createAuthClient();

export function WorkspaceLogin({ onLogin, initialError, registrationAllowed }: {
  onLogin: () => Promise<void>; initialError: string; registrationAllowed: boolean;
}) {
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const problem = error || initialError;
  return <main className="grid min-h-dvh grid-rows-[auto_1fr] md:grid-cols-[minmax(18rem,2fr)_3fr] md:grid-rows-1">
    <div className="login-brand flex items-center px-5 py-7 sm:px-8 md:px-12 lg:px-20">
      <div className="grid gap-4">
        <div className="workspace-brand text-2xl"><span className="brand-mark"><BotMessageSquareIcon aria-hidden="true" /></span>BotBot</div>
        <p className="nav-detail hidden max-w-64 text-lg leading-relaxed md:block">与 Bot 私聊，也能在频道里一起讨论。</p>
      </div>
    </div>
    <div className="grid items-center justify-items-center px-5 py-9 sm:px-8">
      <div className="w-full max-w-sm">
        <h1 className="mb-2 text-2xl font-semibold tracking-tight">{register ? "创建账号" : "登录工作区"}</h1>
        <p className="mb-7 text-sm text-muted-foreground">{register ? "创建账号后即可发起私聊和加入频道。" : "登录后继续你的对话。"}</p>
        <form className="grid gap-4" onSubmit={async event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const email = String(form.get("email"));
          const password = String(form.get("password"));
          setBusy(true);
          setError("");
          try {
            const result = register ? await authClient.signUp.email({ email, password, name: String(form.get("name")) })
              : await authClient.signIn.email({ email, password });
            if (result.error?.code === "EMAIL_PASSWORD_SIGN_UP_DISABLED") setError("此测试地址仅支持已有账号登录。");
            else if (result.error) setError(register ? "注册失败，请检查邮箱和密码。" : "登录失败，请检查邮箱和密码。");
            else await onLogin();
          } catch { setError("连接失败，请重试。"); }
          finally { setBusy(false); }
        }}>
          {register && <Label className="field">姓名<Input className="h-11 bg-card" name="name" autoComplete="name" maxLength={80} required /></Label>}
          <Label className="field">邮箱<Input className="h-11 bg-card" name="email" type="email" autoComplete="email" required /></Label>
          <Label className="field">密码<Input className="h-11 bg-card" name="password" type="password"
            autoComplete={register ? "new-password" : "current-password"} minLength={12} required /></Label>
          {problem && <Alert variant="destructive"><AlertDescription>{problem}</AlertDescription></Alert>}
          <Button className="mt-1 min-h-11" disabled={busy}>{busy ? "提交中…" : register ? "注册" : "登录"}</Button>
          {registrationAllowed && <Button type="button" variant="ghost" className="min-h-11 justify-self-center text-primary" disabled={busy} onClick={() => {
            setRegister(value => !value);
            setError("");
          }}>{register ? "已有账号？登录" : "创建账号"}</Button>}
        </form>
      </div>
    </div>
  </main>;
}
