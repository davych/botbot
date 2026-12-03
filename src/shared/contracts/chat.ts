import { z } from "zod";
import { expectations } from "./slides";

export const uuid = z.uuid();
export const isImageAsset = (type: string) => type.startsWith("image/");
export type ChatAsset = { id: string; name: string; type: string; width: number; height: number };
export const taskOptions = z.object({
  baseVersionId: uuid.optional(),
  reviewVersionId: uuid.optional(),
  artifact: z.literal("slide_deck").optional(),
  requirements: expectations.optional(),
  assetIds: z.array(uuid).max(8).optional(),
}).strict();
export type TaskOptions = z.infer<typeof taskOptions> & { baseCurrentId?: string };
const providerSelection = z.object({ providerId: uuid, modelProfileId: uuid }).strict();
export type ProviderSelection = z.infer<typeof providerSelection>;
const modelRoute = z.object({ botId: uuid.nullable(), modelVersionId: uuid.nullable(), providerVersionId: uuid.nullable() }).strict();
export type ModelRoute = z.infer<typeof modelRoute>;
export const sendMessageInput = z.object({
  threadId: uuid, clientId: z.string().min(1).max(100), text: z.string().trim().min(1).max(16000),
  options: taskOptions.optional(),
  botIds: z.array(uuid).max(8).optional(),
  providerSelection: providerSelection.optional(),
  modelRoutes: z.array(modelRoute).max(8).optional(),
});
export type SendMessage = z.infer<typeof sendMessageInput>;
