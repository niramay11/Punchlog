// Punch — floating AI chat assistant for the admin panel.
//
// Launcher: the raw punchai.png avatar (no button chrome, no background) at
// the bottom-right. It starts BIG on first load with a white welcome card,
// and shrinks to a compact size once the admin has opened the chat.
//
// The chat card follows the app theme (light app → light card, dark app →
// dark card) with a violet→fuchsia brand accent. It intentionally uses
// explicit palette classes rather than theme tokens so its look stays
// consistent regardless of tenant theming.
//
// Messages go to the ai-assistant Edge Function, which answers from the
// caller's own company data and may return navigation suggestions rendered as
// buttons under the reply. State is in-memory only.

import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Download, ImagePlus, Loader2, Send } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import { useCompanyFeatures } from "@/hooks/useCompanyFeatures";
import { ReportIssueDialog } from "@/components/ReportIssueDialog";
import { useActivityExport } from "@/hooks/useActivityExport";
import {
  askAssistant,
  type AssistantNavigation,
  type AssistantReportExport,
  type AssistantTurn,
} from "@/lib/assistantApi";

/**
 * Invisible helper that runs the Reports-page export for Punch. Mounting it
 * fetches the window's data via useActivityExport (the exact hook /reports
 * uses) and fires the same .xlsx download once ready — so the file is
 * identical to the Reports page's Export button.
 */
function ReportExportRunner({
  filters,
  onDone,
}: {
  filters: AssistantReportExport;
  onDone: () => void;
}) {
  const exp = useActivityExport({
    startDate: `${filters.start_date}T00:00:00.000Z`,
    endDate: `${filters.end_date}T23:59:59.999Z`,
    employeeId: filters.user_id,
    departmentId: filters.department_id,
  });
  const fired = useRef(false);
  useEffect(() => {
    if (fired.current || exp.isLoading) return;
    fired.current = true;
    if (!exp.hasData) {
      onDone();
      return;
    }
    exp.download().finally(onDone);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exp.isLoading, exp.hasData]);
  return null;
}

export const ASSISTANT_NAME = "Punch";
const AVATAR_SRC = "/punchai.png";

const GREETING_TITLE = "Hey, I'm Punch 👋";
const GREETING =
  "Great to see you! Whatever you need, just ask — I'll take care of it in a snap. And don't worry, your data stays safe with me. Always.";

const SUGGESTIONS = [
  "Generate CSV",
  "Today's Summary",
  "Old Version Users",
  "Report an issue",
];

// Extra starter chip for companies with the ai_usage feature — the ai-assistant
// function recognizes this shorthand (dormant seats + wasted monthly spend).
const AI_USAGE_SUGGESTION = "AI Seat Waste";

// Rotating status lines while Punch works — Claude-style "thinking" words.
const THINKING_PHRASES = [
  "Punching the numbers…",
  "Peeking at the data…",
  "Connecting the dots…",
  "Sifting through timesheets…",
  "Double-checking the details…",
  "Polishing the answer…",
];

function ThinkingIndicator() {
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    const t = setInterval(
      () => setIdx((v) => (v + 1) % THINKING_PHRASES.length),
      1800,
    );
    return () => clearInterval(t);
  }, []);
  return (
    // key remounts the span per phrase so each one fades in
    <span key={idx} className="animate-in fade-in-0 slide-in-from-bottom-1 duration-300">
      {THINKING_PHRASES[idx]}
    </span>
  );
}

interface ChatMessage extends AssistantTurn {
  navigations?: AssistantNavigation[];
  reportExport?: AssistantReportExport;
  reportForm?: { message: string };
  isError?: boolean;
}

function PunchAvatar({ className }: { className?: string }) {
  return (
    <img
      src={AVATAR_SRC}
      alt={ASSISTANT_NAME}
      draggable={false}
      className={cn("select-none object-contain", className)}
    />
  );
}

// The big-avatar intro plays once per LOGIN: the flag is keyed to the session's
// last_sign_in_at, which changes on every sign-in but stays fixed across
// reloads/navigation within the same login.
const INTRO_SEEN_PREFIX = "punch_intro_seen_";

