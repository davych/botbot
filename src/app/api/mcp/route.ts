import { actor } from "@/server/dal";
import { connectionList, manageConnection, saveConnection, testConnection } from "@/server/mcp/config";
import { handle, json, sameOrigin } from "@/server/web";
import { uuid } from "@/shared/contracts/chat";
import { mcpInput, mcpManage, remoteToolInput } from "@/shared/contracts/mcp";

export function GET(request: Request) {
  return handle(async () => {
    const who = await actor(request.headers);
    const id = new URL(request.url).searchParams.get("channel");
    return json(await connectionList(who, id ? uuid.parse(id) : undefined));
  });
}

export function POST(request: Request) {
  return handle(async () => {
    sameOrigin(request);
    const who = await actor(request.headers);
    const input = await request.json();
    if (input?.action === "test") {
      const tool = remoteToolInput.parse(input.tool);
      return json(await testConnection(who, uuid.parse(input.id), tool.name, tool.input, request.signal));
    }
    if (input?.action === "probe" || input?.action === "disconnect") {
      const { id, action } = mcpManage.parse(input);
      return json(await manageConnection(who, id, action));
    }
    return json(await saveConnection(who, mcpInput.parse(input)), 201);
  });
}
