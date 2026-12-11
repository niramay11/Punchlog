// Fetch Logs Panel — self-contained card for queuing an upload_logs
// command against a specific employee's agent, polling status, and
// downloading the resulting gzipped log file.
//
// Used in two places:
//   • Admin's EmployeeProfile page (embedded as a section card)
//   • Superadmin's Employees row → opened in a modal via FetchLogsDialog
//
// All API calls go through the admin-api Edge Function, which uses the
// caller's Supabase JWT for auth and scopes access by company (with
// superadmins skipping the company check).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { Download, FileText, Loader2, RefreshCw, AlertCircle, X } from "lucide-react";
import { format, formatDistanceToNow, subDays } from "date-fns";

// Status flowing back from the agent_commands row.
type CommandStatus = "pending" | "running" | "done" | "failed" | "expired" | "cancelled";

// upload_logs params/result carry either a tail size or a date range,
// plus which log file was requested (result echoes the file actually read).
interface LogSelection {
  tail_mb?: number;
  mode?: string;
  start_date?: string;
  end_date?: string;
  file?: string;
}

interface AgentCommand {
  id: string;
  command: string;
  params?: LogSelection | null;
  status: CommandStatus;
  result?: (LogSelection & { size_bytes?: number; raw_bytes?: number; truncated?: boolean }) | null;
  error?: string | null;
  created_at: string;
  picked_up_at?: string | null;
  completed_at?: string | null;
}

type FetchMode = "date" | "size";

// Local calendar date as YYYY-MM-DD (not UTC) so "Today" matches what the
// admin sees on their own clock. India-only for now, so this also matches
// the agent device's local date that the log lines are stamped with.
const todayStr = () => format(new Date(), "yyyy-MM-dd");

// Render a command's selection for the history row: a date (or range) for
// date-mode, or "tail N MB" for size-mode. Reads params first, falling
// back to result (the agent echoes the resolved values back).
function describeSelection(cmd: AgentCommand): string | null {
  const sel: LogSelection = { ...(cmd.result ?? {}), ...(cmd.params ?? {}) };
  if (sel.start_date && sel.end_date) {
    const start = new Date(`${sel.start_date}T00:00:00`);
    const end = new Date(`${sel.end_date}T00:00:00`);
    return sel.start_date === sel.end_date
      ? format(start, "dd MMM yyyy")
      : `${format(start, "dd MMM")} – ${format(end, "dd MMM yyyy")}`;
  }
  return sel.tail_mb ? `tail ${sel.tail_mb} MB` : null;
}

interface Props {
  userId: string;
  employeeName?: string;
}

// Tail size choices presented in the trigger dialog. Server clamps to
// [1, 100] so anything we send here is safe; if we ever want to add a
// 250-MB option the server will silently clamp it to 100.
const TAIL_OPTIONS: { value: string; label: string }[] = [
  { value: "5", label: "Last 5 MB (default)" },
  { value: "25", label: "Last 25 MB" },
  { value: "100", label: "Last 100 MB (max)" },
];

// Which log file to pull. agent.log is the main agent; the others belong to
// the standalone live-view / app-usage / ai-usage processes. Agents older
// than 1.2.0 ignore the param and upload agent.log — HistoryRow flags that
// mismatch via the `file` the agent echoes back in the result. ai_usage
// requires agent >= 1.2.2 (older agents fall back to agent.log).
const FILE_OPTIONS: { value: string; label: string }[] = [
  { value: "agent", label: "Agent log (agent.log)" },
  { value: "live_view", label: "Live view log (live_view.log)" },
  { value: "app_usage", label: "App usage log (app_usage.log)" },
  { value: "ai_usage", label: "AI usage log (ai_usage.log)" },
];

const FILE_LABELS: Record<string, string> = {
  agent: "agent.log",
  live_view: "live_view.log",
  app_usage: "app_usage.log",
  ai_usage: "ai_usage.log",
};

const STATUS_STYLES: Record<CommandStatus, string> = {
  pending: "bg-muted text-muted-foreground border-border",
  running: "bg-primary/10 text-primary border-primary/20",
  done: "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20",
  failed: "bg-destructive/10 text-destructive border-destructive/20",
  expired: "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/20",
  cancelled: "bg-muted text-muted-foreground border-border",
};

// One-line stage hint shown beneath each row's status badge. Helps the
// admin understand WHERE in the pipeline a given row sits — especially
// useful when something is stuck. Running shows live elapsed time so a
// genuinely slow upload reads differently from a stuck one.
const STAGE_HINTS: Record<CommandStatus, string> = {
  pending: "Queued — waiting for agent's next config poll (within ~5 min)",
  running: "Agent picked it up — reading log, gzipping, uploading…",
  done: "Upload complete — ready to download",
  failed: "Agent reported a failure",
  expired: "Agent did not pick up the command before the 24-hour deadline",
  cancelled: "Cancelled by admin",
};

