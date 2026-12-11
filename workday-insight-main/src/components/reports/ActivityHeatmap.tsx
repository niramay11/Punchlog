import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

interface HeatmapRow {
  day: string;
  hours: { hour: number; value: number }[];
}

interface Props {
  data: HeatmapRow[];
}

const TIME_LABELS = [
  "12a", "", "", "", "", "",
  "6a", "", "", "", "", "",
  "12p", "", "", "", "", "",
  "6p", "", "", "", "", "",
  "", "",
];

export function ActivityHeatmap({ data }: Props) {
  // Find max value for color scaling
  const maxVal = Math.max(1, ...data.flatMap((r) => r.hours.map((h) => h.value)));

  // Sequential purple, matching the other report charts: light purple for
  // quiet slots, ramping up to full bright purple for the busiest.
  const getColor = (value: number) => {
    if (value === 0) return "bg-muted/40";
    const intensity = value / maxVal;
    if (intensity <= 0.33) return "bg-[#A855F7]/25";
    if (intensity <= 0.66) return "bg-[#A855F7]/55";
    return "bg-[#A855F7]/90";
  };

  return (
    <Card className="border border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-base">Activity Intensity</CardTitle>
      </CardHeader>
      <CardContent>
        <TooltipProvider delayDuration={0}>
          <div className="space-y-1.5">
            {data.map((row) => (
              <div key={row.day} className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground w-8 text-right shrink-0">{row.day}</span>
                <div className="flex gap-[3px] flex-1">
                  {row.hours.map((cell) => (
                    <Tooltip key={cell.hour}>
                      <TooltipTrigger asChild>
                        <div
                          className={`h-5 flex-1 rounded-[3px] transition-colors ${getColor(cell.value)}`}
                        />
                      </TooltipTrigger>
                      <TooltipContent>
                        <p className="text-xs font-medium">{row.day} {cell.hour.toString().padStart(2, "0")}:00</p>
                        <p className="text-xs text-muted-foreground">{cell.value} active session{cell.value !== 1 ? "s" : ""}</p>
                      </TooltipContent>
                    </Tooltip>
                  ))}
                </div>
              </div>
            ))}
            {/* Time labels */}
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
      </CardContent>
    </Card>
  );
}
