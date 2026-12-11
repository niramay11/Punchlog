import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useChartColor } from "@/hooks/useChartColor";

interface Props {
  data: { date: string; hours: number }[];
}

export function EmployeeHoursChart({ data }: Props) {
  const chartColor = useChartColor();
  return (
    <Card className="border border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-base">Worked Hours per Day</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="h-[280px]">
          {data.length === 0 ? (
            <div className="flex items-center justify-center h-full text-sm text-muted-foreground">No data</div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data}>
                <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(v) => v.slice(5)} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip
                  labelFormatter={(v) => `Date: ${v}`}
                  formatter={(v: number) => [`${v}h`, "Worked"]}
                />
                <Bar dataKey="hours" name="Worked Hours" fill={chartColor} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
