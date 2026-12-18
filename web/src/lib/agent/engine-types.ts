export type EngineId = "claude" | "codex" | "gemini";
export const ENGINE_IDS: readonly EngineId[] = ["claude", "codex", "gemini"];

export function isEngineId(value: unknown): value is EngineId {
  return typeof value === "string" && (ENGINE_IDS as readonly string[]).includes(value);
}

export interface ModelOption {
  id: string;
  label: string;
}

export interface EngineInfo {
  id: EngineId;
  label: string;
  available: boolean;
  reason?: string;
  binary?: string;
  models: ModelOption[];
  supportsImages?: boolean;
}

/** Engine info as sent to the browser: no server filesystem path. */
export type PublicEngineInfo = Omit<EngineInfo, "binary">;
