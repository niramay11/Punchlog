import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { HeatmapDayRow } from "@/hooks/useAiUsageData";

interface Props {
  data: HeatmapDayRow[];
  maxSeconds: number;
}

// Sparse hour labels (every 6h) so 24 columns stay legible — same cadence as
// the reports Activity Intensity heatmap.
const TIME_LABELS = [
  "12a", "", "", "", "", "",
  "6a", "", "", "", "", "",
  "12p", "", "", "", "", "",
  "6p", "", "", "", "", "",
  "", "",
];

function fmtDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  if (m > 0) return `${m}m`;
  return "0m";
}

/** When AI is actually used, by weekday × hour. Real AI time only (active +
 * background); idle "enabled" time is deliberately excluded. Visual language
 * matches reports/ActivityHeatmap so the two read as one system. */
export function AiUsageHeatmap({ data, maxSeconds }: Props) {
  const max = Math.max(1, maxSeconds);

  const colorFor = (seconds: number) => {
    if (seconds <= 0) return "bg-muted/40";
    const intensity = seconds / max;
    if (intensity <= 0.33) return "bg-[#A855F7]/25";
    if (intensity <= 0.66) return "bg-[#A855F7]/55";
    return "bg-[#A855F7]/90";
  };

  return (
    <TooltipProvider delayDuration={0}>
      <div className="space-y-1.5 overflow-x-auto">
        <div className="min-w-[520px]">
          {data.map((row) => (
            <div key={row.day} className="flex items-center gap-2 mb-1.5 last:mb-0">
              <span className="text-xs text-muted-foreground w-8 text-right shrink-0">{row.day}</span>
              <div className="flex gap-[3px] flex-1">
                {row.hours.map((cell) => (
                  <Tooltip key={cell.hour}>
                    <TooltipTrigger asChild>
                      <div className={`h-5 flex-1 rounded-[3px] transition-colors ${colorFor(cell.seconds)}`} />
                    </TooltipTrigger>
                    <TooltipContent>
                      <p className="text-xs font-medium">
                        {row.day} {cell.hour.toString().padStart(2, "0")}:00
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {cell.seconds > 0 ? `${fmtDuration(cell.seconds)} of AI use` : "No AI use"}
                      </p>
                    </TooltipContent>
                  </Tooltip>
                ))}
              </div>
            </div>
          ))}
          {/* Hour labels */}
          <div className="flex items-center gap-2">
            <span className="w-8 shrink-0" />
            <div className="flex gap-[3px] flex-1">
              {TIME_LABELS.map((label, i) => (
                <div key={i} className="flex-1 text-center">
                  <span className="text-[9px] text-muted-foreground">{label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="flex items-center gap-2 mt-4 justify-end">
        <span className="text-[10px] text-muted-foreground">Less</span>
        <div className="h-3 w-3 rounded-[2px] bg-muted/40" />
        <div className="h-3 w-3 rounded-[2px] bg-[#A855F7]/25" />
        <div className="h-3 w-3 rounded-[2px] bg-[#A855F7]/55" />
        <div className="h-3 w-3 rounded-[2px] bg-[#A855F7]/90" />
        <span className="text-[10px] text-muted-foreground">More</span>
      </div>
    </TooltipProvider>
  );
}
