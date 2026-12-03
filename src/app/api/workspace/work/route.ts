import { actor } from "@/server/dal";
import { workItems } from "@/server/services/work";
import { handle, json } from "@/server/web";

export function GET(request: Request) {
  return handle(async () => json(await workItems((await actor(request.headers)).id)));
}
