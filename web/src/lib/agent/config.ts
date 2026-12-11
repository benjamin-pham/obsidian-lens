export const LIMITS = {
  maxReads: 8,
  maxReadChars: 40_000,
  sectionCap: 6_000,
  searchLimit: 8,
  neighborDepth: 2,
  neighborMax: 30,
  hubCount: 20,
  snippetChars: 150,
  maxConcurrentRuns: 2,
  runTimeoutMs: 180_000,
  /** Max lengths of free-string MCP tool inputs. */
  maxQuoteChars: 2_000,
  maxQueryChars: 500,
  maxHeadingChars: 500,
  maxPathChars: 1_000,
  maxSectionKeyChars: 500,
} as const;

export function agentEnabled(): boolean {
  return process.env.AGENT_ENABLED === "1";
}

export function mcpBaseUrl(): string {
  return (
    process.env.AGENT_MCP_BASE_URL || `http://127.0.0.1:${process.env.PORT ?? 3000}`
  );
}

export const ATTACHMENT_LIMITS = {
  maxFiles: 5,
  maxTextBytes: 100 * 1024,
  maxImageBytes: 4 * 1024 * 1024,
  maxTotalBytes: 12 * 1024 * 1024,
} as const;

export const TEXT_ATTACHMENT_EXTS = ['.md', '.txt', '.csv', '.json'] as const;
