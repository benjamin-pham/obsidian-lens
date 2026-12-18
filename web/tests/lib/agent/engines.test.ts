import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AGY_CLI_VERSIONS,
  CODEX_CLI_VERSIONS,
  ENGINE_IDS,
  cachedVersion,
  clearVersionCache,
  defaultWhich,
  isEngineId,
  isNodeModulesBin,
  listEngines,
  toPublicEngine,
} from "@/lib/agent/engines";

const found = (b: string) => `/usr/bin/${b}`;
const ok = (bin: string) => (bin.endsWith("agy") ? "1.6.0" : bin.endsWith("codex") ? "0.164.0" : "2.1.319");

describe("isEngineId", () => {
  it("accepts known engine ids and rejects anything else", () => {
    expect(ENGINE_IDS).toEqual(["claude", "codex", "gemini"]);
    for (const id of ["claude", "codex", "gemini"]) {
      expect(isEngineId(id)).toBe(true);
    }
    for (const bad of ["", "other", null, 123]) {
      expect(isEngineId(bad)).toBe(false);
    }
  });
});

describe("listEngines", () => {
  it("defaults: claude models map to opus/sonnet/haiku ids; codex gpt-6.1-sol; gemini neon/carbon/hydrogen", () => {
    const engines = listEngines({ which: found, env: {}, version: ok });
    expect(engines).toHaveLength(3);
    const [claude, codex, gemini] = engines;
    expect(claude.models.map((m) => m.id)).toEqual(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]);
    expect(claude.models.map((m) => m.label)).toEqual(["opus", "sonnet", "haiku"]);
    expect(claude).toMatchObject({ id: "claude", label: "Claude", available: true, supportsImages: true });
    expect(codex.models.map((m) => m.id)).toEqual(["gpt-6.1-sol"]);
    expect(codex).toMatchObject({ id: "codex", label: "Codex", available: true, supportsImages: true });
    expect(gemini.models.map((m) => m.id)).toEqual([
      "gemini-4-neon-medium",
      "gemini-4-carbon-medium",
      "gemini-4-hydrogen-medium",
    ]);
    expect(gemini.models.map((m) => m.label)).toEqual(["neon", "carbon", "hydrogen"]);
    expect(gemini).toMatchObject({ id: "gemini", label: "Gemini", available: true, supportsImages: false });
  });
  it("AGENT_CLAUDE_MODELS='a,b' overrides claude models", () => {
    const [claude] = listEngines({ which: found, env: { AGENT_CLAUDE_MODELS: "a, b" }, version: ok });
    expect(claude.models.map((m) => m.id)).toEqual(["a", "b"]);
  });
  it("AGENT_CODEX_MODELS overrides codex models", () => {
    const [, codex] = listEngines({ which: found, env: { AGENT_CODEX_MODELS: "x" }, version: ok });
    expect(codex.models.map((m) => m.id)).toEqual(["x"]);
  });
  it("AGENT_GEMINI_MODELS overrides gemini models", () => {
    const [, , gemini] = listEngines({ which: found, env: { AGENT_GEMINI_MODELS: "m1, m2" }, version: ok });
    expect(gemini.models.map((m) => m.id)).toEqual(["m1", "m2"]);
  });
  it("missing codex binary -> available false with reason", () => {
    const [claude, codex] = listEngines({ which: (b) => (b === "codex" ? null : found(b)), env: {}, version: ok });
    expect(claude.available).toBe(true);
    expect(codex).toMatchObject({ available: false, reason: "codex is not installed" });
  });
  it("uses AGENT_*_BIN overrides", () => {
    const seen: string[] = [];
    const [claude] = listEngines({ which: (b) => (seen.push(b), null), env: { AGENT_CLAUDE_BIN: "/opt/c", AGENT_CODEX_BIN: "/opt/x" } });
    expect(seen).toEqual(["/opt/c", "/opt/x", "agy"]);
    expect(claude.reason).toBe("/opt/c is not installed");

    const seenWithGemini: string[] = [];
    const [, , gemini] = listEngines({
      which: (b) => (seenWithGemini.push(b), null),
      env: { AGENT_GEMINI_BIN: "/opt/agy" },
    });
    expect(seenWithGemini).toEqual(["claude", "codex", "/opt/agy"]);
    expect(gemini).toMatchObject({ available: false, reason: "/opt/agy is not installed" });
  });
  it("claude version mismatch -> unavailable; unknown version stays available", () => {
    const [bad] = listEngines({ which: found, env: {}, version: () => "2.1.337" });
    expect(bad.available).toBe(false);
    expect(bad.reason).toContain("2.1.337");
    const [unknown] = listEngines({ which: found, env: {}, version: () => null });
    expect(unknown.available).toBe(true);
  });
  it("codex: allow-listed version available; other or unknown version unavailable", () => {
    expect(CODEX_CLI_VERSIONS).toContain("0.164.0");
    const [, good] = listEngines({ which: found, env: {}, version: ok });
    expect(good.available).toBe(true);
    const [, bad] = listEngines({ which: found, env: {}, version: (b) => (b.endsWith("codex") ? "0.999.0" : "2.1.319") });
    expect(bad.available).toBe(false);
    expect(bad.reason).toContain("0.999.0");
    expect(bad.reason).toContain("has not been verified");
    const [, unknown] = listEngines({ which: found, env: {}, version: (b) => (b.endsWith("codex") ? null : "2.1.319") });
    expect(unknown.available).toBe(false);
    expect(unknown.reason).toContain("could not determine the");
  });
  it("gemini: allow-listed version available; other or unknown version unavailable", () => {
    expect(AGY_CLI_VERSIONS).toContain("1.6.0");
    const [, , good] = listEngines({ which: found, env: {}, version: ok });
    expect(good.available).toBe(true);
    const [, , bad] = listEngines({ which: found, env: {}, version: (b) => (b.endsWith("agy") ? "1.9.0" : ok(b)) });
    expect(bad.available).toBe(false);
    expect(bad.reason).toContain("1.9.0");
    expect(bad.reason).toContain("has not been verified");
    const [, , unknown] = listEngines({ which: found, env: {}, version: (b) => (b.endsWith("agy") ? null : ok(b)) });
    expect(unknown.available).toBe(false);
    expect(unknown.reason).toContain("could not determine the");
  });
  it("toPublicEngine strips binary", () => {
    const [claude] = listEngines({ which: found, env: {}, version: ok });
    expect(claude.binary).toBe("/usr/bin/claude");
    expect(toPublicEngine(claude)).not.toHaveProperty("binary");
  });
});

