import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { AiUsageHeatmap } from "@/components/ai/AiUsageHeatmap";
import { purpleIntensity } from "@/lib/reportSequentialPurple";
import type { EmployeeDetail, DepthBand } from "@/hooks/useAiUsageData";

const BAND_LABEL: Record<DepthBand, string> = {
  power: "Power user",
  regular: "Regular user",
  light: "Light user",
  inactive: "Not using AI",
};

function fmtDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  if (m > 0) return `${m}m`;
  return "0m";
}

function fmtINR(amount: number): string {
  return `₹${Math.round(amount).toLocaleString("en-IN")}`;
}

function rampLabel(days: number | null, status: EmployeeDetail["ramp"][number]["status"]): string {
  if (status === "never") return "Never used";
  if (status === "too_early") return "Just allocated";
  if (days === null) return "In use";
  return days === 0 ? "Same day" : `${days}d to first use`;
}

interface Props {
  detail: EmployeeDetail | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Per-employee AI usage drill-down (Workstream E). Read-only coaching view:
 * what one person uses, how deeply, when, and how their seats ramped. Framed
 * as enablement — who needs help / who your champions are — never a ranking. */
export function EmployeeAiUsagePanel({ detail, open, onOpenChange }: Props) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-lg overflow-y-auto">
        {detail && (
          <>
            <SheetHeader className="text-left">
              <SheetTitle className="flex items-center gap-2">
                {detail.name}
                <Badge variant="secondary" className="font-normal">{BAND_LABEL[detail.band]}</Badge>
              </SheetTitle>
              <p className="text-sm text-muted-foreground">
                {detail.department ?? "No department"} ·{" "}
                {detail.seats.length} seat{detail.seats.length === 1 ? "" : "s"} · {fmtINR(detail.monthlyCostInr)}/mo
              </p>
            </SheetHeader>

            <div className="mt-6 space-y-6">
              {/* Headline usage tiers — the accuracy contract, per person */}
              <div>
                <p className="text-sm font-semibold mb-2">AI time in this period</p>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: "Active", sub: "at the screen", value: detail.totals.active, strong: true },
                    { label: "Background", sub: "agentic / running", value: detail.totals.background, strong: true },
                    { label: "Enabled", sub: "idle, not usage", value: detail.totals.present, strong: false },
                  ].map((t) => (
                    <div key={t.label} className="rounded-lg border px-3 py-2.5">
                      <p className={`text-lg font-bold tabular-nums ${t.strong ? "" : "text-muted-foreground"}`}>
                        {fmtDuration(t.value)}
                      </p>
                      <p className="text-xs font-medium mt-0.5">{t.label}</p>
                      <p className="text-[11px] text-muted-foreground">{t.sub}</p>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground mt-2">
                  Real use ={" "}
                  <span className="font-medium text-foreground">{fmtDuration(detail.usageSeconds)}</span>
                  {" "}(active + background). Enabled time is never counted as usage.
                  {detail.consistencyPct !== null && (
                    <> Used AI on {detail.activeDays} of {detail.workedDays} worked days ({detail.consistencyPct}%).</>
                  )}
                </p>
              </div>

              {/* Per-tool breakdown */}
              {detail.tools.length > 0 && (
                <div>
                  <p className="text-sm font-semibold mb-2">Tools used</p>
                  <div className="space-y-2.5">
                    {detail.tools.map((t) => {
                      const max = Math.max(1, detail.tools[0].usageSeconds);
                      const pct = (t.usageSeconds / max) * 100;
                      return (
                        <div key={t.tool} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-sm">
                            <span className="font-medium truncate">
                              {t.tool}
                              {!t.hasSeat && (
                                <Badge variant="outline" className="ml-2 text-[10px] font-normal">no seat</Badge>
                              )}
                            </span>
                            <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                              {fmtDuration(t.usageSeconds)}
                            </span>
                          </div>
                          <div className="relative h-2 w-full rounded-full bg-muted overflow-hidden">
                            <div
                              className="absolute inset-y-0 left-0 rounded-full"
                              style={{ width: `${pct}%`, backgroundColor: purpleIntensity(t.usageSeconds, max) }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Their seats + ramp */}
              {detail.ramp.length > 0 && (
                <div>
                  <p className="text-sm font-semibold mb-2">Seats</p>
                  <div className="rounded-lg border divide-y">
                    {detail.ramp.map((s) => (
                      <div key={s.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                        <div className="min-w-0">
                          <span className="font-medium">{s.tool}</span>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {rampLabel(s.daysToFirstUse, s.status)} · allocated {s.allocatedDaysAgo}d ago
                          </p>
                        </div>
                        <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                          {fmtINR(s.monthlyCostInr)}/mo
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* When they use AI */}
              {detail.heatmapMaxSeconds > 0 && (
                <div>
                  <p className="text-sm font-semibold mb-2">When they use AI</p>
                  <AiUsageHeatmap data={detail.heatmap} maxSeconds={detail.heatmapMaxSeconds} />
                </div>
              )}

              {detail.usageSeconds === 0 && (
                <p className="text-sm text-muted-foreground">
                  No AI use recorded in this period. If they hold a seat, they may need a nudge or a
                  short demo to get started.
                </p>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
