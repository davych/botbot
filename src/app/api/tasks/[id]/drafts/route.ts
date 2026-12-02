import { actor } from "@/server/dal";
import { draftList } from "@/server/artifacts/access";
import { handle, json } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => json(await draftList((await actor(request.headers)).id, uuid.parse((await params).id))));
}
