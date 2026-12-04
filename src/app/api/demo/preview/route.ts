import { actor, HttpError } from "@/server/dal";
import { publishSpec } from "@/server/services/artifacts";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";
import { demoSpec } from "@/shared/contracts/slides";

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    if (process.env.BOTBOT_DEMO !== "true") throw new HttpError(404, "演示模式未开启。");
    const input = await request.json();
    const spec = structuredClone(demoSpec);
    if (input.assetId) spec.slides[0].image = { assetId: uuid.parse(input.assetId), alt: "社区活动现场" };
    return json(await publishSpec({
      actorId: who.id, threadId: uuid.parse(input.threadId), spec,
      baseId: input.baseId ? uuid.parse(input.baseId) : undefined, signal: request.signal,
    }), 201);
  });
}
