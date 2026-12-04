import { and, asc, eq, sql } from "drizzle-orm";
import { EventType } from "@ag-ui/core";
import { RunAgentInputSchema } from "@ag-ui/core/schemas";
import { z } from "zod";
import { actor, HttpError, requireThread } from "@/server/dal";
import { db } from "@/server/db";
import { taskEvents, tasks, toolApprovals } from "@/server/db/schema";
import { emptyRun, submit, taskStream } from "@/server/services/chat";
import { respond } from "@/server/agent/approvals";
import { cancelTask } from "@/server/agent/state";
import { webQueue } from "@/server/queue";
import { handle, json, sameOrigin } from "@/server/web";
import { sendMessageInput, uuid } from "@/shared/contracts/chat";

const ops = z.object({
  operation: z.enum(["events", "cancel"]).optional(), taskId: uuid.optional(),
  afterSeq: z.number().int().nonnegative().default(0),
}).passthrough();
const approvalResponse = z.union([z.boolean(), z.object({ approved: z.boolean() })]);

async function accessibleTask(actorId: string, threadId: string, taskId: string) {
  const row = await db.query.tasks.findFirst({ where: and(eq(tasks.id, taskId), eq(tasks.threadId, threadId)) });
  if (!row) throw new HttpError(404, "找不到任务。");
  await requireThread(actorId, row.threadId);
  return row;
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    const input = RunAgentInputSchema.parse(await request.json());
    const threadId = uuid.parse(input.threadId);
    if (!input.runId.trim() || input.runId.length > 100) throw new HttpError(400, "运行标识无效。");
    const props = ops.parse(input.forwardedProps ?? {});
    const wantsJson = !request.headers.get("accept")?.includes("text/event-stream");
    if (props.operation) {
      const task = await accessibleTask(who.id, threadId, uuid.parse(props.taskId));
      if (props.operation === "cancel") return json(await cancelTask(await webQueue(), who.id, task.id));
      return taskStream(task, who.id, props.afterSeq, {}, request.signal);
    }
    if (input.resume?.length) {
      if (input.resume.length !== 1) throw new HttpError(400, "每次请处理一个审批。");
      const response = input.resume[0];
      const approvalId = uuid.parse(response.interruptId);
      const [found] = await db.select({ task: tasks }).from(toolApprovals).innerJoin(tasks, eq(tasks.id, toolApprovals.taskId))
        .where(and(eq(toolApprovals.id, approvalId), eq(tasks.actorId, who.id), eq(tasks.threadId, threadId)));
      if (!found) throw new HttpError(404, "找不到可审批的任务。");
      await requireThread(who.id, threadId);
      const payload = response.status === "cancelled" ? false : approvalResponse.parse(response.payload);
      const decision = await respond(who.id, found.task.id, approvalId, typeof payload === "boolean" ? payload : payload.approved, true);
      if (wantsJson) return json(decision);
      const [interrupt] = await db.select({ seq: taskEvents.seq }).from(taskEvents)
        .where(and(eq(taskEvents.taskId, found.task.id), sql`${taskEvents.event}->>'type' = ${EventType.RUN_FINISHED}`,
          sql`${taskEvents.event}->'outcome'->'interrupts'->0->>'id' = ${approvalId}`)).orderBy(asc(taskEvents.seq)).limit(1);
      return taskStream(found.task, who.id, interrupt?.seq ?? 0, {
        runId: input.runId, parentRunId: input.parentRunId, stopAtInterrupt: true,
      }, request.signal);
    }
    const message = input.messages.at(-1);
    if (message?.role !== "user" || typeof message.content !== "string") throw new HttpError(400, "请输入消息。");
    const data = await submit(who, sendMessageInput.parse({
      threadId, clientId: message.id, text: message.content, options: input.forwardedProps?.options,
      editMessageId: input.forwardedProps?.editMessageId,
      startBotId: input.forwardedProps?.startBotId, selectedMentions: input.forwardedProps?.selectedMentions,
      botIds: input.forwardedProps?.botIds, providerSelection: input.forwardedProps?.providerSelection,
      modelRoutes: input.forwardedProps?.modelRoutes,
    }));
    const [task] = data.tasks;
    if (wantsJson) return json(data, 202);
    if (!task) return emptyRun(threadId, input.runId);
    const stream = taskStream(task, who.id, 0, { runId: input.runId, parentRunId: input.parentRunId, stopAtInterrupt: true }, request.signal);
    if (data.replyThreadId) stream.headers.set("X-BotBot-Reply-Thread-Id", data.replyThreadId);
    return stream;
  });
}
