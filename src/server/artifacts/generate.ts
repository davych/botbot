import { EventType } from "@ag-ui/core";
import { generateText, Output, tool } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { and, asc, eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { db } from "../db";
import { agentRuns, artifactVersions, slideDrafts, tasks, toolCalls, usageRecords } from "../db/schema";
import { HttpError } from "../dal";
import { enqueue } from "../queue";
import { pinnedModel } from "../providers/model";
import { assetIds, publishSpec, revisionBase, scopedAssets } from "../services/artifacts";
import { resolveBotScope } from "../services/bot-scope";
import { defaultStorage } from "../storage/config";
import { channelEvent } from "../services/channel-events";
import { buildContext } from "../agent/context";
import { NeedsAttention, checkRun, emit, finish, saveEvents, type RunningTask } from "../agent/state";
import { demoSpec, slideSpec, type Expectations, type SlideCheck, type SlideSpec } from "@/shared/contracts/slides";
import { verifySlides } from "./validation";
import { artifactTools } from "@/shared/contracts/artifacts";
import { finishDelivery, markArtifactUpload } from "./ready";
import { activityEvent } from "@/shared/contracts/activity";
import { tokenReading } from "../agent/usage";

export async function scheduleSlides(boss: PgBoss, task: RunningTask, options = task.options) {
  const storageId = task.storageVersionId ?? await defaultStorage().catch(error => {
    if (error instanceof HttpError && error.status === 409) return null;
    throw error;
  });
  await db.transaction(async tx => {
    await checkRun(tx, task);
    const jobId = await enqueue(boss, tx, task.id, "slides");
    await tx.update(tasks).set({ jobId, options, state: "waiting_tool", storageVersionId: storageId, updatedAt: new Date() }).where(eq(tasks.id, task.id));
    await tx.update(agentRuns).set({ state: "waiting_tool", updatedAt: new Date() }).where(eq(agentRuns.id, task.runId));
    await channelEvent(tx, task.threadId, { kind: "task", id: task.id, state: "waiting_tool" });
    await saveEvents(tx, task.id, [
      { type: EventType.STATE_SNAPSHOT, snapshot: { taskId: task.id, state: "waiting_tool" } },
    ]);
  });
}

export function fixtureSpec(expected: Expectations, base?: SlideSpec, assets?: string[], invalid = false): SlideSpec {
  const spec = structuredClone(base ?? demoSpec);
  if (expected.language === "en" && !base) {
    spec.language = "en";
    spec.title = "Neighborhood workshop";
    spec.slides = [
      { layout: "cover", title: "Neighborhood workshop", subtitle: "How neighbors put ideas to work" },
      { layout: "body", title: "Goals", bullets: ["Collect the issues residents care about", "Choose a feasible project", "Assign roles and dates"] },
      { layout: "metrics", title: "In numbers", metrics: [{ label: "Attendees", value: "30" }, { label: "Groups", value: "3" }, { label: "Minutes", value: "120" }] },
      { layout: "body", title: "Next steps", bullets: ["Form groups", "Review priority proposals", "Set the next check-in"] },
    ];
  }
  if (base) spec.slides[0].title = spec.language === "en" ? "Neighborhood workshop · Updated" : "社区共创活动 · 修订";
  const count = expected.pageCount ?? spec.slides.length;
  while (spec.slides.length < count) spec.slides.push({ layout: "body", title: "行动计划", bullets: ["明确下一步的负责人和时间。"] });
  spec.slides = spec.slides.slice(0, count);
  if (assets?.length) spec.slides[0].image = { assetId: assets[0], alt: "活动素材" };
  for (const [index, section] of (expected.sections ?? []).entries()) {
    if (index < spec.slides.length && !spec.slides.some(slide => slide.title.includes(section))) spec.slides[index].title = section;
  }
  const last = spec.slides.at(-1);
  if (last && expected.sources?.length) last.sources = expected.sources.slice(0, 3);
  if (expected.numbers?.length) {
    spec.slides[spec.slides.length - 1] = {
      layout: "body", title: last?.title ?? spec.title, bullets: [expected.numbers.join(" / ")], sources: last?.sources, image: last?.image,
    };
  }
  if (invalid) spec.slides[0] = { layout: "body", title: "版面测试", bullets: Array.from({ length: 6 }, () => "检查文本".repeat(78).slice(0, 300)) };
  return spec;
}

function fixtureModel(spec: SlideSpec) {
  return new MockLanguageModelV4({
    modelId: "botbot-fixture-slides",
    doGenerate: {
      content: [{ type: "text", text: JSON.stringify(spec) }], finishReason: { unified: "stop", raw: "stop" },
      usage: { inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 0, text: 0, reasoning: 0 } },
      warnings: [],
    },
  });
}

