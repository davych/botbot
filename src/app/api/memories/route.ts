import { actor } from "@/server/dal";
import { changeMemory, memoryInput, memoryList } from "@/server/services/memories";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

export function GET(request: Request) {
  return handle(async () => json(await memoryList(
    await actor(request.headers), uuid.parse(new URL(request.url).searchParams.get("thread")),
  )));
}
export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    return json(await changeMemory(await actor(request.headers), memoryInput.parse(await request.json())));
  });
}
