import { useState, useEffect, useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { AppLayout } from "@/components/layout/AppLayout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmployeeCombobox } from "@/components/EmployeeCombobox";
import { format, parseISO } from "date-fns";
import { useSettings } from "@/hooks/useSettings";
import { getShiftDate, parseShiftTime } from "@/lib/shiftUtils";
import { ArrowLeft, Image as ImageIcon, X, ChevronLeft, ChevronRight, ExternalLink, Users, CalendarDays } from "lucide-react";

type SignedScreenshot = {
  id: string;
  attendance_id: string | null;
  user_id: string;
  captured_at: string;
  full_url: string | null;
  thumb_url: string | null;
};

// Company-wide fetch is capped — a full day across every employee can easily
// be thousands of captures (10-min interval × many employees). Pick a
// specific employee from the filter to see their complete day.
const ALL_EMPLOYEES_LIMIT = 1000;

// Sales-demo tenant: its screenshots are a small, hand-seeded set (see
// copy_mintex_screenshots.sql) meant to always be there for a live demo,
// not tied to "today" or any particular date. Skip the date filter
// entirely for this company so the page never comes up empty because the
// picker landed on the wrong day.
const DEMO_COMPANY_ID = "2e7b3f6c-662a-4ef7-b83d-b382c466bb03";

async function signScreenshotRows(rows: Array<{ id: string; attendance_id: string | null; user_id: string; captured_at: string }>) {
  if (rows.length === 0) return [] as SignedScreenshot[];
  const attendanceIds = [...new Set(rows.map((r) => r.attendance_id).filter(Boolean) as string[])];
  if (attendanceIds.length === 0) {
    return rows.map((r) => ({ ...r, thumb_url: null, full_url: null }));
  }
  const { data: signed, error } = await supabase.functions.invoke("list-screenshots", {
    body: { attendance_ids: attendanceIds },
  });
  if (error) return rows.map((r) => ({ ...r, thumb_url: null, full_url: null }));
  const signedById = new Map<string, { full_url: string; thumb_url: string }>();
  for (const s of (signed?.screenshots ?? []) as Array<{ id: string; full_url: string; thumb_url: string }>) {
    signedById.set(s.id, { full_url: s.full_url, thumb_url: s.thumb_url });
  }
  return rows.map((r) => ({
    ...r,
    thumb_url: signedById.get(r.id)?.thumb_url ?? null,
    full_url: signedById.get(r.id)?.full_url ?? null,
  }));
}

/** Lightbox shared by both modes below — keyboard nav + a flat, ordered list. */
function useLightbox(total: number) {
  const [index, setIndex] = useState<number | null>(null);
  const showPrev = useCallback(() => {
    setIndex((i) => (i === null || total === 0 ? i : (i - 1 + total) % total));
  }, [total]);
  const showNext = useCallback(() => {
    setIndex((i) => (i === null || total === 0 ? i : (i + 1) % total));
  }, [total]);
  useEffect(() => {
    if (index === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") { e.preventDefault(); showPrev(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); showNext(); }
      else if (e.key === "Escape") { setIndex(null); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, showPrev, showNext]);
  return { index, setIndex, showPrev, showNext };
}

function Lightbox({ shot, index, total, onClose, onPrev, onNext }: {
  shot: { full_url: string | null; captured_at: string };
  index: number;
  total: number;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[60] bg-black/90 flex items-center justify-center p-4" onClick={onClose}>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onClose(); }}
        className="absolute top-4 right-4 h-10 w-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
        aria-label="Close"
      >
        <X className="h-5 w-5" />
      </button>
      <div className="absolute top-4 left-4 text-sm text-white/80 font-medium">
        {format(parseISO(shot.captured_at), "dd MMM yyyy • hh:mm a")}
        <span className="ml-2 text-white/50">{index + 1} / {total}</span>
      </div>
      {total > 1 && (
        <>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onPrev(); }}
            className="absolute left-4 top-1/2 -translate-y-1/2 h-12 w-12 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
            aria-label="Previous screenshot"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onNext(); }}
            className="absolute right-4 top-1/2 -translate-y-1/2 h-12 w-12 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
            aria-label="Next screenshot"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        </>
      )}
      {shot.full_url && (
        <img
          src={shot.full_url}
          alt="screenshot"
          className="max-w-full max-h-full object-contain rounded"
          onClick={(e) => e.stopPropagation()}
        />
      )}
    </div>
  );
}

