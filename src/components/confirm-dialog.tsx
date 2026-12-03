"use client";

import { useState, type ComponentProps } from "react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { message } from "./api";

export function ConfirmDialog({ open, title, description, confirm, onConfirm, onClose, onCloseAutoFocus }: {
  open: boolean; title: string; description: string; confirm: string;
  onConfirm: () => Promise<void>; onClose: () => void;
  onCloseAutoFocus?: ComponentProps<typeof AlertDialogContent>["onCloseAutoFocus"];
}) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  return <AlertDialog open={open} onOpenChange={next => {
    if (!next && !running) { setError(""); onClose(); }
  }}>
    <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription>{description}</AlertDialogDescription>
      {error && <p className="error" role="alert">{error}</p>}
      <DialogFooter>
        <AlertDialogCancel asChild><Button variant="outline" type="button" disabled={running}>取消</Button></AlertDialogCancel>
        <AlertDialogAction asChild><Button variant="destructive" type="button" disabled={running} onClick={async event => {
          event.preventDefault();
          if (running) return;
          setRunning(true);
          setError("");
          try { await onConfirm(); onClose(); }
          catch (error) { setError(message(error)); }
          finally { setRunning(false); }
        }}>{running ? "处理中…" : confirm}</Button></AlertDialogAction>
      </DialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
