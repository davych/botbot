import { avatarUploadLimit } from "@/shared/contracts/bot-avatar";
import { actor, HttpError } from "@/server/dal";
import { encodeBotAvatar } from "@/server/services/bot-avatar";
import { botHistory, botSettings, saveBot } from "@/server/services/bots";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";
import { botInput } from "@/shared/contracts/config";

export function GET(request: Request) {
  return handle(async () => {
    const who = await actor(request.headers);
    const id = new URL(request.url).searchParams.get("id");
    return json(id ? await botHistory(who, uuid.parse(id)) : await botSettings(who));
  });
}
export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    if (!request.headers.get("content-type")?.startsWith("multipart/form-data;")) {
      return json(await saveBot(who, botInput.parse(await request.json())), 201);
    }
    // Bound the multipart envelope as well as the file, including chunked uploads.
    const limit = avatarUploadLimit + 128 * 1024;
    if (Number(request.headers.get("content-length")) > limit) throw new HttpError(413, "头像须在 1 MB 以内。");
    const reader = request.body?.getReader();
    if (!reader) throw new HttpError(400, "请选择头像文件。");
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new HttpError(413, "头像须在 1 MB 以内。");
      }
      chunks.push(value);
    }
    const form = await new Response(Buffer.concat(chunks, length), { headers: request.headers }).formData()
      .catch(() => { throw new HttpError(400, "无法读取头像上传。"); });
    const fields = form.get("bot");
    const avatar = form.get("avatar");
    if (typeof fields !== "string" || !(avatar instanceof File)) throw new HttpError(400, "请选择头像文件。");
    const input = botInput.parse(JSON.parse(fields));
    return json(await saveBot(who, input, await encodeBotAvatar(avatar)), 201);
  });
}
