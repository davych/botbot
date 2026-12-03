import { actor } from "@/server/dal";
import { listSkills, saveSkill } from "@/server/services/skills";
import { handle, json, sameOrigin } from "@/server/web";
import { botSkillInput } from "@/shared/contracts/config";

export function GET(request: Request) {
  return handle(async () => json(await listSkills(await actor(request.headers), true)));
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    return json(await saveSkill(await actor(request.headers), botSkillInput.parse(await request.json()), "platform"), 201);
  });
}
