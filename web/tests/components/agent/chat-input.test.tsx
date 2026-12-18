// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatInput } from "@/components/agent/chat-input";
import type { PendingAttachment } from "@/lib/agent/attachment-client";
import { useAgentStore } from "@/stores/agent-store";
import type { TreeNode } from "@/lib/obsidian/types";

const tree: TreeNode[] = [
  {
    path: "01 Projects",
    name: "01 Projects",
    slug: "01-projects",
    type: "folder",
    children: [
      { path: "01 Projects/Plan.md", name: "Plan", slug: "plan", type: "file", kind: "note" },
    ],
  },
  { path: "Notes", name: "Notes", slug: "notes", type: "folder", children: [] },
];

function setup() {
  const onSend = vi.fn();
  render(<ChatInput running={false} canSend onSend={onSend} onStop={() => {}} tree={tree} />);
  const box = screen.getByRole("textbox") as HTMLTextAreaElement;
  const type = (value: string) => {
    fireEvent.change(box, { target: { value, selectionStart: value.length, selectionEnd: value.length } });
    box.setSelectionRange(value.length, value.length);
    fireEvent.select(box);
  };
  return { box, onSend, type };
}

afterEach(cleanup);

describe("ChatInput mention picker", () => {
  it("shows matching items for @pl", () => {
    const { type } = setup();
    type("@pl");
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(screen.getByRole("option", { name: /Plan/ })).toBeTruthy();
  });

  it("@file: lists files only", () => {
    const { type } = setup();
    type("@file:");
    const opts = screen.getAllByRole("option");
    expect(opts).toHaveLength(1);
    expect(opts[0].textContent).toContain("Plan");
  });

  it("@directory: lists folders only", () => {
    const { type } = setup();
    type("@directory:");
    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(screen.queryByText("Plan")).toBeNull();
  });

  it("ArrowDown + Enter inserts the token, caret after it, and does not send", () => {
    const { box, onSend, type } = setup();
    type("@file:pl");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(box.value).toBe('@file:"01 Projects/Plan.md" ');
    expect(box.selectionStart).toBe(box.value.length);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("replaces only the @-token, inserting unquoted paths without spaces", () => {
    const { box, type } = setup();
    type("see @no");
    fireEvent.keyDown(box, { key: "Tab" });
    expect(box.value).toBe("see @directory:Notes ");
  });

  it("Escape closes the list and the next Enter sends", () => {
    const { box, onSend, type } = setup();
    type("@pl");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("@pl", []);
  });

  it("Escape applies only to the current token", () => {
    const { type } = setup();
    type("@pl");
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    type("");
    type("@pl");
    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  it("shows no list for a@b", () => {
    const { type } = setup();
    type("a@b");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("ignores Enter during IME composition", () => {
    const { box, type } = setup();
    type("@pl");
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    expect(box.value).toBe("@pl");
  });

  it("clicking an option picks it", () => {
    const { box, type } = setup();
    type("@pl");
    fireEvent.mouseDown(screen.getByRole("option", { name: /Plan/ }));
    expect(box.value).toBe('@file:"01 Projects/Plan.md" ');
  });
});

describe("ChatInput attachments", () => {
  let n = 0;
  beforeEach(() => {
    // jsdom has no object URLs.
    URL.createObjectURL = vi.fn(() => `blob:test/${++n}`);
    URL.revokeObjectURL = vi.fn();
    useAgentStore.getState().reset("demo");
  });
  afterEach(() => vi.useRealTimers());

  const fileInput = () => document.querySelector('input[type="file"]') as HTMLInputElement;
  const pick = (...files: File[]) => fireEvent.change(fileInput(), { target: { files } });
  const send = () => screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
  const png = (name = "shot.png") => new File([new Uint8Array([0x89, 0x50])], name, { type: "image/png" });

  it("has a hidden multi-file input limited to the supported types and a button that opens it", () => {
    setup();
    const input = fileInput();
    expect(input.multiple).toBe(true);
    expect(input.accept).toBe(".md,.txt,.csv,.json,image/png,image/jpeg,image/webp");
    const click = vi.spyOn(input, "click");
    fireEvent.click(screen.getByRole("button", { name: "Attach files" }));
    expect(click).toHaveBeenCalled();
  });

  it("picking files shows chips with name and size", () => {
    setup();
    pick(new File(["hello"], "notes.md"), png());
    expect(screen.getByText("notes.md")).toBeTruthy();
    expect(screen.getByText("5 B")).toBeTruthy();
    expect(screen.getByText("shot.png")).toBeTruthy();
    expect((screen.getByRole("img", { name: "shot.png" }) as HTMLImageElement).src).toMatch(/^blob:test\//);
  });

  it("× removes a chip and revokes its object URL", () => {
    setup();
    pick(png());
    const url = (screen.getByRole("img", { name: "shot.png" }) as HTMLImageElement).getAttribute("src");
    fireEvent.click(screen.getByRole("button", { name: "Remove shot.png" }));
    expect(screen.queryByText("shot.png")).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(url);
  });

  it("drop adds chips", () => {
    setup();
    fireEvent.drop(screen.getByRole("textbox"), { dataTransfer: { files: [new File(["a"], "drop.txt")] } });
    expect(screen.getByText("drop.txt")).toBeTruthy();
  });

  it("image paste adds chips", () => {
    const { box } = setup();
    fireEvent.paste(box, { clipboardData: { files: [png("pasted.png")] } });
    expect(screen.getByText("pasted.png")).toBeTruthy();
  });

  it("send is enabled with files and empty text, passes them, then clears the chips", () => {
    const { onSend } = setup();
    expect(send().disabled).toBe(true);
    pick(png());
    expect(send().disabled).toBe(false);
    fireEvent.click(send());
    expect(onSend).toHaveBeenCalledTimes(1);
    const [text, files] = onSend.mock.calls[0] as [string, PendingAttachment[]];
    expect(text).toBe("");
    expect(files.map((f) => f.file.name)).toEqual(["shot.png"]);
    expect(screen.queryByText("shot.png")).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(files[0].previewUrl);
  });

  it("shows a rejection error under the composer for 4 s and does not add the file", () => {
    vi.useFakeTimers();
    setup();
    pick(new File(["%PDF"], "doc.pdf", { type: "application/pdf" }));
    expect(screen.queryByText("doc.pdf")).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(/doc\.pdf/);
    act(() => vi.advanceTimersByTime(4000));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("revokes object URLs on unmount", () => {
    const { unmount } = render(<ChatInput running={false} canSend onSend={vi.fn()} onStop={() => {}} />);
    pick(png());
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test/" + n);
  });

  it("restores the store draft (text and chips) and clears it", () => {
    const { box } = setup();
    const draft = { text: "fix me", attachments: [{ id: "d1", kind: "image" as const, file: png("kept.png") }] };
    act(() => useAgentStore.setState({ draft }));
    expect(box.value).toBe("fix me");
    expect(screen.getByText("kept.png")).toBeTruthy();
    expect(screen.getByRole("img", { name: "kept.png" })).toBeTruthy();
    expect(useAgentStore.getState().draft).toBeNull();
  });

  it("restricts file input accept to text extensions when supportsImages is false", () => {
    render(<ChatInput running={false} canSend supportsImages={false} onSend={vi.fn()} onStop={() => {}} />);
    expect(fileInput().accept).toBe(".md,.txt,.csv,.json");
  });

  it("rejects dropped or selected images with inline error when supportsImages is false", () => {
    render(<ChatInput running={false} canSend supportsImages={false} onSend={vi.fn()} onStop={() => {}} />);
    pick(png("blocked.png"));
    expect(screen.queryByText("blocked.png")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("blocked.png: this engine does not support image attachments.");

    fireEvent.drop(screen.getByRole("textbox"), { dataTransfer: { files: [png("dropped.png")] } });
    expect(screen.queryByText("dropped.png")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("dropped.png: this engine does not support image attachments.");
  });

  it("keeps queued image chip when supportsImages switches to false and blocks submit with error", () => {
    const onSend = vi.fn();
    const { rerender } = render(
      <ChatInput running={false} canSend supportsImages onSend={onSend} onStop={() => {}} />,
    );
    pick(png("queued.png"));
    expect(screen.getByText("queued.png")).toBeTruthy();

    rerender(<ChatInput running={false} canSend supportsImages={false} onSend={onSend} onStop={() => {}} />);
    expect(screen.getByText("queued.png")).toBeTruthy();

    fireEvent.click(send());
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Remove image attachments or switch engine to send.");
    expect(screen.getByText("queued.png")).toBeTruthy();
  });
});
