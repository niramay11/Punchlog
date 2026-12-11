import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { superadminApi } from "@/lib/superadminApi";
import { SuperadminLayout } from "@/components/layout/SuperadminLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import { Download, Save, Info, RotateCcw, History, Copy, ShieldAlert } from "lucide-react";
import { format, formatDistanceToNow } from "date-fns";

type ReleaseHistoryRow = {
  id: string;
  version: string;
  download_url: string;
  release_notes: string | null;
  published_at: string;
  download_sha256: string | null;
};

function copyToClipboard(text: string, label: string) {
  navigator.clipboard.writeText(text);
  toast({ title: `${label} copied` });
}

export default function AgentRelease() {
  const qc = useQueryClient();
  const [version, setVersion] = useState("");
  const [url, setUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [sha256, setSha256] = useState("");

  const release = useQuery({
    queryKey: ["agent_release"],
    queryFn: () => superadminApi.getRelease(),
  });

  // Seed the form from the current release once it loads
  useEffect(() => {
    const r = release.data?.data;
    if (r) {
      setVersion(r.latest_version ?? "");
      setUrl(r.download_url ?? "");
      setNotes(r.release_notes ?? "");
      setSha256(r.download_sha256 ?? "");
    }
  }, [release.data]);

  const publish = useMutation({
    mutationFn: () =>
      superadminApi.publishRelease({
        latest_version: version.trim(),
        download_url: url.trim(),
        release_notes: notes.trim() || undefined,
        download_sha256: sha256.trim() || undefined,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["agent_release"] });
      qc.invalidateQueries({ queryKey: ["agent_release_history"] });
      toast({ title: "Release published" });
    },
    onError: (err: any) =>
      toast({ title: "Publish failed", description: err.message, variant: "destructive" }),
  });

  const history = useQuery({
    queryKey: ["agent_release_history"],
    queryFn: () => superadminApi.listReleases({ limit: 50 }),
  });

  const rollback = useMutation({
    mutationFn: (row: ReleaseHistoryRow) =>
      superadminApi.publishRelease({
        latest_version: row.version,
        download_url: row.download_url,
        release_notes: row.release_notes ?? undefined,
        download_sha256: row.download_sha256 ?? undefined,
      }),
    onSuccess: (_data, row) => {
      qc.invalidateQueries({ queryKey: ["agent_release"] });
      qc.invalidateQueries({ queryKey: ["agent_release_history"] });
      toast({ title: `Rolled back to ${row.version}` });
    },
    onError: (err: any) =>
      toast({ title: "Rollback failed", description: err.message, variant: "destructive" }),
  });

  const current = release.data?.data;
  const semverOk = /^\d+\.\d+\.\d+$/.test(version.trim());
  const urlOk = /^https?:\/\/.+/.test(url.trim());
  const sha256Ok = !sha256.trim() || /^[0-9a-fA-F]{64}$/.test(sha256.trim());

  return (
    <SuperadminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            Agent Release
          </h1>
          <p className="text-muted-foreground mt-1">
            Publish a new agent binary. All connected agents will detect the new version within ~5 minutes of publish; each company admin decides when to enforce it on their employees.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-6 items-start">
        {/* Left column: publish form + rollout explainer */}
        <div className="space-y-6">
        <Card className="border-0 shadow-sm">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Download className="h-5 w-5" /> Publish a new release
            </CardTitle>
            <CardDescription>
              Fields are pre-filled with the current live release. Edit and Save to publish a new one.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label className="text-xs">Latest version (semver)</Label>
                <Input
                  value={version}
                  onChange={(e) => setVersion(e.target.value)}
                  placeholder="e.g. 1.0.1"
                  disabled={release.isLoading || publish.isPending}
                />
                {version.trim() && !semverOk ? (
                  <p className="text-xs text-destructive">Must be in <code>X.Y.Z</code> format.</p>
                ) : null}
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Released at</Label>
                <Input
                  value={current?.released_at ? format(new Date(current.released_at), "PPpp") : "—"}
                  disabled
                />
                <p className="text-xs text-muted-foreground">Auto-updated on publish.</p>
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Download URL (direct .exe link)</Label>
              <Input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://pub-xxxxx.r2.dev/TimeTrackAgent.exe"
                disabled={release.isLoading || publish.isPending}
              />
              {url.trim() && !urlOk ? (
                <p className="text-xs text-destructive">Must start with http:// or https://</p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Must serve the raw <code>TimeTrackAgent.exe</code> with no preview/warning page. Test in incognito before publishing.
                </p>
              )}
            </div>

            <div className="space-y-1">
              <Label className="text-xs flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5" /> SHA-256 (optional, printed by build.py)
              </Label>
              <Input
                value={sha256}
                onChange={(e) => setSha256(e.target.value)}
                placeholder="64-character hex digest of TimeTrackAgent.exe"
                className="font-mono text-xs"
                disabled={release.isLoading || publish.isPending}
              />
              {sha256.trim() && !sha256Ok ? (
                <p className="text-xs text-destructive">Must be a 64-character hex string.</p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  The agent binary isn't code-signed yet, so companies whose IT locks down execution
                  via Application Control (WDAC/AppLocker) can only allow-list it by hash. Share this
                  value with their security team <strong>before</strong> they roll the update out —
                  otherwise employees' updates get silently blocked and roll back on their own. See{" "}
                  <code>agent/APPLICATION_CONTROL_UPDATE_FAILURES.md</code>.
                </p>
              )}
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Release notes (plain text)</Label>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={6}
                placeholder={"e.g.\n- Fixed night-shift cut-off at midnight\n- Random screenshot timing (anti-gaming)\n- Calendar gate: agent dormant on weekends & holidays"}
                disabled={release.isLoading || publish.isPending}
              />
              <p className="text-xs text-muted-foreground">
                Visible to all company admins on their Settings page. Employees never see this.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Button
                onClick={() => publish.mutate()}
                disabled={
                  publish.isPending ||
                  release.isLoading ||
                  !version.trim() ||
                  !url.trim() ||
                  !semverOk ||
                  !urlOk ||
                  !sha256Ok
                }
              >
                <Save className="mr-2 h-4 w-4" />
                {publish.isPending ? "Publishing…" : "Publish release"}
              </Button>
              {current?.released_at ? (
                <p className="text-xs text-muted-foreground">
                  Last published <span className="font-medium text-foreground">{current.latest_version}</span> on{" "}
                  {format(new Date(current.released_at), "PPp")}
                </p>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm bg-muted/40">
          <CardContent className="pt-6 space-y-2 text-sm text-muted-foreground">
            <div className="flex items-start gap-2">
              <Info className="h-4 w-4 mt-0.5 text-primary shrink-0" />
              <div className="space-y-2">
                <p className="font-medium text-foreground">How rollout works</p>
                <ol className="list-decimal list-inside space-y-1">
                  <li>You publish a release here (sets the global latest version + binary URL).</li>
                  <li>Every connected agent fetches the new info within ~5 min via its regular config refresh.</li>
                  <li>Agents don't update yet — they just know a newer version exists.</li>
                  <li>Each <strong>company admin</strong> sees the new version on their Settings page and chooses when to bump their <em>Minimum supported version</em> to it.</li>
                  <li>Once bumped, that company's agents pop a blocking modal and update on next refresh.</li>
                </ol>
                <p className="text-xs">Companies can stagger rollouts — Company A on the new version, Company B holding back until they've tested.</p>
              </div>
            </div>
          </CardContent>
        </Card>
        </div>

        {/* Right column: release history sidebar */}
        <Card className="border-0 shadow-sm">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <History className="h-5 w-5" /> Release history
            </CardTitle>
            <CardDescription>
              Click <strong>Roll back</strong> on a row to re-publish that older URL as the current live release. Every agent fetching config will see the rollback within ~5 min.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {history.isLoading ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : (history.data?.data ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">No release history yet.</p>
            ) : (
              <div className="space-y-2 max-h-[calc(100vh-280px)] overflow-y-auto pr-1">
                {(history.data?.data as ReleaseHistoryRow[]).map((row) => {
                  const isLive = row.version === current?.latest_version && row.download_url === current?.download_url;
                  return (
                    <div
                      key={row.id}
                      className={`space-y-2 p-3 rounded-lg ${
                        isLive ? "bg-primary/10 border border-primary/30" : "bg-muted/50"
                      }`}
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-sm">v{row.version}</span>
                        {isLive ? (
                          <span className="text-xs px-2 py-0.5 rounded bg-primary text-primary-foreground">
                            Currently live
                          </span>
                        ) : null}
                      </div>
                      <span className="block text-xs text-muted-foreground">
                        {formatDistanceToNow(new Date(row.published_at), { addSuffix: true })}
                        {" · "}
                        {format(new Date(row.published_at), "PPp")}
                      </span>
                      <p className="text-xs text-muted-foreground break-all">
                        {row.download_url}
                      </p>
                      {row.download_sha256 ? (
                        <div className="flex items-center gap-1.5">
                          <code className="min-w-0 truncate text-[11px] bg-muted px-1.5 py-0.5 rounded font-mono flex-1">
                            {row.download_sha256}
                          </code>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 shrink-0"
                            onClick={() => copyToClipboard(row.download_sha256!, "SHA-256")}
                          >
                            <Copy className="h-3 w-3" />
                          </Button>
                        </div>
                      ) : null}
                      {row.release_notes ? (
                        <pre className="text-xs text-muted-foreground whitespace-pre-wrap font-sans line-clamp-3">
                          {row.release_notes}
                        </pre>
                      ) : null}
                      {!isLive ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full"
                          onClick={() => {
                            if (window.confirm(
                              `Roll back to v${row.version}?\n\nThis re-publishes the older download URL as the current live release. Agents below your companies' min_supported will update to v${row.version} on next refresh.`
                            )) {
                              rollback.mutate(row);
                            }
                          }}
                          disabled={rollback.isPending}
                        >
                          <RotateCcw className="mr-1 h-3 w-3" /> Roll back
                        </Button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
        </div>
      </div>
    </SuperadminLayout>
  );
}
