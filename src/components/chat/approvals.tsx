"use client";

import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { message, post, request } from "../api";

type Approval = { id: string; name: string; args: unknown; expiresAt: string };

export function Approvals({ taskId, onResolved }: { taskId: string; onResolved: () => Promise<void> }) {
  const [items, setItems] = useState<Approval[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const url = "/api/tasks/" + taskId + "/approvals";
  useEffect(() => { void request<Approval[]>(url).then(setItems).catch(error => setError(message(error))); }, [url]);

  return <section className="approval-panel" aria-label="工具审批">
    {error && <p role="alert" className="error">{error}</p>}
    {items.map(item => <div key={item.id}>
      <strong>批准远程工具 {item.name.split("_").slice(2).join("_")}</strong>
      <pre>{JSON.stringify(item.args, null, 2).slice(0, 1000)}</pre>
      <div className="row-actions">{[true, false].map(choice => <Button key={String(choice)} type="button"
        variant={choice ? "default" : "outline"} disabled={busy} onClick={async () => {
          setError("");
          setBusy(true);
          try { await post(url, { id: item.id, approved: choice }); await onResolved(); }
          catch (error) { setError(message(error)); }
          finally { setBusy(false); }
        }}>{choice ? "批准执行" : "拒绝"}</Button>)}</div>
    </div>)}
  </section>;
}
