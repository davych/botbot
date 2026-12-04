"use client";

import { useRef, useState } from "react";
import { BookOpenIcon, PlusIcon } from "lucide-react";
import type { Skill } from "@/shared/contracts/config";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { post, request } from "../api";
import { AddResourceButton, AdminEmpty, AdminList, AdminLoading, AdminModule, AdminNotice, AdminRow, AdminSheet,
  AdminSheetActions, AdminSheetBody, AdminStatus, FieldHint, adminCheck, adminField, useAdminAction, useAdminData, type AdminModuleProps } from "./ui";

const endpoint = "/api/admin/skills";
const readSkills = (signal: AbortSignal) => request<Skill[]>(endpoint, { signal });

export function AdminSkills(module: AdminModuleProps) {
  const { data, error, loading, reload } = useAdminData(readSkills);
  const action = useAdminAction();
  const [editor, setEditor] = useState<Skill | "new">();
  const opener = useRef<HTMLButtonElement>(null);
  const editing = editor === "new" ? undefined : editor;

  function openEditor(trigger: HTMLButtonElement, skill: Skill | "new") {
    opener.current = trigger;
    action.clear();
    setEditor(skill);
  }
  function closeEditor() { action.clear(); setEditor(undefined); }

  return <AdminModule {...module} action={<AddResourceButton disabled={!data || Boolean(action.busy)} onOpen={button => openEditor(button, "new")}>
    <PlusIcon />创建 Skill
  </AddResourceButton>}>
    <AdminLoading loading={loading && !data} error={error} retry={reload} />
    {!editor && <AdminNotice feedback={action.feedback} />}
    {data && (data.length ? <AdminList label="平台 Skills" detailLabel="版本">
      {data.map(skill => <AdminRow key={skill.id} icon={BookOpenIcon} name={skill.name} summary={skill.description || "无描述"}
        detail={<span className="tabular-nums">v{skill.version}</span>}
        status={<AdminStatus active={skill.published}>{skill.published ? "已公开" : "未公开"}</AdminStatus>}
        onOpen={button => openEditor(button, skill)} />)}
    </AdminList> : <AdminEmpty icon={BookOpenIcon} title="暂无平台 Skill" description="创建第一条 Skill，为 Bot 提供可复用的指令。" />)}
    <AdminSheet open={Boolean(editor)} title={editing ? "编辑 Skill" : "创建 Skill"}
      description={editing ? `${editing.name} · v${editing.version}` : "公开后，用户可以在创建 Bot 时选用。"}
      busy={Boolean(action.busy)} onClose={closeEditor} opener={opener}>
      {editor && <form className="flex min-h-0 flex-1 flex-col" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void action.run("save", async () => {
          await post(endpoint, { id: editing?.id, name: form.get("name"), description: form.get("description"),
            instructions: form.get("instructions"), published: form.has("published") });
          await reload();
          setEditor(undefined);
          return "Skill 已保存。";
        });
      }}>
        <AdminSheetBody>
          <fieldset disabled={Boolean(action.busy)} className="grid min-w-0 gap-4">
            <Label className={adminField}>Skill 名称<Input name="name" data-admin-focus maxLength={80} required defaultValue={editing?.name} /></Label>
            <Label className={adminField}>描述<Input name="description" maxLength={200} defaultValue={editing?.description} /></Label>
            <Label className={adminField}>指令<Textarea name="instructions" rows={9} maxLength={8000} required defaultValue={editing?.instructions} /></Label>
            <div className="grid gap-1 border-t pt-3">
              <Label className={adminCheck}><Checkbox name="published" defaultChecked={editing?.published} aria-describedby="skill-visibility" />公开给所有用户</Label>
              <FieldHint id="skill-visibility">公开的 Skill 可在 Bot 中选用，取消公开后会停止使用。</FieldHint>
            </div>
          </fieldset>
        </AdminSheetBody>
        <AdminSheetActions feedback={action.feedback}>
          <Button variant="outline" type="button" className="min-h-10" onClick={closeEditor} disabled={Boolean(action.busy)}>取消</Button>
          <Button type="submit" className="min-h-10" disabled={Boolean(action.busy)}>{action.busy ? "保存中…" : "保存 Skill"}</Button>
        </AdminSheetActions>
      </form>}
    </AdminSheet>
  </AdminModule>;
}
