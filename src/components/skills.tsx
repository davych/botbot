"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpenIcon, PlusIcon } from "lucide-react";
import type { Skill } from "@/shared/contracts/config";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { message, post, request } from "./api";

export function SkillCards({ skills, selected, onEdit }: {
  skills: Skill[]; selected?: string[]; onEdit?: (skill: Skill, trigger: HTMLButtonElement) => void;
}) {
  return <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
    {skills.map(skill => <Card key={skill.id} className="gap-2 py-4 shadow-none">
      <CardHeader className="gap-1 px-4">
        <CardTitle className="break-words leading-snug">
          {selected ? <Label className="check min-h-8 cursor-pointer">
            <Checkbox name="skill" value={skill.id} defaultChecked={selected.includes(skill.id)} />{skill.name}
          </Label> : <h3>{skill.name}</h3>}
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          {skill.kind === "custom" ? "自定义" : skill.published ? "平台公开" : "平台未公开"}
        </p>
      </CardHeader>
      <CardContent className="space-y-2 px-4">
        {skill.description && <p className="break-words text-sm text-muted-foreground">{skill.description}</p>}
        <details className="text-sm">
          <summary className="min-h-8 cursor-pointer content-center rounded-sm focus-visible:ring-2 focus-visible:ring-ring">
            查看指令<span className="sr-only"> · {skill.name}</span>
          </summary>
          <p className="max-h-48 overflow-auto whitespace-pre-wrap break-words pt-2">{skill.instructions}</p>
        </details>
        {onEdit && <Button type="button" variant="outline" size="sm" onClick={event => onEdit(skill, event.currentTarget)}
          aria-label={"编辑 Skill · " + skill.name}>编辑</Button>}
      </CardContent>
    </Card>)}
  </div>;
}

export function SkillsManager({ platform = false, onSaved }: { platform?: boolean; onSaved?: () => Promise<void> }) {
  const endpoint = platform ? "/api/admin/skills" : "/api/skills";
  const [rows, setRows] = useState<Skill[]>();
  const [editor, setEditor] = useState<Skill | "new">();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const editorTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void request<Skill[]>(endpoint, { signal: controller.signal }).then(setRows).catch(error => {
      if (!controller.signal.aborted) setError(message(error));
    });
    return () => controller.abort();
  }, [endpoint]);
  const editing = editor === "new" ? undefined : editor;
  const managed = rows?.filter(skill => platform || skill.kind === "custom");
  const shared = platform ? [] : rows?.filter(skill => skill.kind === "platform") ?? [];
  function openEditor(target: Skill | "new", trigger: HTMLButtonElement) {
    editorTrigger.current = trigger;
    setError("");
    setStatus("");
    setEditor(target);
  }

  return <section id="skills" className="settings-section">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2"><BookOpenIcon className="size-4" />{platform ? "平台 Skills" : "Skills"}</h2>
      <Button type="button" variant="outline" onClick={event => openEditor("new", event.currentTarget)}><PlusIcon />创建 Skill</Button>
    </div>
    {error && !editor && <p className="error" role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <Dialog open={Boolean(editor)} onOpenChange={open => { if (!open && !busy) setEditor(undefined); }}>
      <DialogContent showClose={!busy} onCloseAutoFocus={event => { event.preventDefault(); editorTrigger.current?.focus(); }}>
        <DialogHeader><DialogTitle>{editing ? "编辑 Skill" : "创建 Skill"}</DialogTitle>
          <DialogDescription>{editing?.name || (platform ? "公开后，用户可以在创建 Bot 时选用。" : "保存后可以在 Bot 中选用。")}</DialogDescription>
        </DialogHeader>
        <form className="settings-form" key={editing?.id ?? "new"} onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const data = new FormData(event.currentTarget);
      setStatus("");
      setError("");
      setBusy(true);
      try {
        await post(endpoint, { id: editing?.id, name: data.get("name"), description: data.get("description"),
          instructions: data.get("instructions"), published: platform ? data.has("published") : undefined });
        setRows(await request<Skill[]>(endpoint));
        await onSaved?.();
        setEditor(undefined);
        setStatus("Skill 已保存。");
      } catch (error) { setError(message(error)); }
      finally { setBusy(false); }
    }}>
      <Label className="field">Skill 名称<Input autoFocus name="name" maxLength={80} required defaultValue={editing?.name} /></Label>
      <Label className="field">描述<Input name="description" maxLength={200} defaultValue={editing?.description} /></Label>
      <Label className="field">指令<Textarea name="instructions" maxLength={8000} required rows={5} defaultValue={editing?.instructions} /></Label>
      {platform && <Label className="check"><Checkbox name="published" defaultChecked={editing?.published} />公开给所有用户</Label>}
      {error && <p className="error" role="alert">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={() => setEditor(undefined)}>取消</Button>
        <Button type="submit" disabled={busy}>{busy ? "保存中…" : "保存 Skill"}</Button>
      </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    {!rows && !error && <p role="status" className="muted">正在加载 Skills…</p>}
    {managed && (managed.length ? <SkillCards skills={managed} onEdit={openEditor} />
      : <p className="muted">{platform ? "暂无平台 Skill。" : "暂无自定义 Skill。"}</p>)}
    {shared.length > 0 && <div className="space-y-3"><h3 className="font-medium">平台 Skills</h3><SkillCards skills={shared} /></div>}
  </section>;
}
