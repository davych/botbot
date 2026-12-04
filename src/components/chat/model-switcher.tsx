"use client";

import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Button } from "@/components/ui/button";
import type { ModelChoice } from "@/shared/contracts/config";

const defaultLabel = "Bot 默认";
const itemClass = "flex min-h-8 items-center gap-2 rounded-sm px-2.5 py-1.5 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-60 max-md:min-h-11";

export function ModelSwitcher({ models, defaultModelName, choice, channel, onChange, onOpen }: {
  models: ModelChoice[]; defaultModelName?: string; choice?: Pick<ModelChoice, "id" | "name">; channel: boolean;
  onChange: (choice?: ModelChoice) => void; onOpen: () => void;
}) {
  const selected = models.find(model => model.id === choice?.id);
  const currentName = selected?.name ?? defaultModelName ?? defaultLabel;
  const nameCounts = new Map<string, number>();
  for (const { name } of models) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);

  return <DropdownMenu.Root onOpenChange={open => { if (open) onOpen(); }}>
    <DropdownMenu.Trigger asChild>
      <Button type="button" variant="ghost" size="sm" className="ml-auto min-w-0 max-w-[min(16rem,65%)] max-md:min-h-11"
        aria-label={"切换模型，当前为 " + currentName} title={currentName}>
        <span className="min-w-0 truncate">{currentName}</span>
        <ChevronDownIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
      </Button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content aria-label="切换模型" align="end" side="top" sideOffset={6} collisionPadding={12}
        className="z-50 max-h-(--radix-dropdown-menu-content-available-height) w-60 max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain rounded-md border bg-popover p-1 text-popover-foreground shadow-md outline-none">
        {channel && <DropdownMenu.Label className="px-2.5 py-1.5 text-xs text-muted-foreground">仅在 @Bot 时生效</DropdownMenu.Label>}
        <DropdownMenu.RadioGroup value={choice?.id ?? ""} onValueChange={id => onChange(models.find(model => model.id === id))}>
          <DropdownMenu.RadioItem value="" className={itemClass}>
            <span className="flex-1">{defaultLabel}</span>
            <DropdownMenu.ItemIndicator><CheckIcon className="size-4" aria-hidden="true" /></DropdownMenu.ItemIndicator>
          </DropdownMenu.RadioItem>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          {choice && !selected && <DropdownMenu.RadioItem value={choice.id} disabled className={itemClass}>
            <span className="flex-1">所选模型已不可用</span>
            <DropdownMenu.ItemIndicator><CheckIcon className="size-4" aria-hidden="true" /></DropdownMenu.ItemIndicator>
          </DropdownMenu.RadioItem>}
          {models.toSorted((left, right) => left.name.localeCompare(right.name, "zh-CN")).map(model => <DropdownMenu.RadioItem key={model.id} value={model.id} textValue={model.name} className={itemClass}>
            <span className="min-w-0 flex-1 wrap-anywhere">
              <span className="block">{model.name}</span>
              {(nameCounts.get(model.name) ?? 0) > 1 && <span className="block text-xs text-muted-foreground">{model.provider}</span>}
            </span>
            <DropdownMenu.ItemIndicator><CheckIcon className="size-4" aria-hidden="true" /></DropdownMenu.ItemIndicator>
          </DropdownMenu.RadioItem>)}
          {!models.length && <DropdownMenu.Label className="px-2.5 py-1.5 text-sm text-muted-foreground">暂无可选模型</DropdownMenu.Label>}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
