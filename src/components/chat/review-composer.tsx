import { useEffect, useId, useRef, useState } from "react";
import { useAuiState } from "@assistant-ui/react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import type { Publication } from "@/shared/contracts/artifacts";
import type { ChannelBot } from "../channels";

export type ReviewDraft = { item: Publication; clientId: string };

export function ReviewComposer({ item, bots, busy, pending, onCancel, onSend }: {
  item: Publication; bots: ChannelBot[]; busy: boolean; pending: boolean;
  onCancel: () => void; onSend: (bot: ChannelBot, instruction: string) => void;
}) {
  const titleId = useId();
  const targetId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [botId, setBotId] = useState("");
  const [instruction, setInstruction] = useState("请审阅这个版本，概括结论，并列出需要修正的事项。");
  const runtimeBusy = useAuiState(state => state.thread.isRunning || state.thread.isLoading || state.thread.isSendDisabled);
  const selected = bots.find(bot => bot.id === botId);

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  return <form aria-labelledby={titleId} aria-describedby={targetId} className="grid min-w-0 gap-3 rounded-lg border bg-background p-3"
    onSubmit={event => {
      event.preventDefault();
      if (selected && instruction.trim() && !busy && !runtimeBusy && !pending) onSend(selected, instruction.trim());
    }}>
    <div className="min-w-0">
      <h2 ref={heading} tabIndex={-1} id={titleId} className="w-fit rounded-sm text-sm font-semibold focus-visible:outline-2">请 Bot 审阅</h2>
      <p id={targetId} className="text-sm text-muted-foreground wrap-anywhere">{item.title} · 第 {item.version} 版</p>
    </div>
    {bots.length ? <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:gap-3">
      <Label className="field self-start">审阅 Bot
        <NativeSelect className="max-md:h-11" value={selected?.id ?? ""} disabled={pending} onChange={event => setBotId(event.target.value)}>
          <option value="" disabled>选择 Bot</option>
          {bots.map(bot => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
        </NativeSelect>
      </Label>
      <Label className="field">审阅指令
        <Textarea rows={2} className="max-h-32 resize-none" maxLength={15500} value={instruction} disabled={pending}
          onChange={event => setInstruction(event.target.value)} />
      </Label>
    </div> : <p className="text-sm" role="status">本频道没有可用的 Bot。请在频道设置中绑定 Bot。</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="outline" className="max-md:min-h-11" disabled={pending} onClick={onCancel}>取消</Button>
      {bots.length > 0 && <Button type="submit" className="max-md:min-h-11" disabled={!selected || !instruction.trim() || busy || runtimeBusy || pending}>
        {pending ? "正在发送…" : "发送审阅"}
      </Button>}
    </div>
  </form>;
}
