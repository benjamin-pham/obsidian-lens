// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText, copyTextAsync } from "@/lib/clipboard";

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

class FakeClipboardItem {
  constructor(public items: Record<string, Promise<Blob>>) {}
}
function withClipboardItem(value: unknown) {
  vi.stubGlobal("ClipboardItem", value);
}

describe("copyTextAsync", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("writes a ClipboardItem before the text resolves, holding a Promise<Blob>", async () => {
    withClipboardItem(FakeClipboardItem);
    const write = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    clipboard({ write, writeText });
    let resolve!: (t: string) => void;
    const pending = copyTextAsync(() => new Promise<string>((r) => { resolve = r; }));
    expect(write).toHaveBeenCalledTimes(1);
    resolve("# md");
    expect(await pending).toBe(true);
    const item = write.mock.calls[0][0][0] as FakeClipboardItem;
    expect(await (await item.items["text/plain"]).text()).toBe("# md");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("falls back to copyText with the same text when write rejects", async () => {
    withClipboardItem(FakeClipboardItem);
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ write: vi.fn().mockRejectedValue(new Error("denied")), writeText });
    const getText = vi.fn(() => Promise.resolve("x"));
    expect(await copyTextAsync(getText)).toBe(true);
    expect(writeText).toHaveBeenCalledWith("x");
    expect(getText).toHaveBeenCalledTimes(1);
  });

  it("uses copyText when ClipboardItem is missing", async () => {
    withClipboardItem(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ write: vi.fn(), writeText });
    expect(await copyTextAsync(() => Promise.resolve("y"))).toBe(true);
    expect(writeText).toHaveBeenCalledWith("y");
  });

  it("returns false without writing when getText rejects", async () => {
    withClipboardItem(undefined);
    const writeText = vi.fn();
    clipboard({ writeText });
    expect(await copyTextAsync(() => Promise.reject(new Error("404")))).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("returns false when write rejects because getText rejected", async () => {
    withClipboardItem(FakeClipboardItem);
    const writeText = vi.fn();
    clipboard({ write: vi.fn().mockRejectedValue(new Error("aborted")), writeText });
    expect(await copyTextAsync(() => Promise.reject(new Error("404")))).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });
});
