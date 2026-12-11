import { PieChart, Pie, Cell, ResponsiveContainer, Legend, Tooltip } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { purpleIntensity } from "@/lib/reportSequentialPurple";

interface Props {
  onTime: number;
  late: number;
  veryLate: number;
}

export function PunctualityChart({ onTime, late, veryLate }: Props) {
  const total = onTime + late + veryLate;
  const data = [
    { name: "On Time", value: onTime },
    { name: "Late", value: late },
    { name: "Very Late", value: veryLate },
  ].filter((d) => d.value > 0);
  const maxValue = Math.max(1, onTime, late, veryLate);

  return (
    <Card className="border border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-base">Punctuality Overview</CardTitle>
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
                    <Cell key={i} fill={purpleIntensity(entry.value, maxValue)} />
                  ))}
                </Pie>
                <Tooltip formatter={(v: number) => [`${v} records`, ""]} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
