import { retryExecution } from "@/server/agent/executions";
import { actor } from "@/server/dal";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    sameOrigin(request);
    return json(await retryExecution((await actor(request.headers)).id, uuid.parse((await params).id),
      new URL(request.url).searchParams.get("mode") === "regenerate"), 202);
  });
}
