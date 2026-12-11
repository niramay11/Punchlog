import { PieChart, Pie, Cell, ResponsiveContainer, Legend, Tooltip } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { purpleIntensity } from "@/lib/reportSequentialPurple";

interface Props {
  workedHours: number;
  breakHours: number;
}

/**
 * Split of clocked time into worked (effective) vs logged break. NOT idle —
 * detected idle is a separate signal shown in the "Total Idle" stat. Keeping
 * these distinct avoids the old page showing two contradictory idle numbers.
 */
export function ProductivityChart({ workedHours, breakHours }: Props) {
  const data = [
    { name: "Worked", value: workedHours },
    { name: "Break", value: breakHours },
  ];
  const maxValue = Math.max(1, workedHours, breakHours);

  return (
    <Card className="border border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-base">Worked vs Break</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="h-[300px]">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart margin={{ top: 5, right: 50, bottom: 5, left: 50 }}>
              <Pie data={data} cx="50%" cy="45%" innerRadius={45} outerRadius={70} paddingAngle={3} dataKey="value" label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`} fontSize={12}>
                {data.map((entry, i) => (
                  <Cell key={i} fill={purpleIntensity(entry.value, maxValue)} />
                ))}
              </Pie>
              <Tooltip formatter={(v: number) => `${v}h`} />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}