/** Single employee/day session — reached from ActivityLogs' per-row "view screenshots" action. */
function SessionScreenshots({ attendanceIds, employeeName, date, userId }: {
  attendanceIds: string[];
  employeeName: string;
  date: string;
  userId: string;
}) {
  const navigate = useNavigate();
  const { data: screenshotList, isFetching: screenshotsLoading } = useQuery({
    queryKey: ["screenshots", attendanceIds],
    enabled: attendanceIds.length > 0,
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/list-screenshots`;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ attendance_ids: attendanceIds }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      return (data.screenshots ?? []) as Array<{
        id: string;
        attendance_id: string;
        captured_at: string;
        full_url: string;
        thumb_url: string;
      }>;
    },
  });

  const total = screenshotList?.length ?? 0;
  const { index: lightboxIndex, setIndex: setLightboxIndex, showPrev, showNext } = useLightbox(total);
  const lightbox = lightboxIndex !== null ? screenshotList?.[lightboxIndex] ?? null : null;

  return (
    <AppLayout>
      <div className="container mx-auto p-4 space-y-6 sm:p-6">
        <div className="flex items-center gap-3 flex-wrap">
          <Button variant="ghost" size="icon" onClick={() => navigate(-1)}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="flex-1 min-w-0">
            <h1 className="text-xl font-semibold flex items-center gap-2 sm:text-2xl">
              <ImageIcon className="h-5 w-5 text-primary shrink-0" />
              <span className="truncate">Screenshots — {employeeName}</span>
            </h1>
            {date && (
              <p className="text-sm text-muted-foreground mt-0.5">
                {format(parseISO(date), "EEE, dd MMM yyyy")}
              </p>
            )}
          </div>
          {userId && (
            <Button variant="outline" size="sm" onClick={() => navigate(`/employees/${userId}`)}>
              <ExternalLink className="h-4 w-4 mr-2" />
              View full details
            </Button>
          )}
        </div>

        <Card className="p-4 sm:p-6 border-primary/30 dark:border-border">
          {screenshotsLoading ? (
            <div className="flex justify-center py-12">
              <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
            </div>
          ) : !screenshotList || screenshotList.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <ImageIcon className="h-12 w-12 text-muted-foreground mb-3" />
              <p className="text-muted-foreground font-medium">No screenshots for this session</p>
              <p className="text-xs text-muted-foreground mt-1">
                Captures happen every 10 min while the employee is actively working.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
              {screenshotList.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setLightboxIndex(idx)}
                  className="group relative rounded-lg overflow-hidden border border-border bg-muted/30 aspect-video hover:border-primary/60 transition-colors"
                >
                  <img src={s.thumb_url} alt="screenshot thumb" className="w-full h-full object-cover" loading="lazy" />
                  <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/70 to-transparent px-2 py-1.5 text-[10px] text-white font-medium text-left">
                    {format(parseISO(s.captured_at), "hh:mm a")}
                  </div>
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>

      {lightbox && lightboxIndex !== null && (
        <Lightbox
          shot={lightbox}
          index={lightboxIndex}
          total={total}
          onClose={() => setLightboxIndex(null)}
          onPrev={showPrev}
          onNext={showNext}
        />
      )}
    </AppLayout>
  );
}

/** Default landing mode — every employee's screenshots for a picked day, browsable without going through Activity Logs first. */
function AllEmployeesScreenshots() {
  const navigate = useNavigate();
  const { companyId } = useAuth();
  const { settings } = useSettings();
  const defaultShiftStart = settings.data?.shift_start_time || "09:00";
  const defaultShiftEnd = settings.data?.shift_end_time || "18:00";
  // Employee filter can be SEEDED from `?user_id=<id>` (e.g. "View screenshots"
  // on the employee profile deep-links here pre-filtered); plain state after.
  const [searchParams] = useSearchParams();
  const [date, setDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [selectedEmployee, setSelectedEmployee] = useState(() => searchParams.get("user_id") || "all");

  const { data: companyFeatures } = useQuery({
    queryKey: ["company_features", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase.from("companies").select("features").eq("id", companyId).single();
      return (data?.features ?? []) as string[];
    },
  });
  const screenshotsEnabled = companyFeatures?.includes("screenshots") ?? false;
  const isDemoCompany = companyId === DEMO_COMPANY_ID;

  const { data: employees } = useQuery({
    queryKey: ["profiles_for_screenshots", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data: profs } = await supabase.from("profiles").select("user_id, full_name").eq("company_id", companyId).eq("status", "active");
      const { data: roles } = await supabase.from("user_roles").select("user_id, role");
      const adminIds = new Set((roles ?? []).filter((r) => r.role === "admin").map((r) => r.user_id));
      return (profs ?? []).filter((p) => !adminIds.has(p.user_id));
    },
  });
  const nameById = useMemo(() => {
    const map: Record<string, string> = {};
    (employees ?? []).forEach((p) => { map[p.user_id] = p.full_name ?? "Unknown"; });
    return map;
  }, [employees]);

  const { data: rows, isLoading, isFetching } = useQuery({
    queryKey: ["all_screenshots", companyId, date, selectedEmployee, defaultShiftStart, defaultShiftEnd],
    enabled: !!companyId && screenshotsEnabled,
    queryFn: async () => {
      // Demo tenant: always show its fixed, hand-seeded screenshots — no
      // date-window filtering, since they're not tied to "today".
      if (companyId === DEMO_COMPANY_ID) {
        let demoQuery = supabase
          .from("screenshots")
          .select("id, attendance_id, user_id, captured_at, image_url")
          .eq("company_id", companyId)
          .order("captured_at", { ascending: false })
          .limit(ALL_EMPLOYEES_LIMIT);
        if (selectedEmployee !== "all") demoQuery = demoQuery.eq("user_id", selectedEmployee);
        const { data, error } = await demoQuery;
        if (error) throw error;
        return signScreenshotRows(data ?? []);
      }

      // Shift-wise, not calendar-wise: each capture is bucketed to the day
      // its shift STARTED, using the same getShiftDate anchor Activity Logs
      // uses. For a wrapping (night) shift, post-midnight captures belong to
      // the previous day's shift instance — session boundaries can't be
      // trusted for this (the agent re-punches after midnight), so we anchor
      // captured_at itself against each employee's shift window.
      const [profRes, shiftRes] = await Promise.all([
        supabase.from("profiles").select("user_id, shift_id").eq("company_id", companyId),
        supabase.from("shifts").select("id, start_time, end_time").eq("company_id", companyId),
      ]);
      if (profRes.error) throw profRes.error;
      if (shiftRes.error) throw shiftRes.error;
      const shiftById = new Map((shiftRes.data ?? []).map((s) => [s.id, s]));
      const defHours = {
        startHour: parseShiftTime(defaultShiftStart).hour,
        endHour: parseShiftTime(defaultShiftEnd).hour,
      };
      const shiftHoursByUser = new Map<string, { startHour: number; endHour: number }>();
      for (const p of profRes.data ?? []) {
        const s = p.shift_id ? shiftById.get(p.shift_id) : undefined;
        shiftHoursByUser.set(
          p.user_id,
          s
            ? { startHour: parseShiftTime(s.start_time).hour, endHour: parseShiftTime(s.end_time).hour }
            : defHours,
        );
      }

      // No capture at/after noon ever anchors to the previous day (see
      // getShiftDate), so [D 00:00, D+1 12:00) covers day D completely —
      // including a night shift's early-morning continuation on D+1.
      const start = new Date(`${date}T00:00:00`);
      const end = new Date(start.getTime() + 36 * 60 * 60 * 1000);
      let q = supabase
        .from("screenshots")
        .select("id, attendance_id, user_id, captured_at, image_url")
        .eq("company_id", companyId)
        .gte("captured_at", start.toISOString())
        .lt("captured_at", end.toISOString())
        .order("captured_at", { ascending: false })
        // Over-fetch: the window spans 1.5 days and rows outside the selected
        // shift date are dropped below before signing.
        .limit(ALL_EMPLOYEES_LIMIT * 2);
      if (selectedEmployee !== "all") q = q.eq("user_id", selectedEmployee);

      const { data, error } = await q;
      if (error) throw error;
      const kept = (data ?? [])
        .filter((r) => {
          const sh = shiftHoursByUser.get(r.user_id) ?? defHours;
          return getShiftDate(r.captured_at, sh.startHour, sh.endHour) === date;
        })
        .slice(0, ALL_EMPLOYEES_LIMIT);
      return signScreenshotRows(kept);
    },
  });

  // Group by employee, chronological within each group, groups sorted by name.
  const groups = useMemo(() => {
    const byUser = new Map<string, SignedScreenshot[]>();
    for (const r of rows ?? []) {
      const arr = byUser.get(r.user_id) ?? [];
      arr.push(r);
      byUser.set(r.user_id, arr);
    }
    return [...byUser.entries()]
      .map(([userId, shots]) => ({
        userId,
        name: nameById[userId] ?? "Unknown",
        shots: [...shots].sort((a, b) => a.captured_at.localeCompare(b.captured_at)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [rows, nameById]);

  const flatShots = useMemo(() => groups.flatMap((g) => g.shots), [groups]);
  const total = flatShots.length;
  const { index: lightboxIndex, setIndex: setLightboxIndex, showPrev, showNext } = useLightbox(total);
  const lightbox = lightboxIndex !== null ? flatShots[lightboxIndex] ?? null : null;

  const employeeOptions = (employees ?? []).map((p) => ({ user_id: p.user_id, full_name: p.full_name }));
  const truncated = (rows?.length ?? 0) >= ALL_EMPLOYEES_LIMIT;

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              <ImageIcon className="h-6 w-6 text-primary" /> Screenshots
            </h1>
            <p className="text-sm text-muted-foreground mt-0.5">Browse captured screenshots across your team</p>
          </div>
          <div className="flex items-center justify-center gap-2 sm:justify-start sm:flex-wrap">
            <EmployeeCombobox
              options={employeeOptions}
              value={selectedEmployee}
              onChange={setSelectedEmployee}
              icon={Users}
              className="w-10 px-0 justify-center gap-1 sm:w-[200px] sm:px-4 sm:justify-between sm:gap-2"
            />

            {/* Demo tenant always shows its fixed screenshot set — a date
                filter that doesn't filter anything would just be confusing. */}
            {!isDemoCompany && (
              <>
                {/* Mobile — icon-only trigger: a decorative calendar button with an
                    invisible native date input stacked on top so tapping it opens
                    the OS date picker. Desktop keeps the full text input below. */}
                <div className="relative sm:hidden">
                  <div className="pointer-events-none flex h-10 w-10 items-center justify-center rounded-md border border-input bg-background">
                    <CalendarDays className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <input
                    type="date"
                    aria-label="Pick a date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    max={format(new Date(), "yyyy-MM-dd")}
                    className="absolute inset-0 h-10 w-10 opacity-0"
                  />
                </div>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  max={format(new Date(), "yyyy-MM-dd")}
                  className="hidden text-sm px-3 py-2 rounded-md border border-border bg-background sm:block"
                />
              </>
            )}
          </div>
        </div>

        {!screenshotsEnabled ? (
          <Card className="p-4 sm:p-6 border-primary/30 dark:border-border">
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <ImageIcon className="h-12 w-12 text-muted-foreground mb-3" />
              <p className="text-muted-foreground font-medium">Screenshots aren't enabled for your company</p>
              <p className="text-xs text-muted-foreground mt-1">Ask your account manager to turn on the feature.</p>
            </div>
          </Card>
        ) : (
          <>
            {truncated && (
              <p className="text-xs text-muted-foreground">
                Showing the most recent {ALL_EMPLOYEES_LIMIT} screenshots for this day — pick a specific employee above to see their full day.
              </p>
            )}
            <Card className={`p-4 sm:p-6 border-primary/30 dark:border-border ${isFetching && !isLoading ? "opacity-60" : ""}`}>
              {isLoading ? (
                <div className="flex justify-center py-12">
                  <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
                </div>
              ) : groups.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <ImageIcon className="h-12 w-12 text-muted-foreground mb-3" />
                  <p className="text-muted-foreground font-medium">No screenshots for shifts started on this day</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Screenshots are grouped by the day the shift began — a night shift's post-midnight captures stay with its start date.
                  </p>
                </div>
              ) : (
                <div className="space-y-8">
                  {groups.map((g) => {
                    const offset = flatShots.indexOf(g.shots[0]);
                    return (
                      <div key={g.userId}>
                        <button
                          onClick={() => navigate(`/employees/${g.userId}`)}
                          className="flex items-center gap-2 mb-3 hover:text-primary transition-colors"
                        >
                          <span className="h-7 w-7 rounded-full bg-primary flex items-center justify-center text-xs font-semibold text-primary-foreground">
                            {g.name.charAt(0)}
                          </span>
                          <span className="font-medium text-sm">{g.name}</span>
                          <span className="text-xs text-muted-foreground">· {g.shots.length} screenshot{g.shots.length === 1 ? "" : "s"}</span>
                        </button>
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                          {g.shots.map((s, idx) => (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => setLightboxIndex(offset + idx)}
                              className="group relative rounded-lg overflow-hidden border border-border bg-muted/30 aspect-video hover:border-primary/60 transition-colors"
                            >
                              {s.thumb_url && (
                                <img src={s.thumb_url} alt="screenshot thumb" className="w-full h-full object-cover" loading="lazy" />
                              )}
                              <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/70 to-transparent px-2 py-1.5 text-[10px] text-white font-medium text-left">
                                {format(parseISO(s.captured_at), "hh:mm a")}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </>
        )}
      </div>

      {lightbox && lightboxIndex !== null && (
        <Lightbox
          shot={lightbox}
          index={lightboxIndex}
          total={total}
          onClose={() => setLightboxIndex(null)}
          onPrev={showPrev}
          onNext={showNext}
        />
      )}
    </AppLayout>
  );
}

const Screenshots = () => {
  const [searchParams] = useSearchParams();
  const idsParam = searchParams.get("ids") ?? "";
  const attendanceIds = idsParam ? idsParam.split(",").filter(Boolean) : [];

  // Deep link from ActivityLogs' per-row "view screenshots" action — one
  // employee, one day. No ids → the all-employees browser below.
  if (attendanceIds.length > 0) {
    return (
      <SessionScreenshots
        attendanceIds={attendanceIds}
        employeeName={searchParams.get("employee") ?? "Unknown"}
        date={searchParams.get("date") ?? ""}
        userId={searchParams.get("user_id") ?? ""}
      />
    );
  }

  return <AllEmployeesScreenshots />;
};

export default Screenshots;
