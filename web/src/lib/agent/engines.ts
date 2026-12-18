import { accessSync, constants, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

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

export interface EngineDeps {
  which?: (bin: string) => string | null;
  env?: Record<string, string | undefined>;
  /** Returns the CLI's version string (e.g. "2.1.319"), or null if unknown. */
  version?: (bin: string) => string | null;
}

/** Engine info as sent to the browser: no server filesystem path. */
export type PublicEngineInfo = Omit<EngineInfo, "binary">;

export function toPublicEngine(e: EngineInfo): PublicEngineInfo {
  const { binary: _binary, ...rest } = e;
  void _binary;
  return rest;
}

/** Claude CLI version the pinned @anthropic-ai/claude-agent-sdk (0.3.319) targets. */
export const CLAUDE_CLI_VERSION = "2.1.319";

/**
 * codex-cli versions whose built-in tool inventory was verified with the
 * isolated config `buildCodexConfig` produces (spike 1: tool list, `ls /`
 * refused, reading ~/.codex/config.toml refused). Anything else is refused:
 * newer CLIs enable new built-in tools by default. 0.164.0: spike 1;
 * 0.175.0 (bundled with @openai/codex-sdk 0.175.0): re-verified 2026-12-10,
 * see the spikes doc. Add a version only after re-running those checks.
 */
export const CODEX_CLI_VERSIONS: readonly string[] = ["0.164.0", "0.175.0"];

/** Verified Antigravity CLI (`agy`) versions whose output & tool behavior match the Gemini adapter. */
export const AGY_CLI_VERSIONS: readonly string[] = ["1.6.0"];

const DEFAULT_CLAUDE_MODELS: ModelOption[] = [
  { id: "claude-opus-5-5", label: "opus" },
  { id: "claude-sonnet-5-5", label: "sonnet" },
  { id: "claude-haiku-5-5", label: "haiku" },
];
const DEFAULT_CODEX_MODELS: ModelOption[] = [{ id: "gpt-6.1-sol", label: "gpt-6.1-sol" }];
const DEFAULT_GEMINI_MODELS: ModelOption[] = [
  { id: "gemini-4-neon-medium", label: "neon" },
  { id: "gemini-4-carbon-medium", label: "carbon" },
  { id: "gemini-4-hydrogen-medium", label: "hydrogen" },
];

function parseModels(raw: string | undefined, fallback: ModelOption[]): ModelOption[] {
  const ids = (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return ids.length ? ids.map((id) => ({ id, label: id })) : fallback;
}

/** True for a PATH entry such as `<app>/node_modules/.bin` (npm run puts it first). */
export function isNodeModulesBin(dir: string): boolean {
  const parts = path.normalize(dir).split(path.sep).filter(Boolean);
  return parts.length >= 2 && parts[parts.length - 1] === ".bin" && parts[parts.length - 2] === "node_modules";
}

/**
 * PATH lookup (no shell). Absolute/relative paths with a separator are checked
 * directly. `skipNodeModulesBin` ignores `node_modules/.bin` entries so the
 * resolved binary does not depend on whether the app was started via `npm run`.
 * On win32, expands extensionless names with `PATHEXT` and checks `isFile()`.
 */
export function defaultWhich(
  bin: string,
  env: Record<string, string | undefined> = process.env,
  opts: { skipNodeModulesBin?: boolean; platform?: NodeJS.Platform } = {},
): string | null {
  const platform = opts.platform ?? process.platform;
  const isExplicit = path.isAbsolute(bin) || bin.includes("/") || bin.includes("\\");
  const baseCandidates = isExplicit
    ? [bin]
    : (env.PATH ?? "")
        .split(path.delimiter)
        .filter(Boolean)
        .filter((d) => !(opts.skipNodeModulesBin && isNodeModulesBin(d)))
        .map((d) => path.join(d, bin));

  const expandWin32 = platform === "win32" && path.extname(bin) === "";
  const exts = expandWin32
    ? [
        ...new Set(
          (env.PATHEXT || ".EXE;.CMD;.BAT;.COM")
            .split(";")
            .filter(Boolean)
            .flatMap((ext) => [ext.toLowerCase(), ext]),
        ),
      ]
    : [];
  const candidates = expandWin32
    ? baseCandidates.flatMap((c) => [...exts.map((ext) => c + ext), c])
    : baseCandidates;

  for (const c of candidates) {
    try {
      if (platform !== "win32") accessSync(c, constants.X_OK);
      if (statSync(c).isFile()) return c;
    } catch {
      /* try next */
    }
  }
  return null;
}

function probeVersion(bin: string): string | null {
  try {
    const out = execFileSync(bin, ["--version"], { timeout: 3000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return /\d+\.\d+\.\d+/.exec(out)?.[0] ?? null;
  } catch {
    return null;
  }
}

const versionCache = new Map<string, { key: string; version: string | null }>();

/**
 * `<bin> --version`, cached per binary path + mtime/size/inode so GET /engines
 * and every run POST do not spawn a process. Replacing the binary invalidates it.
 */
export function cachedVersion(
  bin: string,
  probe: (bin: string) => string | null = probeVersion,
  stat: (bin: string) => { mtimeMs: number; size: number; ino: number } = statSync,
): string | null {
  let key: string;
  try {
    const st = stat(bin);
    key = `${st.mtimeMs}:${st.size}:${st.ino}`;
  } catch {
    return probe(bin);
  }
  const hit = versionCache.get(bin);
  if (hit && hit.key === key) return hit.version;
  const version = probe(bin);
  versionCache.set(bin, { key, version });
  return version;
}

/** Test helper. */
export function clearVersionCache(): void {
  versionCache.clear();
}

const defaultVersion = (bin: string) => cachedVersion(bin);

function applyAllowListedVersion(
  info: EngineInfo,
  bin: string,
  binPath: string | null,
  allowedVersions: readonly string[],
  version: (bin: string) => string | null,
): void {
  if (!binPath) {
    info.reason = `${bin} is not installed`;
    return;
  }
  const v = version(binPath);
  if (!v || !allowedVersions.includes(v)) {
    info.available = false;
    info.reason = v
      ? `${bin} ${v} has not been verified (requires ${allowedVersions.join(" or ")})`
      : `could not determine the ${bin} version (requires ${allowedVersions.join(" or ")})`;
  }
}

export function listEngines(deps: EngineDeps = {}): EngineInfo[] {
  const env = deps.env ?? process.env;
  const which = deps.which ?? ((b: string) => defaultWhich(b, env));
  // Codex: skip node_modules/.bin (the SDK bundles its own, unverified codex there).
  const whichCodex = deps.which ?? ((b: string) => defaultWhich(b, env, { skipNodeModulesBin: true }));
  const version = deps.version ?? defaultVersion;

  const claudeBin = env.AGENT_CLAUDE_BIN || "claude";
  const codexBin = env.AGENT_CODEX_BIN || "codex";
  const geminiBin = env.AGENT_GEMINI_BIN || "agy";

  const claudePath = which(claudeBin);
  const claude: EngineInfo = {
    id: "claude",
    label: "Claude",
    available: !!claudePath,
    binary: claudePath ?? claudeBin,
    models: parseModels(env.AGENT_CLAUDE_MODELS, DEFAULT_CLAUDE_MODELS),
    supportsImages: true,
  };
  if (!claudePath) claude.reason = `${claudeBin} is not installed`;
  else {
    const v = version(claudePath);
    // Unknown version (probe failed) is not treated as a mismatch.
    if (v && v !== CLAUDE_CLI_VERSION) {
      claude.available = false;
      claude.reason = `${claudeBin} ${v} does not match the SDK (requires ${CLAUDE_CLI_VERSION})`;
    }
  }

  const codexPath = whichCodex(codexBin);
  const codex: EngineInfo = {
    id: "codex",
    label: "Codex",
    available: !!codexPath,
    binary: codexPath ?? codexBin,
    models: parseModels(env.AGENT_CODEX_MODELS, DEFAULT_CODEX_MODELS),
    supportsImages: true,
  };
  // Unlike Claude, an unknown Codex version is refused: the tool inventory
  // (shell, file edit, web search) depends on the exact CLI version.
  applyAllowListedVersion(codex, codexBin, codexPath, CODEX_CLI_VERSIONS, version);

  const geminiPath = which(geminiBin);
  const gemini: EngineInfo = {
    id: "gemini",
    label: "Gemini",
    available: !!geminiPath,
    binary: geminiPath ?? geminiBin,
    models: parseModels(env.AGENT_GEMINI_MODELS, DEFAULT_GEMINI_MODELS),
    supportsImages: false,
  };
  // Strict version allow-list for agy, matching Codex's policy.
  applyAllowListedVersion(gemini, geminiBin, geminiPath, AGY_CLI_VERSIONS, version);

  return [claude, codex, gemini];
}
