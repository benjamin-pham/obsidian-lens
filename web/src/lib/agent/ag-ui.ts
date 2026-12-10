// Client-safe: no node-only imports. Imported by browser code.
import { EventType } from "@ag-ui/core";
import type {
  CustomEvent,
  RunErrorEvent,
  RunFinishedEvent,
  RunStartedEvent,
  TextMessageContentEvent,
  TextMessageEndEvent,
  TextMessageStartEvent,
  ToolCallArgsEvent,
  ToolCallEndEvent,
  ToolCallResultEvent,
  ToolCallStartEvent,
} from "@ag-ui/core";

export { EventType };
export type {
  CustomEvent,
  RunErrorEvent,
  RunFinishedEvent,
  RunStartedEvent,
  TextMessageContentEvent,
  TextMessageEndEvent,
  TextMessageStartEvent,
  ToolCallArgsEvent,
  ToolCallEndEvent,
  ToolCallResultEvent,
  ToolCallStartEvent,
};

export type AgUiEvent =
  | RunStartedEvent
  | TextMessageStartEvent
  | TextMessageContentEvent
  | TextMessageEndEvent
  | ToolCallStartEvent
  | ToolCallArgsEvent
  | ToolCallEndEvent
  | ToolCallResultEvent
  | CustomEvent
  | RunFinishedEvent
  | RunErrorEvent;

export function encodeSse(event: AgUiEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

export type TrailKind = "visited" | "read" | "opened";
export interface TrailStep {
  slug: string;
  kind: TrailKind;
  order: number;
}

/** Per-run counters (client-safe). */
export interface RunStats {
  toolCalls: number;
  charsRead: number;
  /** Token usage reported by the CLI, when it reports any. */
  inputTokens?: number;
  outputTokens?: number;
}

/** CUSTOM event names. */
export const CUSTOM_AGENT_TRAIL = "agent_trail"; // value: TrailStep
export const CUSTOM_OPEN_NOTE = "open_note"; // value: { slug, quote, heading? }
export const CUSTOM_A2UI = "a2ui"; // value: A2uiMessage[]
