import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "vitest";
import { computeUnlinkedMentions } from "@/lib/obsidian/unlinked-mentions";
import { createVaultIndexService } from "@/lib/obsidian/vault-service";

const NOTES = 20_000;
const FOLDERS = 100;
const LINKS_PER_NOTE = 10;
const TARGET_BASENAME = "Zebra Quantum Lattice";
const TARGET_PLANTED = 60;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = (
  "alpha beta gamma delta epsilon river stone cloud forest garden window market engine signal harbor " +
  "planet bridge circuit pattern memory design review sprint backlog release vault graph canvas folder " +
  "theory method result survey reading chapter summary outline draft insight project meeting decision"
).split(" ");

function ms(n: number): string {
  return n.toFixed(1);
}

function pct(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

async function generateVault(root: string): Promise<{ aliasCount: number }> {
  const rnd = mulberry32(20260101);
  const pick = <T>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];
  const names: string[] = [];
  const dirs: string[] = [];
  for (let f = 0; f < FOLDERS; f++) {
    const d = `folder-${String(f).padStart(3, "0")}`;
    dirs.push(d);
    fs.mkdirSync(path.join(root, d), { recursive: true });
  }
  const aliasOf: (string | null)[][] = [];
  for (let i = 0; i < NOTES; i++) {
    names.push(i === 0 ? TARGET_BASENAME : `Note ${i}`);
    const n = Math.floor(rnd() * 4);
    aliasOf.push(Array.from({ length: n }, (_, k) => `Alias ${i}-${k}`));
  }
  const allAliases: string[] = aliasOf.flat() as string[];
  const planted = new Set<number>();
  while (planted.size < TARGET_PLANTED) planted.add(1 + Math.floor(rnd() * (NOTES - 1)));
  const sentence = () => {
    const w: string[] = [];
    for (let i = 0; i < 12; i++) w.push(pick(WORDS));
    return w.join(" ") + ".";
  };
  let aliasCount = 0;
  for (let i = 0; i < NOTES; i++) {
    const fm: string[] = ["---"];
    const aliases = aliasOf[i] as string[];
    aliasCount += aliases.length;
    if (aliases.length) fm.push(`aliases: [${aliases.map((a) => `"${a}"`).join(", ")}]`);
    const tagN = Math.floor(rnd() * 6);
    if (tagN) fm.push(`tags: [${Array.from({ length: tagN }, () => `t${Math.floor(rnd() * 200)}/sub${Math.floor(rnd() * 5)}`).join(", ")}]`);
    fm.push("---", "");
    const links: string[] = [];
    for (let k = 0; k < LINKS_PER_NOTE; k++) {
      const r = rnd();
      if (r < 0.7) links.push(`[[${names[Math.floor(rnd() * NOTES)]}]]`);
      else if (r < 0.9 && allAliases.length) links.push(`[[${pick(allAliases)}]]`);
      else links.push(`[[Missing Page ${Math.floor(rnd() * 5000)}]]`);
    }
    const body: string[] = [`# ${names[i]}`, ""];
    if (planted.has(i)) body.push(`We discuss the ${TARGET_BASENAME} idea in passing here.`, "");
    let size = body.join("\n").length + fm.join("\n").length;
    let li = 0;
    while (size < 5000) {
      let line = sentence();
      if (li < links.length && rnd() < 0.5) line += ` See ${links[li++]}.`;
      body.push(line, "");
      size += line.length + 2;
    }
    while (li < links.length) body.push(`See ${links[li++]}.`);
    fs.writeFileSync(
      path.join(root, dirs[i % FOLDERS], `${names[i]}.md`),
      fm.join("\n") + body.join("\n")
    );
  }
  return { aliasCount };
}

