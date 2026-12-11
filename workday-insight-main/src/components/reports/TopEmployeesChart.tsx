import { BarChart, Bar, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useMemo } from "react";
import { purpleIntensity } from "@/lib/reportSequentialPurple";

interface Props {
  data: { userId: string; hours: number }[];
}

export function TopEmployeesChart({ data }: Props) {
  const userIds = data.map((d) => d.userId);

  const { data: profiles } = useQuery({
    queryKey: ["profiles_for_chart", userIds],
    enabled: userIds.length > 0,
    queryFn: async () => {
      const { data: p } = await supabase
        .from("profiles")
        .select("user_id, full_name")
        .in("user_id", userIds);
      return p ?? [];
    },
  });

  const chartData = useMemo(() => {
    const nameMap: Record<string, string> = {};
    (profiles ?? []).forEach((p) => { nameMap[p.user_id] = p.full_name; });
    return data.map((d) => {
      const firstName = nameMap[d.userId]?.split(" ")[0] ?? d.userId.slice(0, 6);
      // Cap the label length so it never overflows the fixed-width Y-axis —
      // otherwise long names get silently clipped by the SVG viewBox on
      // narrower (mobile) chart widths.
      return { name: firstName.length > 8 ? `${firstName.slice(0, 7)}…` : firstName, hours: d.hours };
    });
  }, [data, profiles]);

  const maxHours = Math.max(1, ...chartData.map((d) => d.hours));

  return (
    <Card className="border border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-base">Top Employees by Hours</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="h-[280px]">
          {chartData.length === 0 ? (
            <div className="flex items-center justify-center h-full text-sm text-muted-foreground">No data</div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ left: 10, right: 20 }}>
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis dataKey="name" type="category" tick={{ fontSize: 11 }} width={70} />
                <Tooltip formatter={(v: number) => [`${v}h`, "Total Hours"]} />
                <Bar dataKey="hours" radius={[0, 4, 4, 0]} barSize={18}>
                  {chartData.map((entry) => (
                    <Cell key={entry.name} fill={purpleIntensity(entry.hours, maxHours)} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