describe("defaultWhich", () => {
  it("skipNodeModulesBin ignores node_modules/.bin PATH entries", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "which-"));
    try {
      const nm = path.join(root, "app", "node_modules", ".bin");
      const sys = path.join(root, "sys");
      mkdirSync(nm, { recursive: true });
      mkdirSync(sys);
      for (const d of [nm, sys]) writeFileSync(path.join(d, "codex"), "#!/bin/sh\n", { mode: 0o755 });
      const env = { PATH: [nm, sys].join(path.delimiter) };
      expect(defaultWhich("codex", env)).toBe(path.join(nm, "codex"));
      expect(defaultWhich("codex", env, { skipNodeModulesBin: true })).toBe(path.join(sys, "codex"));
      expect(defaultWhich("codex", { PATH: nm }, { skipNodeModulesBin: true })).toBeNull();
      expect(isNodeModulesBin(nm)).toBe(true);
      expect(isNodeModulesBin(sys)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("win32 resolves PATHEXT executables, explicit .exe names, and backslash paths", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "which-win-"));
    try {
      const dir = path.join(root, "bin");
      mkdirSync(dir);
      const exe = path.join(dir, "agy.exe");
      writeFileSync(exe, "binary");
      const env = { PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" };
      expect(defaultWhich("agy", env, { platform: "win32" })).toBe(exe);
      expect(defaultWhich("agy.exe", env, { platform: "win32" })).toBe(exe);
      const backslashPath = `${dir}\\agy.exe`;
      if (process.platform === "win32") {
        expect(defaultWhich(backslashPath, env, { platform: "win32" })).toBe(backslashPath);
      } else {
        expect(defaultWhich(exe, env, { platform: "win32" })).toBe(exe);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("cachedVersion", () => {
  it("probes once per path + mtime; re-probes when the binary changes", () => {
    clearVersionCache();
    const root = mkdtempSync(path.join(os.tmpdir(), "ver-"));
    try {
      const bin = path.join(root, "codex");
      writeFileSync(bin, "x");
      let calls = 0;
      const probe = () => (calls++, "0.164.0");
      expect(cachedVersion(bin, probe)).toBe("0.164.0");
      expect(cachedVersion(bin, probe)).toBe("0.164.0");
      expect(calls).toBe(1);
      utimesSync(bin, new Date(), new Date(Date.now() + 60_000));
      cachedVersion(bin, probe);
      expect(calls).toBe(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
      clearVersionCache();
    }
  });
});