// Poll terminal-state rows once — they don't change again.
const TERMINAL: CommandStatus[] = ["done", "failed", "expired", "cancelled"];

export function FetchLogsPanel({ userId, employeeName }: Props) {
  const [history, setHistory] = useState<AgentCommand[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [triggerOpen, setTriggerOpen] = useState(false);
  const [fetchMode, setFetchMode] = useState<FetchMode>("date");
  const [logFile, setLogFile] = useState<string>("agent");
  const [tailMb, setTailMb] = useState<string>("5");
  const [startDate, setStartDate] = useState<string>(todayStr);
  const [endDate, setEndDate] = useState<string>(todayStr);
  const [submitting, setSubmitting] = useState(false);

  // Quick presets fill both date inputs. "Last 7 days" is today + the 6
  // prior days (7 calendar days inclusive).
  const applyPreset = (preset: "today" | "yesterday" | "last7") => {
    const now = new Date();
    if (preset === "today") {
      const d = format(now, "yyyy-MM-dd");
      setStartDate(d);
      setEndDate(d);
    } else if (preset === "yesterday") {
      const d = format(subDays(now, 1), "yyyy-MM-dd");
      setStartDate(d);
      setEndDate(d);
    } else {
      setStartDate(format(subDays(now, 6), "yyyy-MM-dd"));
      setEndDate(format(now, "yyyy-MM-dd"));
    }
  };

  // The most recently-triggered command we're actively watching.
  const [activeCommandId, setActiveCommandId] = useState<string | null>(null);
  const pollTimer = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollTimer.current) {
      window.clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  };

  // ── invoke helpers ──────────────────────────────────────────────────────
  // supabase.functions.invoke auto-attaches the user's JWT in the
  // Authorization header. The admin-api Edge Function reads that JWT to
  // identify the caller + check their admin/superadmin role.
  const callAdminApi = async (action: string, payload: any = {}) => {
    const { data, error } = await supabase.functions.invoke("admin-api", {
      body: { action, data: payload },
    });
    if (error) throw new Error(error.message);
    if (data?.error) throw new Error(String(data.error));
    return data?.data;
  };

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const rows: AgentCommand[] = await callAdminApi("list_recent_commands", {
        target_user_id: userId,
        limit: 5,
      });
      setHistory(rows ?? []);
    } catch (e: any) {
      toast({
        title: "Couldn't load history",
        description: e.message,
        variant: "destructive",
      });
    } finally {
      setHistoryLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    loadHistory();
    return stopPolling;
  }, [loadHistory]);

  // ── status polling ──────────────────────────────────────────────────────

  const pollCommand = useCallback(async (commandId: string) => {
    try {
      const row: AgentCommand = await callAdminApi("get_command_status", {
        command_id: commandId,
      });
      if (!row) return;
      // Merge the polled row into history so its status badge animates.
      setHistory((prev) => {
        const idx = prev.findIndex((c) => c.id === row.id);
        if (idx === -1) return [row, ...prev];
        const next = [...prev];
        next[idx] = row;
        return next;
      });
      if (TERMINAL.includes(row.status)) {
        stopPolling();
        setActiveCommandId(null);
        // Refresh history once to pull the canonical row + any siblings
        // we missed (e.g., another admin queued in parallel).
        loadHistory();
      }
    } catch (e: any) {
      // Network blip — keep polling. We'll see it again next tick.
      console.warn("get_command_status poll failed", e);
    }
  }, [loadHistory]);

  const startPolling = useCallback((commandId: string) => {
    stopPolling();
    setActiveCommandId(commandId);
    // First poll right away so the badge changes from "pending" the
    // moment the agent picks the command up.
    pollCommand(commandId);
    pollTimer.current = window.setInterval(() => pollCommand(commandId), 5000);
  }, [pollCommand]);

  // ── actions ─────────────────────────────────────────────────────────────

  const submitFetch = async () => {
    if (fetchMode === "date" && (!startDate || !endDate)) {
      toast({ title: "Pick a date range", description: "Choose a From and To date.", variant: "destructive" });
      return;
    }
    const selection: LogSelection =
      fetchMode === "date"
        ? { mode: "date_range", start_date: startDate, end_date: endDate, file: logFile }
        : { tail_mb: Number(tailMb), file: logFile };

    setSubmitting(true);
    try {
      const row = await callAdminApi("request_log_upload", {
        target_user_id: userId,
        ...selection,
      });
      setTriggerOpen(false);
      toast({
        title: "Fetch queued",
        description: `Agent will upload on next config poll (within ~5 min).`,
      });
      // Optimistically insert as 'pending' so the UI updates without
      // waiting for the next list_recent_commands round-trip.
      const optimistic: AgentCommand = {
        id: row.id,
        command: "upload_logs",
        params: selection,
        status: row.status ?? "pending",
        result: null,
        error: null,
        created_at: row.created_at ?? new Date().toISOString(),
        completed_at: null,
      };
      setHistory((prev) => [optimistic, ...prev]);
      startPolling(row.id);
    } catch (e: any) {
      toast({ title: "Couldn't queue fetch", description: e.message, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const download = async (commandId: string) => {
    try {
      const { download_url } = await callAdminApi("get_log_download_url", {
        command_id: commandId,
      });
      if (!download_url) throw new Error("Server returned no URL");
      // Open in a new tab; R2 sends the file with the right Content-Type
      // so the browser will download it instead of rendering.
      window.open(download_url, "_blank", "noopener,noreferrer");
    } catch (e: any) {
      toast({ title: "Couldn't download log", description: e.message, variant: "destructive" });
    }
  };

  const cancel = async (commandId: string) => {
    try {
      const updated = await callAdminApi("cancel_command", { command_id: commandId });
      // Reflect immediately — server returns the new row state. Polling
      // will stop on the next tick because 'cancelled' is terminal.
      setHistory((prev) =>
        prev.map((c) =>
          c.id === commandId
            ? { ...c, status: "cancelled", error: "Cancelled by admin", completed_at: updated?.completed_at ?? new Date().toISOString() }
            : c,
        ),
      );
      if (activeCommandId === commandId) {
        stopPolling();
        setActiveCommandId(null);
      }
      toast({ title: "Cancelled" });
    } catch (e: any) {
      toast({ title: "Couldn't cancel", description: e.message, variant: "destructive" });
    }
  };

  // Auto-resume polling if we navigated away mid-fetch and came back to
  // a history that still has a non-terminal row at the top.
  useEffect(() => {
    if (activeCommandId) return;
    const topNonTerminal = history.find((c) => !TERMINAL.includes(c.status));
    if (topNonTerminal) startPolling(topNonTerminal.id);
  }, [history, activeCommandId, startPolling]);

  const isWorking = useMemo(
    () => history.some((c) => !TERMINAL.includes(c.status)),
    [history],
  );

  // ── render ──────────────────────────────────────────────────────────────

  return (
    <>
      <Card className="border-0 shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle className="text-lg flex items-center gap-2">
              <FileText className="h-5 w-5" /> Agent Diagnostics
            </CardTitle>
            <CardDescription>
              Pull the agent's local log file from {employeeName ?? "this employee"}'s device for
              troubleshooting. Auto-deletes after 7 days.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={loadHistory} disabled={historyLoading}>
              <RefreshCw className={`h-4 w-4 ${historyLoading ? "animate-spin" : ""}`} />
            </Button>
            <Button onClick={() => setTriggerOpen(true)} disabled={isWorking}>
              {isWorking ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Fetch in progress…
                </>
              ) : (
                <>
                  <Download className="mr-2 h-4 w-4" />
                  Fetch agent logs
                </>
              )}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {history.length === 0 && !historyLoading ? (
            <p className="text-sm text-muted-foreground py-2">
              No fetch history. Click "Fetch agent logs" to request the agent upload its log file.
            </p>
          ) : (
            <div className="space-y-2">
              {history.map((cmd) => (
                <HistoryRow
                  key={cmd.id}
                  cmd={cmd}
                  onDownload={() => download(cmd.id)}
                  onCancel={() => cancel(cmd.id)}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={triggerOpen} onOpenChange={(o) => !submitting && setTriggerOpen(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Fetch agent logs</DialogTitle>
            <DialogDescription>
              The agent picks up requests on its next ~5-min config poll. Pull a specific date
              range, or the most-recent slice by size.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label className="text-xs">Log file</Label>
              <Select value={logFile} onValueChange={setLogFile}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FILE_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-xs">Fetch by</Label>
              <Select value={fetchMode} onValueChange={(v) => setFetchMode(v as FetchMode)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="date">Date range</SelectItem>
                  <SelectItem value="size">Size (most recent)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {fetchMode === "date" ? (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => applyPreset("today")}>
                    Today
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => applyPreset("yesterday")}>
                    Yesterday
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => applyPreset("last7")}>
                    Last 7 days
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">From</Label>
                    <Input
                      type="date"
                      value={startDate}
                      max={endDate || todayStr()}
                      onChange={(e) => setStartDate(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">To</Label>
                    <Input
                      type="date"
                      value={endDate}
                      min={startDate}
                      max={todayStr()}
                      onChange={(e) => setEndDate(e.target.value)}
                    />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  Matches the device's local date stamped on each log line. Capped at the most
                  recent 100 MB if the range is very large.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <Label className="text-xs">How much of the log?</Label>
                <Select value={tailMb} onValueChange={setTailMb}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TAIL_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Only the tail (most recent bytes) is read. Older log content is preserved on the
                  device and never leaves it.
                </p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTriggerOpen(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button onClick={submitFetch} disabled={submitting}>
              {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Queue fetch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function HistoryRow({
  cmd,
  onDownload,
  onCancel,
}: {
  cmd: AgentCommand;
  onDownload: () => void;
  onCancel: () => void;
}) {
  const isTerminal = TERMINAL.includes(cmd.status);
  const isDone = cmd.status === "done";
  const canCancel = cmd.status === "pending" || cmd.status === "running";
  const selection = describeSelection(cmd);

  // Which file was requested vs. what the agent actually uploaded. Agents
  // older than 1.2.0 don't understand params.file (they always read
  // agent.log) and don't echo `file` back in the result — surface that
  // instead of letting the admin read the wrong log unawares.
  const requestedFile = cmd.params?.file ?? "agent";
  const uploadedFile = cmd.result?.file ?? null;
  const fileMismatch = isDone && requestedFile !== "agent" && uploadedFile !== requestedFile;

  // Live elapsed time for in-flight rows. For 'running' we count from
  // picked_up_at (when the agent actually grabbed it); for 'pending' we
  // count from created_at so admins see how long it's been queued.
  const elapsedSrc =
    cmd.status === "running" && cmd.picked_up_at
      ? cmd.picked_up_at
      : cmd.created_at;
  const elapsedLabel = !isTerminal
    ? formatDistanceToNow(new Date(elapsedSrc), { addSuffix: false })
    : null;

  return (
    <div className="flex items-start gap-3 text-sm bg-muted/30 rounded-lg px-3 py-2">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant="outline" className={`text-[10px] uppercase ${STATUS_STYLES[cmd.status]}`}>
            {cmd.status}
          </Badge>
          <span className="text-xs font-medium text-foreground/80">
            {FILE_LABELS[requestedFile] ?? requestedFile}
          </span>
          {selection ? (
            <span className="text-xs text-muted-foreground">{selection}</span>
          ) : null}
          <span className="text-xs text-muted-foreground">
            {formatDistanceToNow(new Date(cmd.created_at), { addSuffix: true })}
            <span className="ml-1">({format(new Date(cmd.created_at), "dd MMM, hh:mm a")})</span>
          </span>
        </div>

        {/* Stage hint — same on every row, picked by status. Tells the
            admin where in the pipeline this command currently sits. */}
        <div className="text-xs text-muted-foreground mt-1">
          {STAGE_HINTS[cmd.status]}
          {elapsedLabel && (
            <span className="ml-1 text-foreground/80">· {elapsedLabel} elapsed</span>
          )}
        </div>

        {cmd.status === "failed" && cmd.error && (
          <div className="text-xs text-destructive mt-1 flex items-center gap-1">
            <AlertCircle className="h-3 w-3" />
            <span className="truncate" title={cmd.error}>{cmd.error}</span>
          </div>
        )}
        {isDone && cmd.result?.size_bytes != null && (
          <div className="text-xs text-muted-foreground mt-1">
            {(cmd.result.size_bytes / 1024).toFixed(1)} KB compressed
            {cmd.result.raw_bytes != null
              ? ` · ${(cmd.result.raw_bytes / (1024 * 1024)).toFixed(1)} MB raw`
              : null}
            {cmd.result.truncated ? " · capped at most recent 100 MB" : null}
          </div>
        )}
        {fileMismatch && (
          <div className="text-xs text-[hsl(var(--warning))] mt-1 flex items-center gap-1">
            <AlertCircle className="h-3 w-3" />
            <span>
              This agent predates 1.2.0 — it uploaded agent.log instead of{" "}
              {FILE_LABELS[requestedFile] ?? requestedFile}. Update the agent to fetch this file.
            </span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {isDone && (
          <Button size="sm" variant="outline" onClick={onDownload}>
            <Download className="h-3.5 w-3.5 mr-1.5" /> Download
          </Button>
        )}
        {canCancel && (
          <Button
            size="sm"
            variant="ghost"
            onClick={onCancel}
            title="Cancel this fetch"
            className="text-muted-foreground hover:text-destructive"
          >
            <X className="h-3.5 w-3.5 mr-1" /> Cancel
          </Button>
        )}
        {!isTerminal && (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        )}
      </div>
    </div>
  );
}
