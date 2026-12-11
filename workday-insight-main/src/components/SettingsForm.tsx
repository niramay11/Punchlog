import { useRef, useState } from "react";
import { useSettings } from "@/hooks/useSettings";
import { useAuth } from "@/hooks/useAuth";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/hooks/use-toast";
import { Copy, RefreshCw, Save, Shield, Clock, Eye, EyeOff, Camera, Palette, Download, Coffee, Plus, Trash2, Pencil, CalendarDays, Building2, Upload, Menu, ChevronDown, Bell, Mail } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LeaveTypesSettings } from "@/components/LeaveTypesSettings";
import { useCompanyFeatures } from "@/hooks/useCompanyFeatures";
import type { FeatureKey } from "@/lib/features";
import { useTheme } from "next-themes";

// Section ids double as scroll anchors on the elements below — keep this list
// and the id="settings-…" attributes in SettingsForm in sync. Sections with a
// `feature` key only appear (menu + form) when the company has that feature.
const SETTINGS_SECTIONS: { id: string; label: string; icon: typeof Clock; feature?: FeatureKey }[] = [
  { id: "settings-general", label: "General Settings", icon: Clock },
  { id: "settings-break-management", label: "Break Management", icon: Coffee },
  { id: "settings-shift-management", label: "Shift Management", icon: Clock },
  { id: "settings-tracking-window", label: "Tracking Window", icon: Clock },
  { id: "settings-agent-updates", label: "Agent Updates", icon: Download },
  { id: "settings-agent-api-key", label: "Agent API Key", icon: Shield },
  { id: "settings-company-profile", label: "Company Profile", icon: Building2 },
  { id: "settings-leave-types", label: "Leave Types", icon: CalendarDays },
  { id: "settings-holidays", label: "Holidays", icon: CalendarDays },
  { id: "settings-notifications", label: "Notifications & Email", icon: Bell },
];

/** Jump-to-section menu shown in the Settings page title row. Lives here (not
 * in the page) so the section list stays next to the sections it anchors to.
 * Renders nothing for non-admins — they only see the access-required card. */
