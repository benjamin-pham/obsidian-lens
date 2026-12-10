const DELAYS = ["0ms", "150ms", "300ms"];

/** Three bouncing dots shown while the agent is answering. */
export function TypingDots() {
  return (
    <div
      role="status"
      aria-label="Đang trả lời…"
      className="flex h-5 items-center gap-1 px-1"
    >
      {DELAYS.map((delay) => (
        <span
          key={delay}
          aria-hidden="true"
          style={{ animationDelay: delay }}
          className="size-1.5 animate-bounce rounded-full bg-muted-foreground/70 motion-reduce:animate-none motion-reduce:opacity-50"
        />
      ))}
    </div>
  );
}
