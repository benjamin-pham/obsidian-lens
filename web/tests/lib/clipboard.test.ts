// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "@/lib/clipboard";

afterEach(() => { vi.restoreAllMocks(); });
function clipboard(value: unknown) { vi.spyOn(navigator, "clipboard", "get").mockReturnValue(value as Clipboard); }
function execCommand(implementation: () => boolean) {
  return vi.spyOn(document, "execCommand").mockImplementation(implementation);
}
// jsdom has neither native clipboard API nor execCommand.
Object.defineProperty(navigator, "clipboard", { configurable: true, get: () => undefined });
Object.defineProperty(document, "execCommand", { configurable: true, writable: true, value: () => false });

describe("copyText", () => {
  it("uses the clipboard API without the fallback when successful", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    const exec = execCommand(() => false);
    expect(await copyText("hello")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
    expect(exec).not.toHaveBeenCalled();
  });
  it("falls back after rejection and removes the selected temporary textarea", async () => {
    clipboard({ writeText: vi.fn().mockRejectedValue(new Error("denied")) });
    const exec = execCommand(() => {
      const textarea = document.querySelector("textarea")!;
      expect(textarea.value).toBe("fallback text");
      expect(textarea.selectionStart).toBe(0);
      expect(textarea.selectionEnd).toBe(13);
      return true;
    });
    expect(await copyText("fallback text")).toBe(true);
    expect(exec).toHaveBeenCalledWith("copy");
    expect(document.querySelector("textarea")).toBeNull();
  });
  it("returns false when clipboard is missing and fallback fails", async () => {
    clipboard(undefined);
    execCommand(() => false);
    expect(await copyText("hello")).toBe(false);
    expect(document.querySelector("textarea")).toBeNull();
  });
});
