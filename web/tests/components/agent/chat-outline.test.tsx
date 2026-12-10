// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatOutline, buildOutline, type OutlineEntry } from "@/components/agent/chat-outline";
import type { ChatItem } from "@/stores/agent-store";

afterEach(cleanup);

const T = Date.parse("2026-12-10T06:20:00Z");

describe("buildOutline", () => {
  it("one entry per user question, with the plain text of the answers that follow it", () => {
    const items = [
      { kind: "user", id: "u1", text: "Q1", createdAt: T },
      { kind: "tool", id: "t1", name: "search_vault", args: "{}" },
      { kind: "assistant", id: "a1", text: "**Alpha** see [[Note X]]", done: true },
      { kind: "assistant", id: "a2", text: "## More\n`code` here", done: true },
      { kind: "user", id: "u2", text: "Q2", createdAt: T + 1 },
    ] as ChatItem[];
    expect(buildOutline(items)).toEqual([
      { id: "u1", question: "Q1", answer: "Alpha see Note X More code here", createdAt: T },
      { id: "u2", question: "Q2", answer: "", createdAt: T + 1 },
    ]);
  });
});

const ENTRIES: OutlineEntry[] = [
  { id: "u1", question: "First question", answer: "first answer", createdAt: T },
  { id: "u2", question: "Second question", answer: "second answer body", createdAt: T + 60_000 },
  { id: "u3", question: "Third question", answer: "", createdAt: T + 120_000 },
];

describe("ChatOutline", () => {
  it("is hidden with fewer than two questions", () => {
    const { container } = render(<ChatOutline entries={ENTRIES.slice(0, 1)} activeId={null} onJump={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });

  it("renders one labelled point per question and marks the active one", () => {
    render(<ChatOutline entries={ENTRIES} activeId="u2" onJump={vi.fn()} />);
    const points = screen.getAllByRole("button");
    expect(points.map((p) => p.getAttribute("aria-label"))).toEqual([
      "Go to question 1/3: First question",
      "Go to question 2/3: Second question",
      "Go to question 3/3: Third question",
    ]);
    expect(points.map((p) => p.getAttribute("aria-current"))).toEqual([null, "true", null]);
  });

  it("focusing a point previews the question, the answer, its position and time", () => {
    render(<ChatOutline entries={ENTRIES} activeId={null} onJump={vi.fn()} />);
    const second = screen.getByRole("button", { name: /2\/3/ });
    fireEvent.focus(second);
    const card = screen.getByRole("tooltip");
    expect(card.textContent).toContain("Second question");
    expect(card.textContent).toContain("second answer body");
    expect(card.textContent).toContain("2 of 3");
    expect(card.querySelector("time")?.getAttribute("datetime")).toBe("2026-12-10T06:21:00.000Z");
    expect(second.getAttribute("aria-describedby")).toBe(card.id);
    fireEvent.blur(second);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("clicking a point jumps to its question", () => {
    const onJump = vi.fn();
    render(<ChatOutline entries={ENTRIES} activeId={null} onJump={onJump} />);
    fireEvent.click(screen.getByRole("button", { name: /3\/3/ }));
    expect(onJump).toHaveBeenCalledWith("u3");
  });
});
