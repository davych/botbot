"use client";

import type { ComponentProps } from "react";
import { Dialog as Primitive } from "radix-ui";
import { XIcon } from "lucide-react";
import { cn } from "cn";

export const Dialog = Primitive.Root;
export const DialogTrigger = Primitive.Trigger;
export const DialogClose = Primitive.Close;

export function DialogContent({ className, children, showClose = true, ...props }: ComponentProps<typeof Primitive.Content> & { showClose?: boolean }) {
  return <Primitive.Portal>
    <Primitive.Overlay className="fixed inset-0 z-50 bg-black/50 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
    <Primitive.Content data-slot="dialog-content" className={cn(
      "fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-1/2 gap-4 overflow-y-auto rounded-xl border bg-background p-5 shadow-lg outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none sm:p-6",
      className,
    )} {...props}>
      {children}
      {showClose && <Primitive.Close className="absolute right-2 top-2 grid size-10 place-items-center rounded-md text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring max-md:size-11">
        <XIcon className="size-4" /><span className="sr-only">关闭</span>
      </Primitive.Close>}
    </Primitive.Content>
  </Primitive.Portal>;
}

export function DialogHeader({ className, ...props }: ComponentProps<"header">) {
  return <header className={cn("grid gap-1.5 pr-8", className)} {...props} />;
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof Primitive.Title>) {
  return <Primitive.Title className={cn("text-lg font-semibold leading-snug wrap-anywhere", className)} {...props} />;
}

export function DialogDescription({ className, ...props }: ComponentProps<typeof Primitive.Description>) {
  return <Primitive.Description className={cn("text-sm text-muted-foreground wrap-anywhere", className)} {...props} />;
}

export function DialogFooter({ className, ...props }: ComponentProps<"footer">) {
  return <footer className={cn("flex flex-wrap justify-end gap-2 pt-1", className)} {...props} />;
}
