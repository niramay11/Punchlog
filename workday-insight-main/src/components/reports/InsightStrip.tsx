import { AlertTriangle, AlertCircle, CheckCircle2, type LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import type { Insight, InsightSeverity } from "@/lib/reportInsights";

// Bright purple rather than the theme's `destructive` red — dark mode's
// `--destructive` is a dark, desaturated red that's hard to read (see
// StatDelta.tsx, which has the same fix for the same reason).
const SEVERITY_CONFIG: Record<InsightSeverity, { icon: LucideIcon; className: string }> = {
  critical: { icon: AlertTriangle, className: "text-[#A855F7]" },
  warning: { icon: AlertCircle, className: "text-[hsl(var(--warning))]" },
  info: { icon: CheckCircle2, className: "text-muted-foreground" },
};

interface InsightStripProps {
  insights: Insight[];
}

export function InsightStrip({ insights }: InsightStripProps) {
  if (insights.length === 0) return null;

  return (
    <Card className="border border-primary/30 shadow-sm dark:border-0">
      <CardContent className="pt-4 pb-4 space-y-1.5">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Today's read</p>
        {insights.map((insight) => {
          const { icon: Icon, className } = SEVERITY_CONFIG[insight.severity];
          return (
            <div key={insight.id} className="flex items-center gap-2 text-sm">
              <Icon className={`h-3.5 w-3.5 shrink-0 ${className}`} />
              <span>{insight.message}</span>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
