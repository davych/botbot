import { actor } from "@/server/dal";
import { systemBots } from "@/server/services/bots";
import { handle, json } from "@/server/web";

export function GET(request: Request) {
  return handle(async () => {
    await actor(request.headers);
    return json(await systemBots());
  });
}