export function AssistantWidget() {
  const { user } = useAuth();
  const { has } = useCompanyFeatures();
  // "Report an issue" stays last — data prompts first, meta action at the end.
  const suggestions = has("ai_usage")
    ? [...SUGGESTIONS.slice(0, -1), AI_USAGE_SUGGESTION, SUGGESTIONS[SUGGESTIONS.length - 1]]
    : SUGGESTIONS;
  const [open, setOpen] = useState(false);
  const [showIntro, setShowIntro] = useState(false);
  useEffect(() => {
    if (!user) return;
    const key = `${INTRO_SEEN_PREFIX}${user.id}_${user.last_sign_in_at ?? ""}`;
    try {
      if (localStorage.getItem(key) === "1") return;
      // Prune flags from previous logins before writing this one.
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k?.startsWith(INTRO_SEEN_PREFIX)) localStorage.removeItem(k);
      }
      localStorage.setItem(key, "1");
      setShowIntro(true);
    } catch {
      setShowIntro(true); // storage blocked — intro replays, harmless
    }
  }, [user]);
  // Within this visit: shrink once the chat has been opened.
  const [hasOpened, setHasOpened] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // Punch-triggered issue-report form (pre-filled description, image attach).
  const [reportOpen, setReportOpen] = useState(false);
  const [reportPrefill, setReportPrefill] = useState("");
  // In-flight report export — mounts ReportExportRunner with these filters.
  const [pendingExport, setPendingExport] = useState<AssistantReportExport | null>(null);
  const navigate = useNavigate();
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || loading) return;

    const nextMessages: ChatMessage[] = [...messages, { role: "user", text: question }];
    setMessages(nextMessages);
    setInput("");
    setLoading(true);
    try {
      // Only role+text go over the wire — nav buttons/errors are UI-local.
      const history: AssistantTurn[] = nextMessages
        .filter((m) => !m.isError)
        .map(({ role, text: t }) => ({ role, text: t }));
      const res = await askAssistant(history);
      setMessages((cur) => [
        ...cur,
        {
          role: "assistant",
          text: res.reply,
          navigations: res.navigations,
          reportExport: res.reportExport ?? undefined,
          reportForm: res.reportForm ?? undefined,
        },
      ]);
    } catch (err) {
      setMessages((cur) => [
        ...cur,
        {
          role: "assistant",
          text: err instanceof Error ? err.message : "Something went wrong. Try again.",
          isError: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* First-visit welcome card floating at the avatar's top-left. Stays
          white in both app themes on purpose — it's Punch's signature look. */}
      {showIntro && !open && !hasOpened && (
        <button
          onClick={() => {
            setOpen(true);
            setHasOpened(true);
          }}
          className="fixed bottom-[13rem] right-[3.5rem] z-40 w-64 max-w-[calc(100vw-5rem)] rounded-2xl bg-white p-4 text-left shadow-2xl ring-1 ring-violet-200 transition-transform hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 animate-in slide-in-from-right-1/3 fade-in-0 duration-500 [animation-delay:600ms] [animation-fill-mode:backwards] md:bottom-[15rem] md:right-[10.5rem] md:w-72"
        >
          <p className="text-sm font-semibold text-violet-600">{GREETING_TITLE}</p>
          <p className="mt-1 text-sm leading-relaxed text-zinc-700">{GREETING}</p>
          {/* tail on the bottom-right corner, pointing down toward the avatar */}
          <div className="absolute -bottom-1.5 right-5 h-3 w-3 rotate-45 bg-white ring-1 ring-violet-200 [clip-path:polygon(100%_0,100%_100%,0_100%)]" />
        </button>
      )}

      {/* Launcher — the raw avatar, no FAB chrome. Always visible: with the
          chat open it sits below the panel and closes it (the panel has no
          header bar of its own). */}
      <button
        onClick={() => {
          setOpen((o) => !o);
          setHasOpened(true);
        }}
        aria-label={open ? `Close ${ASSISTANT_NAME}` : `Open ${ASSISTANT_NAME}`}
        className={cn(
          "fixed bottom-4 z-40 transition-all duration-300 hover:scale-105",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded-lg",
          "animate-in slide-in-from-right-full fade-in-0 duration-700",
          // Big first-ever-visit pose hangs off the right edge; the compact
          // launcher sits fully on-screen, a bit further in.
          !showIntro || hasOpened || open ? "right-4" : "-right-6 md:-right-10",
        )}
      >
        <PunchAvatar
          className={cn(
            "drop-shadow-xl transition-all duration-300",
            !showIntro || hasOpened || open ? "h-16 w-16" : "h-52 w-52 md:h-72 md:w-72",
          )}
        />
      </button>

      {/* Panel — slides in from the right edge. Follows the app theme with a
          violet→fuchsia brand accent. */}
      {open && (
        <div
          className={cn(
            "fixed bottom-[5.75rem] right-5 z-40 flex max-h-[calc(100vh-8rem)] w-[400px] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-2xl shadow-2xl",
            // Compact until the conversation starts — no dead space between
            // the starter chips and the input.
            messages.length > 0 || loading ? "h-[540px]" : "h-auto",
            "animate-in slide-in-from-right-1/4 fade-in-0 duration-300",
            // Solid base color under the gradient — alpha gradient stops must
            // not let the page bleed through the panel.
            "border border-violet-200/80 bg-white bg-gradient-to-b from-white via-violet-50/40 to-violet-100/50 text-zinc-900",
            "dark:border-violet-500/25 dark:bg-zinc-950 dark:from-zinc-900 dark:via-zinc-950 dark:to-violet-950/50 dark:text-zinc-100",
          )}
        >
          {/* Messages */}
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
            {/* Empty state — straight to chat, just a few starter prompts */}
            {messages.length === 0 && !loading && (
              <div className="flex flex-wrap gap-2 pt-1">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    onClick={() => send(s)}
                    className="rounded-full border border-violet-200 bg-white/80 px-3 py-1.5 text-xs shadow-sm transition-colors hover:border-violet-500 hover:text-violet-700 dark:border-zinc-700 dark:bg-zinc-800/80 dark:hover:border-violet-400 dark:hover:text-violet-300"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}

            {messages.map((m, i) => (
              <div
                key={i}
                className={cn(
                  "flex items-end gap-2",
                  m.role === "user" ? "justify-end" : "justify-start",
                )}
              >
                {m.role === "assistant" && <PunchAvatar className="h-7 w-7 shrink-0" />}
                <div
                  className={cn(
                    "max-w-[82%] px-3.5 py-2 text-sm whitespace-pre-wrap break-words",
                    m.role === "user"
                      ? "rounded-2xl rounded-br-md bg-gradient-to-br from-violet-600 to-fuchsia-600 text-white shadow-md"
                      : m.isError
                        ? "rounded-2xl rounded-bl-md border border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400"
                        : "rounded-2xl rounded-bl-md bg-white shadow-sm ring-1 ring-violet-100 dark:bg-zinc-800 dark:ring-zinc-700",
                  )}
                >
                  {m.text}
                  {((m.navigations?.length ?? 0) > 0 ||
                    m.reportExport ||
                    m.reportForm) && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {m.navigations?.map((n) => (
                        <button
                          key={n.path}
                          className="inline-flex h-7 items-center gap-1 rounded-full border border-violet-300 px-2.5 text-xs font-medium text-violet-700 transition-colors hover:bg-violet-600 hover:text-white dark:border-violet-500/50 dark:text-violet-300 dark:hover:bg-violet-600 dark:hover:text-white"
                          onClick={() => {
                            navigate(n.path);
                            setOpen(false);
                          }}
                        >
                          {n.label}
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      ))}
                      {m.reportExport && (
                        <button
                          className="inline-flex h-7 items-center gap-1 rounded-full bg-gradient-to-br from-violet-600 to-fuchsia-600 px-3 text-xs font-medium text-white shadow-sm transition-all hover:shadow-md hover:brightness-110 disabled:opacity-60"
                          disabled={!!pendingExport}
                          onClick={() => setPendingExport(m.reportExport!)}
                        >
                          {pendingExport ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Download className="h-3 w-3" />
                          )}
                          {pendingExport ? "Preparing…" : "Download report"}
                        </button>
                      )}
                      {m.reportForm && (
                        <button
                          className="inline-flex h-7 items-center gap-1 rounded-full border border-violet-300 px-2.5 text-xs font-medium text-violet-700 transition-colors hover:bg-violet-600 hover:text-white dark:border-violet-500/50 dark:text-violet-300 dark:hover:bg-violet-600 dark:hover:text-white"
                          onClick={() => {
                            setReportPrefill(m.reportForm!.message);
                            setReportOpen(true);
                          }}
                        >
                          <ImagePlus className="h-3 w-3" />
                          Attach screenshot &amp; send
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex items-end gap-2">
                <PunchAvatar className="h-7 w-7 shrink-0" />
                <div className="flex items-center gap-2 rounded-2xl rounded-bl-md bg-white px-3.5 py-2 text-sm text-zinc-500 shadow-sm ring-1 ring-violet-100 dark:bg-zinc-800 dark:text-zinc-400 dark:ring-zinc-700">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-600 dark:text-violet-400" />
                  <ThinkingIndicator />
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Input — pill field + gradient send */}
          <form
            className="flex items-center gap-2 border-t border-violet-200/60 p-3 dark:border-zinc-800"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask anything…"
              disabled={loading}
              className="h-10 flex-1 rounded-full border border-violet-200 bg-white px-4 text-sm text-zinc-900 placeholder:text-zinc-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Send"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-600 to-fuchsia-600 text-white shadow-md transition-all hover:shadow-lg hover:brightness-110 disabled:opacity-50 disabled:shadow-none"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}

      {/* Punch-triggered issue report — the same dialog as the profile menu,
          pre-filled with the description the admin gave in chat. */}
      <ReportIssueDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        initialMessage={reportPrefill}
      />

      {/* Punch-triggered report export — runs the Reports page's own export
          code so the downloaded file is identical. */}
      {pendingExport && (
        <ReportExportRunner
          filters={pendingExport}
          onDone={() => setPendingExport(null)}
        />
      )}
    </>
  );
}
