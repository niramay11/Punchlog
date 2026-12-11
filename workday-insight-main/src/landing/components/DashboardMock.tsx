/**
 * A faux "Live Monitoring" dashboard rendered entirely with divs — gives the
 * hero a product-shaped visual without shipping a real screenshot. Purely
 * decorative.
 */
const ROWS = [
  { name: "Aarav S.", dept: "Engineering", status: "active", initials: "AS", tone: "emerald" },
  { name: "Priya M.", dept: "Sales", status: "active", initials: "PM", tone: "emerald" },
  { name: "Rahul K.", dept: "Support", status: "idle", initials: "RK", tone: "amber" },
  { name: "Neha T.", dept: "Engineering", status: "active", initials: "NT", tone: "emerald" },
  { name: "Karan V.", dept: "Operations", status: "offline", initials: "KV", tone: "slate" },
] as const;

const toneStyles: Record<string, { dot: string; badge: string; ring: string }> = {
  emerald: { dot: "bg-emerald-500", badge: "bg-emerald-50 text-emerald-700", ring: "ring-emerald-100" },
  amber: { dot: "bg-amber-500", badge: "bg-amber-50 text-amber-700", ring: "ring-amber-100" },
  slate: { dot: "bg-slate-400", badge: "bg-slate-100 text-slate-500", ring: "ring-slate-100" },
};

const BARS = [62, 78, 54, 90, 71, 84, 48];

export function DashboardMock() {
  return (
    <div className="w-full rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-indigo-900/10">
      {/* Window chrome */}
      <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
        <span className="h-3 w-3 rounded-full bg-red-400" />
        <span className="h-3 w-3 rounded-full bg-amber-400" />
        <span className="h-3 w-3 rounded-full bg-emerald-400" />
        <div className="ml-3 flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
          <span className="text-xs font-medium text-slate-500">Live Monitoring</span>
        </div>
        <span className="ml-auto rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
          Updated just now
        </span>
      </div>

      <div className="grid gap-4 p-4 sm:grid-cols-5">
        {/* Status summary tiles */}
        <div className="grid grid-cols-3 gap-3 sm:col-span-5 sm:grid-cols-3">
          <Tile label="Active" value="18" tone="emerald" />
          <Tile label="On break" value="4" tone="amber" />
          <Tile label="Offline" value="3" tone="slate" />
        </div>

        {/* Employee list */}
        <div className="space-y-2 sm:col-span-3">
          {ROWS.map((r) => {
            const t = toneStyles[r.tone];
            return (
              <div
                key={r.name}
                className="flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5"
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-xs font-semibold text-slate-600 ring-2 ${t.ring}`}
                >
                  {r.initials}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-800">{r.name}</p>
                  <p className="truncate text-xs text-slate-400">{r.dept}</p>
                </div>
                <span
                  className={`ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium capitalize ${t.badge}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${t.dot}`} />
                  {r.status}
                </span>
              </div>
            );
          })}
        </div>

        {/* Mini chart card */}
        <div className="rounded-xl border border-slate-100 bg-white p-4 sm:col-span-2">
          <p className="text-xs font-medium text-slate-500">Hours this week</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            1,284<span className="ml-1 text-sm font-medium text-emerald-600">+6%</span>
          </p>
          <div className="mt-4 flex h-24 items-end gap-1.5">
            {BARS.map((h, i) => (
              <div
                key={i}
                className="flex-1 rounded-t-md bg-gradient-to-t from-indigo-500 to-violet-500"
                style={{ height: `${h}%` }}
              />
            ))}
          </div>
          <div className="mt-2 flex justify-between text-[10px] text-slate-400">
            <span>Mon</span>
            <span>Sun</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function Tile({ label, value, tone }: { label: string; value: string; tone: string }) {
  const t = toneStyles[tone];
  return (
    <div className="rounded-xl border border-slate-100 bg-white p-3">
      <div className="flex items-center gap-2">
        <span className={`h-2 w-2 rounded-full ${t.dot}`} />
        <span className="text-xs font-medium text-slate-500">{label}</span>
      </div>
      <p className="mt-1 text-2xl font-bold text-slate-900">{value}</p>
    </div>
  );
}