it(
  "vault index benchmark (20k notes)",
  async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vault-bench-"));
    const svc = createVaultIndexService({ root, vault: "bench", watch: true, reconcileIntervalMs: 60_000 });
    try {
      const t0 = performance.now();
      const { aliasCount } = await generateVault(root);
      const genMs = performance.now() - t0;

      const c0 = performance.now();
      const index = await svc.getVaultIndex();
      const coldMs = performance.now() - c0;
      global.gc?.();
      const heapMb = process.memoryUsage().heapUsed / 1024 / 1024;
      const noteCount = Object.keys(index.notesBySlug).length;
      let resolved = 0;
      let unresolved = 0;
      for (const l of Object.values(index.outgoingLinksBySlug)) {
        for (const x of l) {
          if (x.resolved) resolved++;
          else unresolved++;
        }
      }

      const warm: number[] = [];
      for (let i = 0; i < 200; i++) {
        const s = performance.now();
        await svc.getVaultIndex();
        warm.push(performance.now() - s);
      }
      warm.sort((a, b) => a - b);

      // Mentions: first call on this snapshot.
      const targetSlug = Object.values(index.notesBySlug).find((n) => n.title === TARGET_BASENAME)!.slug;
      const m0 = performance.now();
      const mentions = computeUnlinkedMentions(index, targetSlug);
      const mentionsMs = performance.now() - m0;

      // Edit via watcher only (never call getVaultIndex while waiting).
      const editRel = path.join("folder-005", "Note 5.md");
      const editFile = path.join(root, editRel);
      const v0 = svc.version;
      const e0 = performance.now();
      fs.writeFileSync(editFile, fs.readFileSync(editFile, "utf8") + "\nEdited by watcher.\n");
      let editWatcherMs = NaN;
      while (performance.now() - e0 < 10_000) {
        if (svc.version > v0) {
          editWatcherMs = performance.now() - e0;
          break;
        }
        await new Promise((r) => setTimeout(r, 1));
      }
      await svc.whenIdle();

      // Explicit markDirty + getVaultIndex.
      const d0 = performance.now();
      fs.writeFileSync(editFile, fs.readFileSync(editFile, "utf8") + "\nEdited again.\n");
      const v1 = svc.version;
      svc.markDirty(["folder-005/Note 5.md"]);
      await svc.getVaultIndex();
      const editDirtyMs = performance.now() - d0;
      const dirtyPublished = svc.version > v1;

      const rows: [string, string, string, string][] = [
        ["cold start (ms)", ms(coldMs), "-", "-"],
        ["warm getVaultIndex p50 (ms)", ms(pct(warm, 50)), "-", "-"],
        ["warm getVaultIndex p95 (ms)", ms(pct(warm, 95)), "< 50", pct(warm, 95) < 50 ? "PASS" : "FAIL"],
        ["edit -> version++ via watcher (ms)", ms(editWatcherMs), "< 2000", editWatcherMs < 2000 ? "PASS" : "FAIL"],
        ["edit markDirty+getVaultIndex (ms)", ms(editDirtyMs), "< 2000", editDirtyMs < 2000 && dirtyPublished ? "PASS" : "FAIL"],
        ["first unlinked mentions (ms)", ms(mentionsMs), "< 200", mentionsMs < 200 ? "PASS" : "FAIL"],
        ["heapUsed after cold start (MB)", ms(heapMb), "-", "-"],
      ];
      const w = Math.max(...rows.map((r) => r[0].length));
      const lines = [
        "",
        `vault: ${noteCount} notes indexed, ${aliasCount} aliases, links resolved=${resolved} unresolved=${unresolved}, mentions=${mentions.length}, generated in ${ms(genMs)} ms, gc=${typeof global.gc === "function"}`,
        `${"metric".padEnd(w)} | value | target | status`,
        ...rows.map((r) => `${r[0].padEnd(w)} | ${r[1]} | ${r[2]} | ${r[3]}`),
        "",
      ];
      fs.writeSync(1, lines.join("\n") + "\n"); // bypass vitest console capture
    } finally {
      svc.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
  600_000
);