export function SettingsSectionsMenu() {
  const { role } = useAuth();
  // Same fail-closed gate as the sidebar: feature-flagged sections (AI Usage,
  // Salaries) only appear in the menu when the company has the feature enabled.
  const { has } = useCompanyFeatures();
  if (role !== "admin") return null;
  const sections = SETTINGS_SECTIONS.filter((s) => !s.feature || has(s.feature));

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <Menu className="mr-1.5 h-4 w-4" /> Menu <ChevronDown className="ml-1.5 h-3.5 w-3.5 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      {/* onCloseAutoFocus is prevented because Radix otherwise returns focus
          to the trigger button on close, scrolling the page right back up
          and visually cancelling the jump. The scroll itself is deferred a
          tick so it runs after the menu teardown, not against it. */}
      <DropdownMenuContent align="end" className="w-56" onCloseAutoFocus={(e) => e.preventDefault()}>
        {sections.map((s) => (
          <DropdownMenuItem
            key={s.id}
            onSelect={() => {
              setTimeout(() => {
                document.getElementById(s.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
              }, 50);
            }}
          >
            <s.icon className="mr-2 h-4 w-4 text-muted-foreground" /> {s.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SettingsForm() {
  const { role, companyId } = useAuth();
  const { settings, updateSetting, regenerateKey } = useSettings();
  const [idleThreshold, setIdleThreshold] = useState("");
  const [expectedHours, setExpectedHours] = useState("");
  const [screenshotInterval, setScreenshotInterval] = useState("");
  const [screenshotRandom, setScreenshotRandom] = useState<boolean | null>(null);
  const [shiftStart, setShiftStart] = useState("");
  const [shiftEnd, setShiftEnd] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const { theme, setTheme } = useTheme();

  const data = settings.data;
  const isAdmin = role === "admin";

  const currentIdle = idleThreshold || data?.idle_threshold_minutes || "10";
  const currentHours = expectedHours || data?.expected_hours_per_day || "8";
  const currentScreenshotInterval = screenshotInterval || data?.screenshot_interval_minutes || "10";
  const currentScreenshotRandom =
    screenshotRandom !== null
      ? screenshotRandom
      : String(data?.screenshot_random_enabled ?? "false").toLowerCase() === "true";
  const currentShiftStart = shiftStart || data?.shift_start_time || "09:00";
  const currentShiftEnd = shiftEnd || data?.shift_end_time || "18:00";

  const handleSaveGeneral = async () => {
    try {
      await Promise.all([
        updateSetting.mutateAsync({ key: "idle_threshold_minutes", value: currentIdle }),
        updateSetting.mutateAsync({ key: "expected_hours_per_day", value: currentHours }),
        updateSetting.mutateAsync({ key: "screenshot_interval_minutes", value: currentScreenshotInterval }),
        updateSetting.mutateAsync({ key: "screenshot_random_enabled", value: currentScreenshotRandom ? "true" : "false" }),
        updateSetting.mutateAsync({ key: "shift_start_time", value: currentShiftStart }),
        updateSetting.mutateAsync({ key: "shift_end_time", value: currentShiftEnd }),
      ]);
      toast({ title: "Settings saved" });
    } catch {
      toast({ title: "Error saving settings", variant: "destructive" });
    }
  };

  const handleRegenerate = async (key: string) => {
    try {
      await regenerateKey.mutateAsync(key);
      toast({ title: `${key === "agent_api_key" ? "API Key" : "Webhook Secret"} regenerated` });
    } catch {
      toast({ title: "Error regenerating key", variant: "destructive" });
    }
  };

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: `${label} copied to clipboard` });
  };

  const formatTime12h = (time24: string) => {
    const [h, m] = time24.split(":").map(Number);
    const period = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 || 12;
    return `${h12}:${String(m).padStart(2, "0")} ${period}`;
  };

  const projectId = import.meta.env.VITE_SUPABASE_PROJECT_ID;
  const agentUrl = `https://${projectId}.supabase.co/functions/v1/agent-api`;

  if (!isAdmin) {
    return (
      <Card className="border-primary/30 shadow-sm dark:border-0">
        <CardContent className="flex flex-col items-center justify-center py-12">
          <Shield className="h-12 w-12 text-muted-foreground mb-4" />
          <p className="text-muted-foreground text-lg font-medium">Admin Access Required</p>
          <p className="text-muted-foreground text-sm mt-1">Only admins can access application settings</p>
        </CardContent>
      </Card>
    );
  }

  if (settings.isLoading) {
    return <p className="text-muted-foreground text-sm text-center py-8">Loading settings...</p>;
  }

  return (
    <div className="space-y-6">
      {/* General Settings */}
      <Card id="settings-general" className="scroll-mt-14 border-0 shadow-sm">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-lg flex items-center gap-2">
            <Clock className="h-5 w-5" /> General Settings
          </CardTitle>
          <CardDescription>Configure attendance tracking parameters</CardDescription>
          </div>
          <div className="flex gap-2">
            {(["light", "dark"] as const).map((t) => (
              <Button
                key={t}
                variant={theme === t ? "default" : "outline"}
                size="sm"
                onClick={() => setTheme(t)}
                className="capitalize"
              >
                {t}
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Idle Threshold (minutes)</Label>
              <Input type="number" value={currentIdle} onChange={(e) => setIdleThreshold(e.target.value)} min={1} max={60} />
              <p className="text-xs text-muted-foreground">How long without activity triggers an idle alert</p>
            </div>
            <div className="space-y-2">
              <Label>Expected Hours Per Day</Label>
              <Input type="number" value={currentHours} onChange={(e) => setExpectedHours(e.target.value)} min={1} max={24} step={0.5} />
              <p className="text-xs text-muted-foreground">Target daily hours for "full day" status</p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label className="flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" /> Working Window Start</Label>
              <div className="flex gap-2 items-center">
                <Input type="time" value={currentShiftStart} onChange={(e) => setShiftStart(e.target.value)} />
                <span className="text-sm text-muted-foreground whitespace-nowrap">{formatTime12h(currentShiftStart)}</span>
              </div>
              <p className="text-xs text-muted-foreground">Earliest time employees can start working</p>
            </div>
            <div className="space-y-2">
              <Label className="flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" /> Working Window End</Label>
              <div className="flex gap-2 items-center">
                <Input type="time" value={currentShiftEnd} onChange={(e) => setShiftEnd(e.target.value)} />
                <span className="text-sm text-muted-foreground whitespace-nowrap">{formatTime12h(currentShiftEnd)}</span>
              </div>
              <p className="text-xs text-muted-foreground">Latest time employees can work until</p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label className="flex items-center gap-1.5"><Camera className="h-3.5 w-3.5" /> Screenshot Interval (minutes)</Label>
              <Input type="number" value={currentScreenshotInterval} onChange={(e) => setScreenshotInterval(e.target.value)} min={1} max={60} />
              <p className="text-xs text-muted-foreground">
                How often the agent captures the screen while employees are actively working. Changes propagate to agents on their next refresh (within ~15 min).
              </p>
            </div>
            <div className="space-y-2">
              <Label className="flex items-center gap-1.5"><Camera className="h-3.5 w-3.5" /> Randomize timing</Label>
              <div className="flex items-center gap-3 pt-1">
                <Switch
                  checked={currentScreenshotRandom}
                  onCheckedChange={(v) => setScreenshotRandom(v)}
                />
                <span className="text-sm text-muted-foreground">
                  {currentScreenshotRandom ? "On — captures jitter ±50%" : "Off — fixed interval"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                When on, each capture fires at a random time within ±50% of the interval, so employees can't anticipate when a screenshot is coming. Same average rate as fixed mode.
              </p>
            </div>
          </div>
          <Button onClick={handleSaveGeneral} disabled={updateSetting.isPending}>
            <Save className="mr-2 h-4 w-4" /> Save Settings
          </Button>
        </CardContent>
      </Card>

      {/* Break Management */}
      <div id="settings-break-management" className="scroll-mt-14">
        <BreakManagement />
      </div>

      {/* Shift Management */}
      <div id="settings-shift-management" className="scroll-mt-14">
        <ShiftManagement />
      </div>

      {/* Tracking Window (early/late grace + overtime extension chunk) */}
      <div id="settings-tracking-window" className="scroll-mt-14">
        <TrackingWindowManagement />
      </div>

      {/* Agent Updates */}
      <div id="settings-agent-updates" className="scroll-mt-14">
        <AgentUpdateManagement />
      </div>

      {/* Agent API Configuration */}
      <Card id="settings-agent-api-key" className="scroll-mt-14 border-0 shadow-sm">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Shield className="h-5 w-5" /> Agent API Key
          </CardTitle>
          <CardDescription>Used during agent setup on employee machines</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Input value={showApiKey ? (data?.agent_api_key ?? "") : "••••••••••••••••••••••••••••••••"} readOnly className="font-mono text-xs pr-10" />
              <Button variant="ghost" size="icon" className="absolute right-0 top-0 h-full" onClick={() => setShowApiKey(!showApiKey)}>
                {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
            </div>
            <Button variant="outline" size="icon" onClick={() => copyToClipboard(data?.agent_api_key ?? "", "API Key")}><Copy className="h-4 w-4" /></Button>
          </div>
        </CardContent>
      </Card>

      {/* Company Profile (name + logo) */}
      <div id="settings-company-profile" className="scroll-mt-14">
        <CompanyProfileManagement />
      </div>

      {/* Leave Types */}
      <div id="settings-leave-types" className="scroll-mt-14">
        <LeaveTypesSettings />
      </div>

      {/* Holiday Management */}
      <div id="settings-holidays" className="scroll-mt-14">
        <HolidayManagement />
      </div>

      {/* In-app notifications + email preferences */}
      <div id="settings-notifications" className="scroll-mt-14">
        <NotificationSettings />
      </div>

    </div>
  );
}

const WEEKDAYS: { code: string; label: string }[] = [
  { code: "mon", label: "Mon" },
  { code: "tue", label: "Tue" },
  { code: "wed", label: "Wed" },
  { code: "thu", label: "Thu" },
  { code: "fri", label: "Fri" },
  { code: "sat", label: "Sat" },
  { code: "sun", label: "Sun" },
];
const DEFAULT_WORKING_DAYS = ["mon", "tue", "wed", "thu", "fri"];

function WeekdayPicker({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const selected = new Set(value);
  const toggle = (code: string) => {
    const next = new Set(selected);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    onChange(WEEKDAYS.filter((d) => next.has(d.code)).map((d) => d.code));
  };
  return (
    <div className="flex flex-wrap gap-1.5">
      {WEEKDAYS.map((d) => (
        <Button
          key={d.code}
          type="button"
          size="sm"
          variant={selected.has(d.code) ? "default" : "outline"}
          className="h-8 px-3"
          onClick={() => toggle(d.code)}
        >
          {d.label}
        </Button>
      ))}
    </div>
  );
}

function ShiftManagement() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("18:00");
  const [workingDays, setWorkingDays] = useState<string[]>(DEFAULT_WORKING_DAYS);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editStart, setEditStart] = useState("");
  const [editEnd, setEditEnd] = useState("");
  const [editWorkingDays, setEditWorkingDays] = useState<string[]>(DEFAULT_WORKING_DAYS);

  const formatTime12h = (time24: string) => {
    const [h, m] = time24.split(":").map(Number);
    const period = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 || 12;
    return `${h12}:${String(m).padStart(2, "0")} ${period}`;
  };

  const { data: shifts, isLoading } = useQuery({
    queryKey: ["shifts_admin"],
    queryFn: async () => {
      const { data, error } = await supabase.from("shifts").select("*").eq("company_id", companyId).order("created_at");
      if (error) throw error;
      return data;
    },
  });

  const addShift = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("shifts").insert({
        name: name.trim(),
        start_time: startTime,
        end_time: endTime,
        is_active: true,
        company_id: companyId,
        working_days: workingDays.length ? workingDays : DEFAULT_WORKING_DAYS,
      } as any);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shifts_admin"] });
      queryClient.invalidateQueries({ queryKey: ["shifts"] });
      setName("");
      setStartTime("09:00");
      setEndTime("18:00");
      setWorkingDays(DEFAULT_WORKING_DAYS);
      toast({ title: "Shift added" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteShift = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("shifts").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shifts_admin"] });
      queryClient.invalidateQueries({ queryKey: ["shifts"] });
      toast({ title: "Shift removed" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const updateShift = useMutation({
    mutationFn: async () => {
      if (!editingId) return;
      const { error } = await supabase.from("shifts").update({
        name: editName.trim(),
        start_time: editStart,
        end_time: editEnd,
        working_days: editWorkingDays.length ? editWorkingDays : DEFAULT_WORKING_DAYS,
      } as any).eq("id", editingId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shifts_admin"] });
      queryClient.invalidateQueries({ queryKey: ["shifts"] });
      setEditingId(null);
      toast({ title: "Shift updated" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const startEdit = (s: any) => {
    setEditingId(s.id);
    setEditName(s.name);
    setEditStart(s.start_time);
    setEditEnd(s.end_time);
    setEditWorkingDays(s.working_days?.length ? s.working_days : DEFAULT_WORKING_DAYS);
  };

  return (
    <Card className="border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Clock className="h-5 w-5" /> Shift Management
        </CardTitle>
        <CardDescription>Define work shifts and assign them to employees</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Existing shifts */}
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading...</p>
        ) : shifts?.length ? (
          <div className="space-y-2">
            {shifts.map((s) => (
              editingId === s.id ? (
                <div key={s.id} className="p-3 rounded-lg bg-muted/50 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <Input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Shift Name" />
                    <div className="flex gap-2 items-center">
                      <Input type="time" value={editStart} onChange={(e) => setEditStart(e.target.value)} />
                      <span className="text-xs text-muted-foreground whitespace-nowrap">{formatTime12h(editStart)}</span>
                    </div>
                    <div className="flex gap-2 items-center">
                      <Input type="time" value={editEnd} onChange={(e) => setEditEnd(e.target.value)} />
                      <span className="text-xs text-muted-foreground whitespace-nowrap">{formatTime12h(editEnd)}</span>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Working Days</Label>
                    <WeekdayPicker value={editWorkingDays} onChange={setEditWorkingDays} />
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => updateShift.mutate()} disabled={!editName.trim() || updateShift.isPending}>
                      <Save className="mr-1 h-3 w-3" /> Save
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setEditingId(null)}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <div key={s.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                  <div>
                    <p className="font-medium text-sm">{s.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatTime12h(s.start_time)} → {formatTime12h(s.end_time)}
                      {s.working_days?.length ? (
                        <>
                          <span className="mx-1.5">·</span>
                          {WEEKDAYS.filter((d) => s.working_days.includes(d.code)).map((d) => d.label).join(", ")}
                        </>
                      ) : null}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => startEdit(s)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-destructive"
                      onClick={() => deleteShift.mutate(s.id)}
                      disabled={deleteShift.isPending}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No shifts configured yet. Add shifts below and assign them to employees.</p>
        )}

        {/* Add new shift */}
        <div className="border-t pt-4 space-y-3">
          <p className="text-sm font-medium">Add New Shift</p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Shift Name</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Morning Shift"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Start Time</Label>
              <div className="flex gap-2 items-center">
                <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
                <span className="text-xs text-muted-foreground whitespace-nowrap">{formatTime12h(startTime)}</span>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">End Time</Label>
              <div className="flex gap-2 items-center">
                <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
                <span className="text-xs text-muted-foreground whitespace-nowrap">{formatTime12h(endTime)}</span>
              </div>
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Working Days</Label>
            <WeekdayPicker value={workingDays} onChange={setWorkingDays} />
            <p className="text-xs text-muted-foreground">
              Agents stay dormant on non-working days — no heartbeats, no monitoring.
            </p>
          </div>
          <Button
            onClick={() => addShift.mutate()}
            disabled={!name.trim() || addShift.isPending}
          >
            <Plus className="mr-2 h-4 w-4" /> Add Shift
          </Button>
          <p className="text-xs text-muted-foreground">
            After creating shifts, assign them to employees from the Employees page.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function CompanyProfileManagement() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  // Sentinel-state pattern used throughout this file: a local value of "" /
  // undefined means "untouched, fall back to the server value".
  const [name, setName] = useState("");
  const [logoUrl, setLogoUrl] = useState<string | null | undefined>(undefined);
  const [uploading, setUploading] = useState(false);

  const { data: company, isLoading } = useQuery({
    queryKey: ["company_profile", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("companies")
        .select("name, logo_url")
        .eq("id", companyId)
        .single();
      if (error) throw error;
      return data as { name: string; logo_url: string | null };
    },
  });

  const currentName = name !== "" ? name : (company?.name ?? "");
  const currentLogo = logoUrl !== undefined ? logoUrl : (company?.logo_url ?? null);

  const handleLogoFile = async (file: File) => {
    if (!companyId) return;
    setUploading(true);
    try {
      const ext = (file.name.split(".").pop() || "png").toLowerCase();
      // Keyed under the company prefix so storage RLS scopes the write.
      const path = `${companyId}/logo-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("company-logos")
        .upload(path, file, { upsert: true, contentType: file.type });
      if (upErr) throw upErr;
      const { data: pub } = supabase.storage.from("company-logos").getPublicUrl(path);
      setLogoUrl(pub.publicUrl);
      toast({ title: "Logo uploaded", description: "Click Save to apply it." });
    } catch (err: any) {
      toast({ title: "Upload failed", description: err.message, variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const trimmed = currentName.trim();
      if (!trimmed) throw new Error("Company name cannot be empty");
      const { error } = await supabase
        .from("companies")
        .update({ name: trimmed, logo_url: currentLogo } as any)
        .eq("id", companyId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["company_profile"] });
      toast({ title: "Company profile saved" });
      setName("");
      setLogoUrl(undefined);
    },
    onError: (err: any) =>
      toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  if (isLoading) {
    return (
      <Card className="border-primary/30 shadow-sm dark:border-0">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Building2 className="h-5 w-5" /> Company Profile
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">Loading...</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Building2 className="h-5 w-5" /> Company Profile
        </CardTitle>
        <CardDescription>
          Your company name and logo. Used to brand the employee, HR, and admin portals.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-1 max-w-md">
          <Label className="text-xs">Company name</Label>
          <Input
            value={currentName}
            onChange={(e) => setName(e.target.value)}
            placeholder="Acme Inc."
          />
        </div>

        <div className="space-y-2">
          <Label className="text-xs">Logo</Label>
          <div className="flex items-center gap-4">
            <div className="h-16 w-16 rounded-md border bg-muted/50 flex items-center justify-center overflow-hidden shrink-0">
              {currentLogo ? (
                <img src={currentLogo} alt="Company logo" className="h-full w-full object-contain" />
              ) : (
                <Building2 className="h-6 w-6 text-muted-foreground" />
              )}
            </div>
            <div className="flex flex-col gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleLogoFile(f);
                  e.target.value = "";
                }}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload className="mr-2 h-4 w-4" /> {uploading ? "Uploading..." : "Upload logo"}
                </Button>
                {currentLogo && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setLogoUrl(null)}>
                    <Trash2 className="mr-2 h-4 w-4" /> Remove
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                PNG, JPG, WebP or SVG. Max 2&nbsp;MB. A square logo works best.
              </p>
            </div>
          </div>
        </div>

        <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending || uploading}>
          <Save className="mr-2 h-4 w-4" /> Save Company Profile
        </Button>
      </CardContent>
    </Card>
  );
}

function TrackingWindowManagement() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  const [earlyGrace, setEarlyGrace] = useState<string>("");
  const [lateGrace, setLateGrace] = useState<string>("");
  const [overtimeChunk, setOvertimeChunk] = useState<string>("");

  // Pull the company's current grace settings + one example shift to drive
  // the live preview. Falling back to 12:00-20:00 if no shift exists yet
  // keeps the preview meaningful even on a fresh tenant.
  const { data: company, isLoading } = useQuery({
    queryKey: ["company_tracking_window", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("companies")
        .select("shift_early_grace_minutes, shift_late_grace_minutes, shift_overtime_extension_minutes")
        .eq("id", companyId)
        .single();
      if (error) throw error;
      return data as {
        shift_early_grace_minutes: number;
        shift_late_grace_minutes: number;
        shift_overtime_extension_minutes: number;
      };
    },
  });

  const { data: sampleShift } = useQuery({
    queryKey: ["sample_shift_for_preview", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase
        .from("shifts")
        .select("name, start_time, end_time")
        .eq("company_id", companyId)
        .eq("is_active", true)
        .limit(1)
        .maybeSingle();
      return data as { name: string; start_time: string; end_time: string } | null;
    },
  });

  const currentEarly = earlyGrace !== "" ? earlyGrace : String(company?.shift_early_grace_minutes ?? 30);
  const currentLate = lateGrace !== "" ? lateGrace : String(company?.shift_late_grace_minutes ?? 60);
  const currentOvertime = overtimeChunk !== "" ? overtimeChunk : String(company?.shift_overtime_extension_minutes ?? 60);

  const updateMutation = useMutation({
    mutationFn: async () => {
      const early = Math.max(0, Math.min(180, Number(currentEarly) || 0));
      const late = Math.max(0, Math.min(180, Number(currentLate) || 0));
      const ot = Math.max(15, Math.min(240, Number(currentOvertime) || 60));
      const { error } = await supabase
        .from("companies")
        .update({
          shift_early_grace_minutes: early,
          shift_late_grace_minutes: late,
          shift_overtime_extension_minutes: ot,
        } as any)
        .eq("id", companyId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["company_tracking_window"] });
      toast({ title: "Tracking window saved" });
      setEarlyGrace("");
      setLateGrace("");
      setOvertimeChunk("");
    },
    onError: (err: any) =>
      toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  // ── Live preview math ──────────────────────────────────────────────────
  // Subtract/add the grace from the shift bounds and render as 12-h time.
  // Uses ISO date arithmetic via Date so wrap-around stays correct for
  // night shifts (e.g. 22:00 - 30 min → 21:30 the prior calendar day).
  const previewShift = sampleShift ?? { name: "Day Shift", start_time: "12:00", end_time: "20:00" };
  const earlyN = Number(currentEarly) || 0;
  const lateN = Number(currentLate) || 0;
  const otN = Number(currentOvertime) || 60;

  const shiftLabel = (() => {
    try {
      const startParts = previewShift.start_time.split(":").map(Number);
      const endParts = previewShift.end_time.split(":").map(Number);
      const base = new Date(2000, 0, 1, startParts[0], startParts[1]);
      const start = new Date(base.getTime() - earlyN * 60000);
      // For night shifts (end < start), the end time rolls to next day.
      const endDay = endParts[0] < startParts[0] ? 2 : 1;
      const end = new Date(2000, 0, endDay, endParts[0], endParts[1] + lateN);
      const fmt = (d: Date) =>
        d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: true });
      return { start: fmt(start), end: fmt(end) };
    } catch {
      return { start: "—", end: "—" };
    }
  })();

  if (isLoading) {
    return (
      <Card className="border-primary/30 shadow-sm dark:border-0">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Clock className="h-5 w-5" /> Tracking Window
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">Loading...</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Clock className="h-5 w-5" /> Tracking Window
        </CardTitle>
        <CardDescription>
          How far before and after the shift agents stay active. Outside this window
          they stay dormant — no screenshots, no activity logging.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1">
            <Label className="text-xs">Early grace (minutes)</Label>
            <Input
              type="number"
              min={0}
              max={180}
              value={currentEarly}
              onChange={(e) => setEarlyGrace(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              How many minutes before shift_start the agent starts tracking.
            </p>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Late grace (minutes)</Label>
            <Input
              type="number"
              min={0}
              max={180}
              value={currentLate}
              onChange={(e) => setLateGrace(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              How many minutes after shift_end before tracking stops.
            </p>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Overtime extension (minutes)</Label>
            <Input
              type="number"
              min={15}
              max={240}
              value={currentOvertime}
              onChange={(e) => setOvertimeChunk(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Length of each "Extend" click on the late-grace popup. Capped at 4×/day.
            </p>
          </div>
        </div>

        {/* Live preview */}
        <div className="p-3 rounded-md bg-muted/50 text-xs space-y-1">
          <p className="font-semibold text-foreground">Preview</p>
          <p className="text-muted-foreground">
            For a <span className="text-foreground font-medium">{previewShift.name}</span> shift
            ({previewShift.start_time}–{previewShift.end_time}), the agent will track from{" "}
            <span className="text-foreground font-medium">{shiftLabel.start}</span> to{" "}
            <span className="text-foreground font-medium">{shiftLabel.end}</span>.
          </p>
          <p className="text-muted-foreground">
            Employees can extend by {otN} min up to 4× per day
            (max +{otN * 4} min of overtime).
          </p>
        </div>

        <Button onClick={() => updateMutation.mutate()} disabled={updateMutation.isPending}>
          <Save className="mr-2 h-4 w-4" /> Save Tracking Window
        </Button>
      </CardContent>
    </Card>
  );
}

function AgentUpdateManagement() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  const [minSupported, setMinSupported] = useState("");

  // Lives on `companies` (not app_settings) so it's scoped per-tenant by
  // primary-key — each company's "Apply stable" only ever touches its own row.
  const companyMinVersion = useQuery({
    queryKey: ["company_min_agent_version", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("companies")
        .select("min_supported_agent_version")
        .eq("id", companyId)
        .single();
      if (error) throw error;
      return data as { min_supported_agent_version: string | null };
    },
  });

  const currentMin = minSupported || companyMinVersion.data?.min_supported_agent_version || "";

  // Latest version + release notes are published by superadmin (singleton
  // agent_release row). Company admins read-only, can only bump their
  // min_supported when they're ready to roll their employees forward.
  const release = useQuery({
    queryKey: ["agent_release_view"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("agent_release" as any)
        .select("latest_version, release_notes, released_at")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return data as { latest_version: string | null; release_notes: string | null; released_at: string | null } | null;
    },
  });

  const latestVersion = release.data?.latest_version ?? "";
  const releaseNotes = release.data?.release_notes ?? "";
  const isUpToDate = !!latestVersion && currentMin.trim() === latestVersion.trim();

  const updateMinVersion = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("companies")
        .update({ min_supported_agent_version: currentMin.trim() } as any)
        .eq("id", companyId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["company_min_agent_version"] });
      setMinSupported("");
    },
  });

  const handleSave = async () => {
    try {
      await updateMinVersion.mutateAsync();
      toast({ title: "Minimum version saved" });
    } catch {
      toast({ title: "Error saving", variant: "destructive" });
    }
  };

  const applyLatest = () => {
    if (latestVersion) setMinSupported(latestVersion);
  };

  return (
    <Card className="border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Download className="h-5 w-5" /> Agent Updates
        </CardTitle>
        <CardDescription>
          A newer agent is published by the platform team. Roll it out to your employees by bumping the minimum supported version below. They'll see a blocking update modal on their next config refresh.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <Label className="text-xs">Latest available version</Label>
            <Input value={latestVersion || "—"} disabled />
            <p className="text-xs text-muted-foreground">
              Published by the platform team. {release.data?.released_at ? `Released ${new Date(release.data.released_at).toLocaleDateString()}.` : ""}
            </p>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Minimum supported version</Label>
            <div className="flex gap-2">
              <Input
                value={currentMin}
                onChange={(e) => setMinSupported(e.target.value)}
                placeholder="e.g. 1.0.1"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={applyLatest}
                disabled={!latestVersion || isUpToDate}
                title="Set to latest available version"
              >
                Apply stable
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Agents below this trigger a blocking update modal within ~5 min.
            </p>
          </div>
        </div>

        {releaseNotes ? (
          <div className="p-3 rounded-md bg-muted/50 space-y-1">
            <p className="text-xs font-semibold text-foreground">Release notes for {latestVersion}</p>
            <pre className="text-xs text-muted-foreground whitespace-pre-wrap font-sans">{releaseNotes}</pre>
          </div>
        ) : null}

        <Button
          onClick={handleSave}
          disabled={updateMinVersion.isPending || !currentMin.trim()}
        >
          <Save className="mr-2 h-4 w-4" /> Save Minimum Version
        </Button>

        <div className="mt-4 p-3 rounded-md bg-muted/50 text-xs text-muted-foreground">
          <p className="font-semibold text-foreground mb-1">How rollout works for your company</p>
          <ol className="list-decimal list-inside space-y-1">
            <li>The platform team publishes a new agent version (see Latest available above).</li>
            <li>Nothing happens to your employees yet — they keep running their current version.</li>
            <li>When you're ready, set <strong>Minimum supported version</strong> to the new version and save.</li>
            <li>Within ~5 minutes, every employee below that version gets a blocking modal and clicks Update Now.</li>
            <li>Total downtime per employee: ~30 seconds.</li>
          </ol>
        </div>
      </CardContent>
    </Card>
  );
}

function HolidayManagement() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  const [holidayDate, setHolidayDate] = useState("");
  const [holidayName, setHolidayName] = useState("");

  const formatHolidayDate = (iso: string) =>
    new Date(iso + "T00:00:00").toLocaleDateString(undefined, {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
    });

  const { data: holidays, isLoading } = useQuery({
    queryKey: ["company_holidays", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const today = new Date().toISOString().slice(0, 10);
      const { data, error } = await supabase
        .from("company_holidays")
        .select("*")
        .eq("company_id", companyId)
        .gte("holiday_date", today)
        .order("holiday_date");
      if (error) throw error;
      return data;
    },
  });

  const addHoliday = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("company_holidays").insert({
        company_id: companyId,
        holiday_date: holidayDate,
        name: holidayName.trim(),
      } as any);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["company_holidays"] });
      setHolidayDate("");
      setHolidayName("");
      toast({ title: "Holiday added" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteHoliday = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("company_holidays").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["company_holidays"] });
      toast({ title: "Holiday removed" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  return (
    <Card className="border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <CalendarDays className="h-5 w-5" /> Holidays
        </CardTitle>
        <CardDescription>
          Agents stay dormant on these dates — no heartbeats, no monitoring, no screenshots.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Existing holidays */}
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading...</p>
        ) : holidays?.length ? (
          <div className="space-y-2">
            {holidays.map((h) => (
              <div key={h.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                <div>
                  <p className="font-medium text-sm">{h.name}</p>
                  <p className="text-xs text-muted-foreground">{formatHolidayDate(h.holiday_date)}</p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-destructive"
                  onClick={() => deleteHoliday.mutate(h.id)}
                  disabled={deleteHoliday.isPending}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No upcoming holidays configured.</p>
        )}

        {/* Add new holiday */}
        <div className="border-t pt-4 space-y-3">
          <p className="text-sm font-medium">Add Holiday</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Date</Label>
              <Input
                type="date"
                value={holidayDate}
                onChange={(e) => setHolidayDate(e.target.value)}
                min={new Date().toISOString().slice(0, 10)}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Name</Label>
              <Input
                value={holidayName}
                onChange={(e) => setHolidayName(e.target.value)}
                placeholder="e.g., Diwali"
              />
            </div>
          </div>
          <Button
            onClick={() => addHoliday.mutate()}
            disabled={!holidayDate || !holidayName.trim() || addHoliday.isPending}
          >
            <Plus className="mr-2 h-4 w-4" /> Add Holiday
          </Button>
          <p className="text-xs text-muted-foreground">
            Holidays apply company-wide. Agents pick up changes within ~1 hour.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function NotificationSettings() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();

  // Same query key the NotificationBell reads, so flipping a toggle here
  // updates the bell's behavior on the next render without a reload.
  const { data: prefs, isLoading } = useQuery({
    queryKey: ["company_notif_prefs", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      // Columns postdate the last `supabase gen types` run — cast the table.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await supabase
        .from("companies" as any)
        .select("notify_break_alerts, notify_request_alerts, email_daily_report, email_monthly_payroll_csv")
        .eq("id", companyId)
        .single();
      if (error) throw error;
      return data as unknown as {
        notify_break_alerts: boolean | null;
        notify_request_alerts: boolean | null;
        email_daily_report: boolean | null;
        email_monthly_payroll_csv: boolean | null;
      };
    },
  });

  const update = useMutation({
    mutationFn: async (patch: Record<string, boolean>) => {
      const { error } = await supabase
        .from("companies")
        .update(patch as any)
        .eq("id", companyId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["company_notif_prefs"] });
      toast({ title: "Notification preferences saved" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  // null/undefined (pre-migration rows) fall back to the column defaults so
  // the switches reflect actual behavior: in-app ON, daily email OFF.
  const breakAlerts = prefs?.notify_break_alerts !== false;
  const requestAlerts = prefs?.notify_request_alerts !== false;
  const dailyReport = prefs?.email_daily_report === true;
  const monthlyPayrollCsv = prefs?.email_monthly_payroll_csv === true;

  const Row = ({ title, description, checked, field }: {
    title: string;
    description: string;
    checked: boolean;
    field: string;
  }) => (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
      </div>
      <Switch
        checked={checked}
        disabled={isLoading || update.isPending}
        onCheckedChange={(v) => update.mutate({ [field]: v })}
      />
    </div>
  );

  return (
    <Card className="border-0 shadow-sm">
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Bell className="h-5 w-5" /> Notifications & Email
        </CardTitle>
        <CardDescription>
          Choose what shows up in the notification bell and what gets emailed to you
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Bell className="h-3.5 w-3.5" /> In-app
          </p>
          <div className="divide-y">
            <Row
              title="Break allowance alerts"
              description="Show employees whose total break time today exceeded the daily allowance."
              checked={breakAlerts}
              field="notify_break_alerts"
            />
            <Row
              title="Leave & regularization requests"
              description="Show pending leave and attendance-correction requests awaiting review."
              checked={requestAlerts}
              field="notify_request_alerts"
            />
          </div>
        </div>

        <div className="border-t pt-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Mail className="h-3.5 w-3.5" /> Email
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Sent to every admin's account email address.
          </p>
          <div className="divide-y">
            <Row
              title="Daily report after shift"
              description="Email a summary of the day's attendance and hours once the shift ends."
              checked={dailyReport}
              field="email_daily_report"
            />
            <Row
              title="Monthly payroll CSV"
              description="Email a payroll-ready CSV (days worked, hours, leaves per employee) at the end of each month."
              checked={monthlyPayrollCsv}
              field="email_monthly_payroll_csv"
            />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function BreakManagement() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  const { settings, updateSetting } = useSettings();
  const [name, setName] = useState("");
  const [allowance, setAllowance] = useState("");

  const currentAllowance = allowance || settings.data?.daily_break_allowance_minutes || "75";

  const { data: breakTypes, isLoading } = useQuery({
    queryKey: ["break_types_admin"],
    queryFn: async () => {
      const { data, error } = await supabase.from("break_types").select("*").eq("company_id", companyId).order("created_at");
      if (error) throw error;
      return data;
    },
  });

  const addBreak = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("break_types").insert({
        name: name.trim(),
        is_active: true,
        company_id: companyId,
      } as any);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["break_types_admin"] });
      queryClient.invalidateQueries({ queryKey: ["break_types"] });
      setName("");
      toast({ title: "Break label added" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteBreak = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("break_types").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["break_types_admin"] });
      queryClient.invalidateQueries({ queryKey: ["break_types"] });
      toast({ title: "Break label removed" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const handleSaveAllowance = async () => {
    try {
      await updateSetting.mutateAsync({ key: "daily_break_allowance_minutes", value: currentAllowance });
      toast({ title: "Break allowance saved" });
    } catch {
      toast({ title: "Error saving allowance", variant: "destructive" });
    }
  };

  return (
    <Card className="border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <Coffee className="h-5 w-5" /> Break Management
        </CardTitle>
        <CardDescription>Define break labels and daily allowance for employees</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Daily allowance */}
        <div className="space-y-2">
          <Label>Daily Break Allowance (minutes)</Label>
          <div className="flex gap-2 items-center">
            <Input
              type="number"
              value={currentAllowance}
              onChange={(e) => setAllowance(e.target.value)}
              min={0}
              max={480}
              className="w-32"
            />
            <span className="text-sm text-muted-foreground">
              = {Math.floor(Number(currentAllowance) / 60)}h {Number(currentAllowance) % 60}m
            </span>
            <Button size="sm" onClick={handleSaveAllowance} disabled={updateSetting.isPending}>
              <Save className="mr-1 h-3 w-3" /> Save
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Total break time allowed per day for each employee</p>
        </div>

        {/* Existing break labels */}
        <div className="border-t pt-4">
          <p className="text-sm font-medium mb-2">Break Labels</p>
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading...</p>
          ) : breakTypes?.length ? (
            <div className="space-y-2">
              {breakTypes.map((bt) => (
                <div key={bt.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                  <p className="font-medium text-sm">{bt.name}</p>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-destructive"
                    onClick={() => deleteBreak.mutate(bt.id)}
                    disabled={deleteBreak.isPending}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No break labels configured yet.</p>
          )}
        </div>

        {/* Add new break label */}
        <div className="border-t pt-4 space-y-3">
          <p className="text-sm font-medium">Add Break Label</p>
          <div className="flex gap-2">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Tea Break 1, Lunch Break..."
              className="flex-1"
            />
            <Button
              onClick={() => addBreak.mutate()}
              disabled={!name.trim() || addBreak.isPending}
            >
              <Plus className="mr-2 h-4 w-4" /> Add
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Employees will choose from these labels when returning from a break. An "Other" option with free-text is always available.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
