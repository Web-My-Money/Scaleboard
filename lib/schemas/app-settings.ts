import { z } from "zod";
import { ClientLanguageSchema } from "./client";

export const AiProviderSchema = z.enum(["anthropic", "openrouter"]);
export type AiProvider = z.infer<typeof AiProviderSchema>;

/** Empty string means "use the tuned per-module defaults". */
export const ModelIdSchema = z.string().max(120);
export type ModelId = z.infer<typeof ModelIdSchema>;

export const AppSettingsSchema = z.object({
  uiLanguage: ClientLanguageSchema,
  aiProvider: AiProviderSchema,
  defaultModel: ModelIdSchema,
  updatedAt: z.string().datetime(),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const DEFAULT_APP_SETTINGS: Omit<AppSettings, "updatedAt"> = {
  uiLanguage: "es",
  aiProvider: "openrouter",
  defaultModel: "",
};
