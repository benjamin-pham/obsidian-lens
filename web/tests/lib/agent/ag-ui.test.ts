import { describe, expect, it } from "vitest";
import { EventType, encodeSse, type AgUiEvent } from "@/lib/agent/ag-ui";

describe("encodeSse", () => {
  it("frames one JSON event per data line terminated by blank line", () => {
    const e = { type: EventType.RUN_STARTED, threadId: "t", runId: "r" } as AgUiEvent;
    const s = encodeSse(e);
    expect(s).toBe(`data: ${JSON.stringify(e)}\n\n`);
    expect(s.split("\n").length).toBe(3);
  });
});
