import { BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { purpleIntensity } from "@/lib/reportSequentialPurple";

interface Props {
  data: { day: string; avgHours: number }[];
}

export function HoursDistributionChart({ data }: Props) {
  const maxValue = Math.max(1, ...data.map((d) => d.avgHours));

  return (
    <Card className="border border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-base">Avg Hours by Day of Week</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="h-[280px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data}>
              <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
              <XAxis dataKey="day" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="avgHours" name="Avg Hours" radius={[4, 4, 0, 0]}>
                {data.map((entry) => (
                  <Cell key={entry.day} fill={purpleIntensity(entry.avgHours, maxValue)} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}
