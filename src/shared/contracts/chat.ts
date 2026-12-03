import { z } from "zod";
import { expectations } from "./slides";

export const uuid = z.uuid();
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
export const sendMessageInput = z.object({
  threadId: uuid, clientId: z.string().min(1).max(100), text: z.string().trim().min(1).max(16000),
  options: taskOptions.optional(),
  botIds: z.array(uuid).max(8).optional(),
  providerSelection: providerSelection.optional(),
});
export type SendMessage = z.infer<typeof sendMessageInput>;
