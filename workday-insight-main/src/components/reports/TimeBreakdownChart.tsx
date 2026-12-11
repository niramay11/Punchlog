import { PieChart, Pie, Cell, ResponsiveContainer, Legend, Tooltip } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useTheme } from "next-themes";

interface Props {
  effectiveHours: number;
  breakHours: number;
  idleHours: number;
}

/**
 * Where the selected employee's clocked time went. Three honest, non-
 * overlapping-ish buckets:
 *   • Worked    — effective_hours (paid)
 *   • Break     — logged break time (gross − effective)
 *   • Idle      — detected inactivity from idle_events (shown for context;
 *                 surfaced separately from break because they come from
 *                 different signals)
 */
export function TimeBreakdownChart({ effectiveHours, breakHours, idleHours }: Props) {
  const { resolvedTheme } = useTheme();
  const data = [
    { name: "Worked", value: effectiveHours },
    { name: "Break", value: breakHours },
    { name: "Idle", value: idleHours },
  ].filter((d) => d.value > 0);

  const total = effectiveHours + breakHours + idleHours;

  // Worked/Break match the same blue/aqua pair used elsewhere on this page
  // (see ProductivityChart); Idle reuses the app's warning-amber token, same
  // color as the "Total Idle" stat card, since it's the same signal.
  const COLORS: Record<string, string> = resolvedTheme === "dark"
    ? { Worked: "hsl(213, 77%, 56%)", Break: "hsl(159, 70%, 36%)", Idle: "hsl(38, 92%, 50%)" }
    : { Worked: "hsl(213, 68%, 50%)", Break: "hsl(159, 73%, 40%)", Idle: "hsl(38, 92%, 50%)" };

  return (
    <Card className="border border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-base">Time Breakdown</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="h-[300px]">
          {total === 0 ? (
            <div className="flex items-center justify-center h-full text-sm text-muted-foreground">No data</div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart margin={{ top: 5, right: 50, bottom: 5, left: 50 }}>
                <Pie
                  data={data}
                  cx="50%"
                  cy="45%"
                  innerRadius={45}
                  outerRadius={70}
                  paddingAngle={3}
                  dataKey="value"
                  label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                  fontSize={12}
                >
                  {data.map((entry, i) => (
                    <Cell key={i} fill={COLORS[entry.name] ?? "hsl(270, 70%, 60%)"} />
                  ))}
                </Pie>
                <Tooltip formatter={(v: number) => `${v}h`} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
