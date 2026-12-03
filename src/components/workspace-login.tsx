"use client";

import { useState } from "react";
import { createAuthClient } from "better-auth/react";
import { BotMessageSquareIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const authClient = createAuthClient();

export function WorkspaceLogin({ onLogin, initialError }: { onLogin: () => Promise<void>; initialError: string }) {
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const problem = error || initialError;
  return <main className="grid min-h-dvh place-items-center p-4">
    <Card className="w-full max-w-sm">
      <CardHeader>
        <div className="mb-1 flex items-center gap-2 text-sm font-semibold"><BotMessageSquareIcon className="size-5" />botbot</div>
        <CardTitle><h1 className="text-xl">{register ? "创建账号" : "登录工作区"}</h1></CardTitle>
        <CardDescription>{register ? "创建账号后即可发起私聊和加入频道。" : "登录后继续你的对话。"}</CardDescription>
      </CardHeader>
      <CardContent>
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
          {register && <Label className="field">姓名<Input name="name" autoComplete="name" maxLength={80} required /></Label>}
          <Label className="field">邮箱<Input name="email" type="email" autoComplete="email" required /></Label>
          <Label className="field">密码<Input name="password" type="password"
            autoComplete={register ? "new-password" : "current-password"} minLength={12} required /></Label>
          {problem && <Alert variant="destructive"><AlertDescription>{problem}</AlertDescription></Alert>}
          <Button disabled={busy}>{busy ? "提交中…" : register ? "注册" : "登录"}</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => {
            setRegister(value => !value);
            setError("");
          }}>{register ? "已有账号？登录" : "创建账号"}</Button>
        </form>
      </CardContent>
    </Card>
  </main>;
}
