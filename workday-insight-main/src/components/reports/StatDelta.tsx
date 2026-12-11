import { ArrowUp, ArrowDown, Minus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { safePercentChange } from "@/lib/reportMetrics";

export interface StatDeltaProps {
  current: number;
  previous: number;
  /** Which direction of change counts as an improvement, for coloring. */
  direction: "higher-is-better" | "lower-is-better";
  /** "percent" divides by the previous value (safe against a zero baseline);
   * "points" is a plain subtraction, for values that are already a rate
   * (e.g. an on-time percentage) or a small absolute quantity. */
  mode: "points" | "percent";
  suffix?: string;
}

type Tone = "good" | "bad" | "neutral";

function resolveTone(delta: number, direction: StatDeltaProps["direction"]): Tone {
  if (delta === 0) return "neutral";
  const improved = direction === "higher-is-better" ? delta > 0 : delta < 0;
  return improved ? "good" : "bad";
}

// Bright purple rather than the theme's `destructive` red — dark mode's
// `--destructive` is a dark, desaturated red that all but disappears at low
// opacity on a dark card background.
const TONE_CLASSES: Record<Tone, string> = {
  good: "border-transparent bg-[hsl(var(--success))]/10 text-[hsl(var(--success))]",
  bad: "border-transparent bg-[#A855F7]/10 text-[#A855F7]",
  neutral: "border-transparent bg-muted text-muted-foreground",
};

function formatPoints(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function StatDelta({ current, previous, direction, mode, suffix = "" }: StatDeltaProps) {
  if (mode === "percent") {
    const change = safePercentChange(current, previous);
    if (change === null) return null; // nothing to compare (both zero)
    if (change === "new") {
      return <Badge variant="outline" className={`${TONE_CLASSES.neutral} gap-0.5 font-medium`}>New</Badge>;
    }
    const tone = resolveTone(change, direction);
    const Icon = change > 0 ? ArrowUp : change < 0 ? ArrowDown : Minus;
    return (
      <Badge variant="outline" className={`${TONE_CLASSES[tone]} gap-0.5 font-medium`}>
        <Icon className="h-3 w-3" />
        {Math.round(Math.abs(change))}%
      </Badge>
    );
  }

  const delta = current - previous;
  const tone = resolveTone(delta, direction);
  const Icon = delta > 0 ? ArrowUp : delta < 0 ? ArrowDown : Minus;
  return (
    <Badge variant="outline" className={`${TONE_CLASSES[tone]} gap-0.5 font-medium`}>
      <Icon className="h-3 w-3" />
      {formatPoints(Math.abs(delta))}{suffix}
    </Badge>
  );
}