async function priorSpec(task: RunningTask) {
  if (!task.options.baseVersionId) return undefined;
  const view = await revisionBase(await resolveBotScope(task.actorId, task.threadId, task.botId), task.options.baseVersionId);
  if (view.kind !== "slide_deck") throw new HttpError(409, "修订版本需要沿用原产物类型。");
  if (view.currentId !== (task.options.baseCurrentId ?? view.versionId)) throw new HttpError(409, "产物已更新，请重新确认修订版本。");
  return view.spec;
}

async function record(task: RunningTask, attempt: number, spec: SlideSpec | null, checks: SlideCheck[], usage?: typeof usageRecords.$inferInsert) {
  return db.transaction(async tx => {
    await checkRun(tx, task);
    const [draft] = await tx.insert(slideDrafts).values({
      taskId: task.id, attempt, spec, checks, status: spec ? "candidate" : "invalid",
    }).returning();
    if (usage) await tx.insert(usageRecords).values(usage);
    return draft;
  });
}

export async function generateSlides(boss: PgBoss, task: RunningTask, signal: AbortSignal) {
  const previousPublication = await db.query.artifactVersions.findFirst({ where: eq(artifactVersions.taskId, task.id) });
  if (previousPublication) {
    await reply(boss, task);
    return;
  }
  const configured = task.modelVersionId && task.providerVersionId ? await pinnedModel(task.modelVersionId, task.providerVersionId) : null;
  const demo = !configured && process.env.BOTBOT_DEMO === "true";
  const call = await db.query.toolCalls.findFirst({ where: and(eq(toolCalls.taskId, task.id), eq(toolCalls.name, "create_presentation")) });
  const initial = call ? artifactTools.create_presentation.inputSchema.parse(call.args).spec : undefined;
  if (!configured && !demo) throw new NeedsAttention("请配置支持结构化输出的模型。");
  if (configured && !call && !configured.capabilities.structured) throw new NeedsAttention("该模型没有声明结构化输出能力。");
  const context = await buildContext(task, configured?.capabilities.contextWindow ?? 32_768, configured?.capabilities.outputTokens ?? 4096, 2200);
  await emit(task, activityEvent({ kind: "skills", skills: context.skills }));
  const explicit = task.options.requirements ?? {};
  const pageCount = /(?:^|[^第\d])(\d{1,2})\s*页/.exec(context.source.body)?.[1];
  const expected: Expectations = { ...explicit };
  if (!expected.pageCount && pageCount && Number(pageCount) >= 1 && Number(pageCount) <= 12 && !task.options.baseVersionId) {
    expected.pageCount = Number(pageCount);
  }
  const base = await priorSpec(task);
  const allowed = [...new Set([...(task.options.assetIds ?? []), ...(base ? assetIds(base) : [])])];
  const assets = await scopedAssets(task.actorId, task.threadId, allowed, db,
    { parent: true, versionId: task.options.baseVersionId, scope: context.scope });
  const materials = assets.map(({ id, name, type, width, height }) => ({ id, name, type, width, height }));
  const drafts = await db.select().from(slideDrafts).where(eq(slideDrafts.taskId, task.id)).orderBy(asc(slideDrafts.attempt));
  let feedback = drafts.at(-1)?.checks ?? [];
  let previous = drafts.at(-1)?.spec ?? base;
  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted();
    let draft = drafts.find(item => item.attempt === attempt);
    if (draft?.status === "invalid") continue;
    if (!draft) {
      await emit(task, { type: EventType.CUSTOM, name: "botbot.slide.validation.v1", value: { attempt: attempt + 1, state: "generating" } });
      let usage: typeof usageRecords.$inferInsert | undefined;
      try {
        const model = configured?.model ?? fixtureModel(fixtureSpec(expected, base, allowed, context.source.body.startsWith("/fixture-overflow") ||
          (context.source.body.startsWith("/fixture-repair") && attempt === 0)));
        const options = {
          model, maxRetries: 0,
          maxOutputTokens: configured?.capabilities.outputTokens ?? 4096,
          abortSignal: AbortSignal.any([signal, AbortSignal.timeout(configured?.timeoutMs ?? 60_000)]),
          system: context.system + "\n制作结构化幻灯片。保留用户明确的数值和来源。只能引用给出的素材 ID。避免长段落。",
          messages: [...context.transcript, { role: "user" as const, content: JSON.stringify({ requirements: expected, materials, base: previous, checks: feedback }) }],
          providerOptions: { ...configured?.providerOptions, openai: { strictJsonSchema: false } },
        };
        let candidate = attempt === 0 ? initial : undefined;
        if (!candidate && call && configured) {
          const generated = await generateText({ ...options,
            tools: { create_presentation: tool(artifactTools.create_presentation) },
            toolChoice: { type: "tool", toolName: "create_presentation" },
          });
          usage = tokenReading(task, 20 + attempt, generated.totalUsage, [options.system, options.messages],
            generated.toolCalls[0]?.input ?? generated.text);
          candidate = artifactTools.create_presentation.inputSchema.parse(generated.toolCalls[0]?.input).spec;
        }
        if (!candidate) {
          const generated = await generateText({ ...options, output: Output.object({ schema: slideSpec }) });
          usage = tokenReading(task, 20 + attempt, generated.totalUsage, [options.system, options.messages], generated.text);
          candidate = slideSpec.parse(generated.output);
        }
        if (configured?.apiKey && JSON.stringify(candidate).includes(configured.apiKey)) throw new Error("Invalid candidate content");
        draft = await record(task, attempt, candidate, [], usage);
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof HttpError) throw error;
        feedback = [{ code: "structure", detail: "候选内容没有完整满足 SlideSpec。" }];
        await record(task, attempt, null, feedback, usage);
        continue;
      }
    }
    if (!draft.spec) continue;
    previous = draft.spec;
    const report = await verifySlides(task, draft.id, draft.spec, expected, allowed, signal).catch(error => {
      if (signal.aborted) throw error;
      throw new NeedsAttention("Chromium 检查不可用，请确认 Web 与浏览器依赖。");
    });
    feedback = report.checks;
    if (feedback.length) {
      await db.transaction(async tx => {
        await checkRun(tx, task);
        await tx.update(slideDrafts).set({ status: "invalid", checks: feedback }).where(eq(slideDrafts.id, draft.id));
      });
      continue;
    }
    const draftId = draft.id;
    const { screenshotHash } = report;
    if (!screenshotHash) throw new NeedsAttention("未生成可核验的幻灯片截图。");
    await markArtifactUpload(task, { id: draftId, screenshotHash });
    await publishSpec({
      actorId: task.actorId, threadId: task.threadId, spec: draft.spec, intentId: draftId, taskId: task.id,
      baseId: task.options.baseVersionId, expectedCurrentId: task.options.baseCurrentId, storageId: task.storageVersionId ?? undefined, signal,
      guard: async tx => {
        if (process.env.BOTBOT_DEMO === "true" && process.env.BOTBOT_TEST_CRASH_PHASE === "upload") process.kill(process.pid, "SIGKILL");
        await checkRun(tx, task);
      },
      committed: async (tx, output) => {
        await tx.update(slideDrafts).set({ status: "ready", screenshotHash, checks: [], spec: null }).where(eq(slideDrafts.id, draftId));
        await finishDelivery(tx, boss, task, output, call?.id);
      },
    });
    return;
  }
  throw new NeedsAttention("三次检查后仍需调整。可以查看草稿诊断。");
}

function readyMessage(title?: string) {
  const id = globalThis.crypto.randomUUID();
  const text = title ? "《" + title + "》已通过检查，可以打开网页预览。" : "幻灯片已通过检查，可以打开网页预览。";
  return { id, text, events: [
    { type: EventType.TEXT_MESSAGE_START, messageId: id, role: "assistant" },
    { type: EventType.TEXT_MESSAGE_CONTENT, messageId: id, delta: text },
    { type: EventType.TEXT_MESSAGE_END, messageId: id },
  ] };
}

async function reply(boss: PgBoss, task: RunningTask) {
  const message = readyMessage();
  await emit(task, ...message.events);
  await finish(boss, task, "succeeded", undefined, message);
}
