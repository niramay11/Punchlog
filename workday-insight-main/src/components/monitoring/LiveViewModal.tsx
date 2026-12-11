import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Maximize2, Minimize2 } from "lucide-react";
import { callAdminApi } from "@/lib/adminApi";
import { useLiveViewStream } from "@/hooks/useLiveViewStream";

interface Props {
  userId: string;
  fullName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

// Fallback/liveness poll cadence — skipped entirely while websocket frames
// are fresh (see useLiveViewStream, shared with InlineLiveView).
const FRAME_POLL_MS = 750;
// Fallback only, used if start_live_view's response is ever missing
// expires_at — the real countdown is derived from the server's actual
// expires_at below, not this constant.
const SESSION_MAX_MS_FALLBACK = 5 * 60 * 1000;

/**
 * Expanded live view of one employee's screen. Transport (websocket frames +
 * R2 fallback arbitration) lives in useLiveViewStream — shared with the
 * Live Monitoring grid tile. See LIVE_SCREEN_VIEW_PLAN.md.
 */
export function LiveViewModal({ userId, fullName, open, onOpenChange }: Props) {
  const [hasFrame, setHasFrame] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // True once the session has been open a while with no frame AND the
  // server still reports it 'requested' (the agent acks to 'active' on its
  // first frame) — the honest message is then "agent isn't streaming", not
  // an eternal "Waiting for stream…".
  const [stalled, setStalled] = useState(false);
  const sessionStatusRef = useRef<string | null>(null);
  // Session this modal SUBSCRIBES to — follows rotations and other admins'
  // sessions via the poll below, exactly like the tile.
  const [watchSessionId, setWatchSessionId] = useState<string | null>(null);
  // Session this modal OWNS (start_live_view) — the only one it may stop.
  const ownedSessionIdRef = useRef<string | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const videoContainerRef = useRef<HTMLDivElement>(null);
  const { wsIsFresh, showFallbackFrame } = useLiveViewStream(open ? watchSessionId : null, imgRef);

  // Track fullscreen state from the browser itself (not just our own toggle)
  // so pressing Esc to leave fullscreen — the standard way — updates the
  // button icon correctly instead of leaving it stuck on "exit fullscreen".
  useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(document.fullscreenElement === videoContainerRef.current);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      videoContainerRef.current?.requestFullscreen();
    }
  };

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let stopTimer: ReturnType<typeof setTimeout> | null = null;
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    setHasFrame(false);
    setError(null);
    setStalled(false);
    sessionStatusRef.current = null;
    setWatchSessionId(null);
    imgRef.current?.removeAttribute("src");

    const stopOwnedSession = () => {
      const owned = ownedSessionIdRef.current;
      ownedSessionIdRef.current = null;
      if (!owned) return;
      callAdminApi("stop_live_view", { session_id: owned }).catch(() => {
        /* best-effort — the 5-minute server-side expiry is the backstop */
      });
    };

    (async () => {
      let res: { data?: { id?: string; expires_at?: string; reused?: boolean } } | undefined;
      try {
        res = await callAdminApi("start_live_view", { target_user_id: userId });
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
        return;
      }

      const sid = res?.data?.id ?? null;
      // A reused session belongs to this admin's OTHER viewer (the grid
      // tile, or a second tab) — watch it, but never stop it on close, or
      // that viewer's stream dies with this modal.
      ownedSessionIdRef.current = res?.data?.reused ? null : sid;
      if (!cancelled && sid) setWatchSessionId(sid);

      if (cancelled) {
        // Modal was closed while start_live_view was in flight — the effect
        // cleanup already ran and couldn't have known this session's id yet.
        stopOwnedSession();
        return;
      }

      pollTimer = setInterval(async () => {
        if (wsIsFresh()) return; // pushed frames flowing — nothing to poll for
        try {
          const frameRes = await callAdminApi("get_live_view_frame_url", { target_user_id: userId });
          // Follow session rotation (or another admin's session) so the WS
          // subscription doesn't stay pinned to a dead id.
          const activeSid = frameRes?.data?.session_id ?? null;
          if (!cancelled && activeSid) setWatchSessionId(activeSid);
          // 'requested' → the agent hasn't acked a first frame for this
          // session yet; 'active' → it has. Drives the stalled notice —
          // including clearing it if the agent acks late.
          if (frameRes?.data?.status) {
            sessionStatusRef.current = frameRes.data.status;
            if (frameRes.data.status === "active" && !cancelled) setStalled(false);
          }
          if (!cancelled && frameRes?.data?.url) showFallbackFrame(frameRes.data.url);
        } catch {
          // Transient — the agent may not have uploaded a frame yet right
          // after start. The 5-minute timeout below is the real backstop.
        }
      }, FRAME_POLL_MS);

      // If the agent never acks the session, say so instead of spinning on
      // "Waiting for stream…" forever. Checked once after a grace window
      // that comfortably covers the agent's ~4s session-discovery poll.
      stallTimer = setTimeout(() => {
        if (!cancelled && sessionStatusRef.current !== "active") setStalled(true);
      }, 15000);

      // Derive the countdown from the server's real expires_at rather than a
      // fixed 5-minute constant: if this call reused an already-open session
      // (this admin's own second tab), the session may already be partway
      // through its life, and a fresh local timer would outlive it.
      const expiresAtMs = res?.data?.expires_at ? new Date(res.data.expires_at).getTime() : null;
      const msRemaining = expiresAtMs ? Math.max(0, expiresAtMs - Date.now()) : SESSION_MAX_MS_FALLBACK;
      stopTimer = setTimeout(() => onOpenChange(false), msRemaining);
    })();

    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
      if (stopTimer) clearTimeout(stopTimer);
      if (stallTimer) clearTimeout(stallTimer);
      stopOwnedSession();
      if (document.fullscreenElement === videoContainerRef.current) {
        document.exitFullscreen();
      }
    };
    // wsIsFresh/showFallbackFrame are stable callbacks from the hook.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, userId, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-6xl w-[90vw]">
        <DialogHeader>
          <DialogTitle>Live view — {fullName}</DialogTitle>
        </DialogHeader>
        <div
          ref={videoContainerRef}
          className="relative aspect-video w-full max-h-[80vh] bg-muted rounded-md flex items-center justify-center overflow-hidden"
        >
          {error ? (
            <p className="text-2xl font-semibold text-white px-4 text-center">{error}</p>
          ) : (
            <>
              {/* Uncontrolled img — src written imperatively by
                  useLiveViewStream; a src prop would fight it. */}
              <img
                ref={imgRef}
                alt={`${fullName}'s screen`}
                onLoad={() => setHasFrame(true)}
                onError={() => setHasFrame(false)}
                className={`w-full h-full object-contain ${hasFrame ? "" : "invisible"}`}
              />
              {!hasFrame && (
                <p className="absolute text-sm text-muted-foreground">Waiting for stream…</p>
              )}
              {/* Overlays even when a frame IS painted: with no agent ack,
                  any visible frame may be a stale R2 leftover from an older
                  session — exactly the failure this banner exists to name. */}
              {stalled && (
                <div className="absolute inset-x-0 top-0 bg-destructive/85 text-destructive-foreground text-xs px-3 py-1.5 text-center">
                  Agent hasn't confirmed streaming for this session — anything shown may be an old
                  frame. Pull the Live view log from Agent Diagnostics to see why.
                </div>
              )}
            </>
          )}

          {!error && (
            <Button
              variant="secondary"
              size="icon"
              className="absolute top-2 right-2 h-8 w-8"
              onClick={toggleFullscreen}
              title={isFullscreen ? "Exit full screen" : "Full screen"}
            >
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
