import { ClipboardCheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Publication } from "@/shared/contracts/artifacts";

export type ReviewAction = {
  open: (item: Publication, trigger: HTMLButtonElement) => void;
  disabled: boolean;
};

export function ReviewButton({ item, action }: { item: Publication; action: ReviewAction }) {
  return <Button type="button" variant="ghost" size="sm" className="max-md:min-h-10" disabled={action.disabled}
    onClick={event => action.open(item, event.currentTarget)}>
    <ClipboardCheckIcon />请 Bot 审阅
  </Button>;
}
