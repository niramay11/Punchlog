/** Canonical AI tool names, shared by the seat-allocation settings UI and —
 * once agent-side collection ships — the detection catalog, so admin-entered
 * seats join cleanly against detected usage. Keep display names stable; the
 * settings UI also allows free text for tools not listed here. */
export const AI_TOOL_OPTIONS = [
  "GitHub Copilot",
  "ChatGPT",
  "Claude",
  "Claude Code",
  "Cursor",
  "Gemini",
  "Perplexity",
  "Windsurf",
] as const;
