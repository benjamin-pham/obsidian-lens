import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import { snapshotForGolden } from "./fixtures/golden-snapshot";
import { writeRichVault } from "./fixtures/rich-vault";

const GOLDEN_PATH = path.join(__dirname, "__golden__", "rich-vault.json");

describe("vault index golden snapshot", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-golden-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("matches the golden rich-vault index", async () => {
    writeRichVault(tmpDir);
    const index = await buildVaultIndex(tmpDir, "golden");
    const snapshot = snapshotForGolden(index);

    if (process.env.UPDATE_GOLDEN === "1") {
      fs.mkdirSync(path.dirname(GOLDEN_PATH), { recursive: true });
      fs.writeFileSync(GOLDEN_PATH, `${JSON.stringify(snapshot, null, 2)}\n`);
      return;
    }
    expect(snapshot).toEqual(JSON.parse(fs.readFileSync(GOLDEN_PATH, "utf8")));
  });
});
