import { actor } from "@/server/dal";
import { saveSkill } from "@/server/services/bots";
import { handle, json, sameOrigin } from "@/server/web";
import { botSkillInput } from "@/shared/contracts/config";

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    return json(await saveSkill(await actor(request.headers), botSkillInput.parse(await request.json())), 201);
  });
}
