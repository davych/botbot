import Ajv from "ajv";
import { createMCPClient } from "@ai-sdk/mcp";
import type { McpAuth, RemoteTool } from "@/shared/contracts/mcp";
import { safeToolName } from "@/shared/contracts/mcp";
import { mcpUrl, scopedHttp } from "./network";

const ajv = new Ajv({ allErrors: false, addUsedSchema: false, validateFormats: false, strict: false });
const forbidden = new Set(["$ref", "$id", "$dynamicRef", "$recursiveRef", "$async", "pattern", "patternProperties", "format", "propertyNames"]);
const schemas = new Map<string, ReturnType<typeof ajv.compile>>();

function constrainedSchema(schema: Record<string, unknown>) {
  if (schema.type !== "object" || JSON.stringify(schema).length > 16_000) throw new Error("Invalid MCP input schema");
  function visit(value: unknown, depth: number) {
    if (depth > 10) throw new Error("MCP input schema depth exceeded");
    if (Array.isArray(value)) {
      if (value.length > 80) throw new Error("MCP schema array too large");
      for (const item of value) visit(item, depth + 1);
    } else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        if (forbidden.has(key)) throw new Error("Unsupported MCP schema keyword");
        visit(item, depth + 1);
      }
    }
  }
  visit(schema, 0);
  return schema;
}

export function checkRemoteInput(tool: RemoteTool, input: Record<string, unknown>) {
  const key = JSON.stringify(tool.inputSchema);
  let validate = schemas.get(key);
  if (!validate) {
    validate = ajv.compile(constrainedSchema(tool.inputSchema));
    if (schemas.size >= 100) schemas.clear();
    schemas.set(key, validate);
  }
  if (!validate(input)) throw new Error("MCP arguments did not match the versioned input schema");
}

async function connect<T>(endpoint: string, auth: McpAuth, call: (client: Awaited<ReturnType<typeof createMCPClient>>) => Promise<T>, signal?: AbortSignal) {
  const url = mcpUrl(endpoint);
  const http = scopedHttp(url, signal);
  const headers: Record<string, string> = {};
  if (auth.kind === "bearer") headers.Authorization = "Bearer " + auth.token;
  if (auth.kind === "api-key") headers[auth.name] = auth.token;
  let client;
  try {
    client = await createMCPClient({ transport: { type: "http", url: url.href, headers, fetch: http.fetch, redirect: "error" },
      onUncaughtError: () => {} });
    return await call(client);
  } finally {
    try { await client?.close(); } catch { /* Connection state is scoped to the execution. */ }
    await http.close();
  }
}

function clearSecret(text: string, auth: McpAuth) {
  return auth.kind === "none" ? text : text.replaceAll(auth.token, "[已隐藏]");
}

export async function discoverTools(endpoint: string, auth: McpAuth, allowRead: boolean) {
  return connect(endpoint, auth, async client => {
    const listed = await client.listTools();
    const tools: RemoteTool[] = [];
    const seen = new Set<string>();
    for (const row of listed.tools.slice(0, 30)) {
      if (!safeToolName.safeParse(row.name).success || seen.has(row.name)) continue;
      if (auth.kind !== "none" && (row.name.includes(auth.token) || JSON.stringify(row.inputSchema).includes(auth.token))) continue;
      try {
        const schema = constrainedSchema(row.inputSchema);
        ajv.compile(schema);
        seen.add(row.name);
        tools.push({
          name: row.name, description: clearSecret(row.description ?? row.name, auth).slice(0, 300), inputSchema: schema,
          readOnly: allowRead && row.annotations?.readOnlyHint === true,
        });
      } catch { /* Tools with unsupported declarations are excluded. */ }
    }
    return tools;
  });
}

export async function invokeTool(endpoint: string, auth: McpAuth, tool: RemoteTool, input: Record<string, unknown>, signal: AbortSignal) {
  checkRemoteInput(tool, input);
  if (auth.kind !== "none" && JSON.stringify(input).includes(auth.token)) throw new Error("MCP arguments contain credentials");
  return connect(endpoint, auth, async client => {
    const reply = await client.callTool({ name: tool.name, arguments: input, options: { signal } });
    if (reply.isError || !Array.isArray(reply.content)) throw new Error("MCP tool returned an error");
    const text = reply.content.flatMap(item => item.type === "text" && typeof item.text === "string" ? [item.text] : []).join("\n");
    return clearSecret(text, auth).slice(0, 8000);
  }, signal);
}
