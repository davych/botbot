import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { db } from "../db";
import { slideDrafts, tasks } from "../db/schema";
import { HttpError } from "../dal";
import { requireTaskAccess } from "../agent/state";

function sign(id: string, fence: number, expires: number) {
  const key = Buffer.from(process.env.BOTBOT_ENCRYPTION_KEY ?? "", "base64");
  if (key.length !== 32) throw new Error("Invalid validation token key");
  return createHmac("sha256", key).update("botbot-slide-check:v1:" + id + ":" + fence + ":" + expires).digest("base64url");
}

export function validationToken(id: string, fence: number) {
  const expires = Date.now() + 90_000;
  return "Bearer " + [fence, expires, sign(id, fence, expires)].join(".");
}

export async function validationDraft(id: string, authorization: string | null) {
  if (!authorization?.startsWith("Bearer ")) throw new HttpError(404, "找不到检查会话。");
  const [fenceText, expiresText, signature] = authorization.slice(7).split(".");
  const fence = Number(fenceText);
  const expires = Number(expiresText);
  if (!Number.isSafeInteger(fence) || !Number.isSafeInteger(expires) || expires <= Date.now() || !signature || signature.length !== 43) {
    throw new HttpError(404, "检查会话已失效。");
  }
  const expected = Buffer.from(sign(id, fence, expires));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) throw new HttpError(404, "检查会话已失效。");
  const draft = await db.query.slideDrafts.findFirst({ where: eq(slideDrafts.id, id) });
  const task = draft ? await db.query.tasks.findFirst({ where: eq(tasks.id, draft.taskId) }) : undefined;
  if (!draft?.spec || !task || task.fence !== fence || task.state !== "running") throw new HttpError(404, "找不到检查稿。");
  await requireTaskAccess(task);
  return { draft, task, spec: draft.spec };
}

export async function draftList(actorId: string, taskId: string) {
  const task = await db.query.tasks.findFirst({ where: and(eq(tasks.id, taskId), eq(tasks.actorId, actorId)) });
  if (!task) throw new HttpError(404, "找不到草稿。");
  await requireTaskAccess(task);
  return db.select({ attempt: slideDrafts.attempt, status: slideDrafts.status, checks: slideDrafts.checks })
    .from(slideDrafts).where(eq(slideDrafts.taskId, taskId)).orderBy(asc(slideDrafts.attempt));
}
