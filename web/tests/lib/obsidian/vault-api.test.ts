import { describe, expect, it } from "vitest";
import { decodeVaultParam, vaultFromRouteParam } from "@/lib/obsidian/vault-api";

describe("vaultFromRouteParam (route handlers: params already decoded by Next)", () => {
  it("does not decode again: names containing % are kept as-is", () => {
    expect(vaultFromRouteParam("100% notes")).toBe("100% notes");
    expect(vaultFromRouteParam("a%41")).toBe("a%41");
    expect(vaultFromRouteParam("%E0%A4%A")).toBe("%E0%A4%A");
  });

  it("NFC-normalises and rejects non-strings", () => {
    expect(vaultFromRouteParam("Sổ tay".normalize("NFD"))).toBe("Sổ tay".normalize("NFC"));
    expect(vaultFromRouteParam(undefined)).toBeNull();
    expect(vaultFromRouteParam(["a"])).toBeNull();
  });
});

describe("decodeVaultParam (pages/layouts: params arrive percent-encoded)", () => {
  it("decodes exactly once", () => {
    expect(decodeVaultParam(encodeURIComponent("100% notes"))).toBe("100% notes");
    expect(decodeVaultParam(encodeURIComponent("a%41"))).toBe("a%41");
    expect(decodeVaultParam(encodeURIComponent("Sổ tay".normalize("NFD")))).toBe(
      "Sổ tay".normalize("NFC")
    );
  });

  it("returns null for a malformed escape or a non-string", () => {
    expect(decodeVaultParam("%E0%A4%A")).toBeNull();
    expect(decodeVaultParam("100% notes")).toBeNull();
    expect(decodeVaultParam(42)).toBeNull();
  });
});
