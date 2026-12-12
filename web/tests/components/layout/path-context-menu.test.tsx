// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PathContextMenu } from "@/components/layout/path-context-menu";
import { VaultProvider } from "@/components/obsidian/vault-context";
import { usePathMenuStore } from "@/stores/path-menu-store";
import { copyText } from "@/lib/clipboard";
import { copyNoteMarkdown } from "@/lib/obsidian/note-markdown-client";
import type { TreeNode } from "@/lib/obsidian/types";

vi.mock("@/lib/clipboard", () => ({ copyText: vi.fn() }));
vi.mock("@/lib/obsidian/note-markdown-client", () => ({ copyNoteMarkdown: vi.fn() }));
const file: TreeNode = { type: "file", name: "Plan", slug: "Projects/Plan", path: "Projects/Plan.md" };
const folder: TreeNode = { type: "folder", name: "Projects", slug: "Projects", path: "Projects", children: [file] };
const canvas: TreeNode = { type: "file", name: "Board", slug: "Board", path: "Board.canvas", kind: "canvas" };
const tree = [folder, canvas];
beforeEach(() => {
  usePathMenuStore.getState().close();
  vi.mocked(copyText).mockReset().mockResolvedValue(true);
  vi.mocked(copyNoteMarkdown).mockReset().mockResolvedValue(true);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
function open(node = file) {
  render(<VaultProvider vault="demo" vaults={[]}><PathContextMenu tree={tree} /></VaultProvider>);
  act(() => { usePathMenuStore.getState().openPathMenu({ preventDefault() {}, clientX: 30, clientY: 40 }, { kind: "node", node }); });
}
it("offers all four copy actions for a note", () => {
  open();
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Copy path", "Copy URL", "Copy wiki-link", "Copy as Markdown"]);
});
it("does not offer Copy as Markdown for a canvas", () => {
  open(canvas);
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Copy path", "Copy URL", "Copy wiki-link"]);
});
it("Copy as Markdown copies the note, closes, and announces success", async () => {
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy as Markdown" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Copied Markdown"));
  expect(copyNoteMarkdown).toHaveBeenCalledWith("demo", "Projects/Plan");
  expect(copyText).not.toHaveBeenCalled();
  expect(usePathMenuStore.getState().open).toBe(false);
});
it("Copy as Markdown shows Copy failed", async () => {
  vi.mocked(copyNoteMarkdown).mockResolvedValue(false);
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy as Markdown" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Copy failed"));
});
it("offers only Copy path for a folder", () => {
  open(folder);
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Copy path"]);
});
it.each([
  ["Copy URL", "http://localhost:3000/v/demo/notes/Projects/Plan", "Copied URL"],
  ["Copy path", "Projects/Plan.md", "Copied path"],
  ["Copy wiki-link", "[[Plan]]", "Copied wiki-link"],
])("%s copies the expected text, closes, and announces success", async (label, value, message) => {
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: label }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe(message));
  expect(copyText).toHaveBeenCalledWith(value);
  expect(usePathMenuStore.getState().open).toBe(false);
  expect(screen.getByRole("status").getAttribute("aria-live")).toBe("polite");
});
it("shows Copy failed", async () => {
  vi.mocked(copyText).mockResolvedValue(false);
  open();
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy URL" }));
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Copy failed"));
});
it("toast disappears after 1.5 s", async () => {
  open();
  vi.useFakeTimers();
  await act(async () => { fireEvent.click(screen.getByRole("menuitem", { name: "Copy path" })); });
  expect(screen.getByRole("status").textContent).toBe("Copied path");
  act(() => vi.advanceTimersByTime(1499));
  expect(screen.queryByRole("status")).not.toBeNull();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByRole("status")).toBeNull();
});
it("closes on scroll captured from a nested scroller", () => {
  open();
  fireEvent.scroll(document.body);
  expect(usePathMenuStore.getState().open).toBe(false);
});
it("closes on Escape", () => {
  open();
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  expect(usePathMenuStore.getState().open).toBe(false);
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/obsidian/graph-view", () => ({ GraphView: () => null }));
it("mounts the shared menu in the workspace shell", async () => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
  try {
    const { WorkspaceShell } = await import("@/components/layout/workspace-shell");
    render(<WorkspaceShell vault="demo" vaults={[]} tree={tree} notes={[]} tagTree={[]} graph={{ nodes: [], links: [] }}>{null}</WorkspaceShell>);
    act(() => { usePathMenuStore.getState().openPathMenu({ preventDefault() {}, clientX: 30, clientY: 40 }, { kind: "slug", slug: file.slug }); });
    expect(screen.getByRole("menuitem", { name: "Copy URL" })).toBeTruthy();
  } finally {
    vi.unstubAllGlobals();
  }
});
