import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db";
import { tasks } from "@/server/db/schema";
import { actor, HttpError, requireThread } from "@/server/dal";
import { taskStream } from "@/server/services/chat";
import { handle } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const who = await actor(request.headers);
    const id = uuid.parse((await params).id);
    const task = await db.query.tasks.findFirst({ where: eq(tasks.id, id) });
    if (!task) throw new HttpError(404, "找不到任务。");
    await requireThread(who.id, task.threadId);
    const url = new URL(request.url);
    const cursor = z.coerce.number().int().nonnegative().parse(url.searchParams.get("afterSeq") ?? request.headers.get("Last-Event-ID") ?? 0);
    return taskStream(task, who.id, cursor, false, request.signal, url.searchParams.get("follow") === "true");
  });
}
