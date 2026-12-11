import { useEffect, useRef, useState } from "react";
import { Maximize2, Video } from "lucide-react";
import { callAdminApi } from "@/lib/adminApi";
import { useLiveViewStream } from "@/hooks/useLiveViewStream";

// Fallback/liveness poll cadence. Skipped entirely while websocket frames
// are fresh — it only runs to (re)acquire sessions and to serve frames for
// old agents that don't stream yet.
const FRAME_POLL_MS = 1000;
// Session (re)starts are throttled so a dead/denied session can't turn the
// tile into a start_live_view hammer — one attempt per gap at most.
const RESTART_MIN_GAP_MS = 5000;

interface Props {
  userId: string;
  fullName: string;
  /** Opens the existing LiveViewModal for a bigger look. */
  onExpand?: () => void;
}

/**
 * Auto-starting inline live view for one employee card on Live Monitoring.
 * Transport (websocket frames + R2 fallback arbitration) lives in
 * useLiveViewStream — shared with LiveViewModal.
 *
 * Session lifecycle is self-healing: server-side 5-minute expiry, the modal
 * stopping the shared session, or another admin owning it are all recovered
 * by the poll loop re-requesting a session (throttled).
 */
export function InlineLiveView({ userId, fullName, onExpand }: Props) {
  const [streaming, setStreaming] = useState(false);
  // Session open for a while, no agent ack (status stays 'requested') →
  // show "Agent not streaming" instead of pulsing "Connecting…" forever.
  const [stalled, setStalled] = useState(false);
  // The session this tile SUBSCRIBES to — ours, or another admin's when
  // spectating (frame-url responses hand back the active session's id).
  const [watchSessionId, setWatchSessionId] = useState<string | null>(null);
  // The session this tile OWNS (created via start_live_view). Only this one
  // may be stopped at unmount: stopping an adopted/spectated id would kill
  // another admin's session out from under them — the backend's stop only
  // checks company, not ownership.
  const ownedSessionIdRef = useRef<string | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const sessionStatusRef = useRef<string | null>(null);
  const { wsIsFresh, showFallbackFrame } = useLiveViewStream(watchSessionId, imgRef);

  useEffect(() => {
    let cancelled = false;
    let lastStartAttempt = 0;
    setStreaming(false);
    setStalled(false);
    setWatchSessionId(null);
    // Uncontrolled <img>: clear any frame left over from a previous employee.
    imgRef.current?.removeAttribute("src");

    const ensureSession = async () => {
      const now = Date.now();
      if (now - lastStartAttempt < RESTART_MIN_GAP_MS) return;
      lastStartAttempt = now;
      try {
        const res = await callAdminApi("start_live_view", { target_user_id: userId });
        const sid = res?.data?.id ?? null;
        if (!cancelled && sid) {
          // Never claim a reused session (this admin's modal / second tab
          // created it) — stopping it at unmount would kill their stream.
          if (!res?.data?.reused) ownedSessionIdRef.current = sid;
          setWatchSessionId(sid);
        }
      } catch {
        // "already being viewed" / "not currently online" / transient —
        // frame polling keeps probing, and the throttle paces retries.
      }
    };

    ensureSession();
    // Agent-ack watchdog: if the session is still 'requested' after a
    // window that covers the agent's ~4s discovery poll, flag it.
    const stallTimer = setTimeout(() => {
      if (!cancelled && sessionStatusRef.current !== "active") setStalled(true);
    }, 15000);
    const timer = setInterval(async () => {
      // While pushed frames are flowing there is nothing to poll for — the
      // moment they stop (session rotated/stopped, WS died) freshness lapses
      // and polling resumes to re-acquire/serve fallback frames.
      if (wsIsFresh()) return;
      try {
        const res = await callAdminApi("get_live_view_frame_url", { target_user_id: userId });
        // Another admin's session also serves frames — subscribe to its id
        // (spectating). Never written to ownedSessionIdRef.
        const sid = res?.data?.session_id ?? null;
        if (!cancelled && sid) setWatchSessionId(sid);
        if (res?.data?.status) {
          sessionStatusRef.current = res.data.status;
          if (res.data.status === "active" && !cancelled) setStalled(false);
        }
        if (!cancelled && res?.data?.url) showFallbackFrame(res.data.url);
      } catch {
        // No active session (expired, stopped by the modal, or never
        // started) — try to own a new one.
        if (!cancelled) ensureSession();
      }
    }, FRAME_POLL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
      clearTimeout(stallTimer);
      const owned = ownedSessionIdRef.current;
      ownedSessionIdRef.current = null;
      if (owned) {
        callAdminApi("stop_live_view", { session_id: owned }).catch(() => {
          /* best-effort — the 5-minute server-side expiry is the backstop */
        });
      }
    };
    // wsIsFresh/showFallbackFrame are stable callbacks from the hook.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  return (
    <button
      type="button"
      onClick={onExpand ? (e) => { e.stopPropagation(); onExpand(); } : undefined}
      className="group relative w-full aspect-video rounded-lg overflow-hidden border border-primary/40 bg-black/90 cursor-pointer hover:border-primary/70 transition-colors"
      title={`Expand ${fullName}'s live view`}
    >
      {/* Uncontrolled img — src is written imperatively by useLiveViewStream
          (WS frames + gated fallback URLs); a src prop here would fight it. */}
      <img
        ref={imgRef}
        alt={`${fullName}'s screen`}
        onLoad={() => setStreaming(true)}
        // A signed URL can exist before the agent uploads its first frame —
        // stay on the "Connecting…" placeholder instead of a broken image.
        onError={() => setStreaming(false)}
        className={`h-full w-full object-contain ${streaming ? "" : "invisible"}`}
      />
      {/* Single fixed-height row, centered in the absolute overlay — the pulse
          lives on the text itself so nothing shifts. */}
      {!streaming && (
        <div className="absolute inset-0 flex items-center justify-center">
          {stalled ? (
            <div className="flex items-center gap-1.5 text-xs font-medium text-amber-400 px-2 text-center">
              <Video className="h-3.5 w-3.5 shrink-0" />
              Agent not streaming
            </div>
          ) : (
            <div className="flex animate-pulse items-center gap-1.5 text-xs font-medium text-primary">
              <span className="inline-flex h-2 w-2 rounded-full bg-[#39FF14]" />
              <Video className="h-3.5 w-3.5" />
              Connecting…
            </div>
          )}
        </div>
      )}
      {/* A painted frame with no agent ack may be a stale R2 leftover —
          badge it instead of letting it impersonate LIVE. */}
      {streaming && stalled && (
        <span className="absolute bottom-1.5 left-1.5 rounded bg-amber-500/90 px-1.5 py-0.5 text-[10px] font-semibold text-black">
          NOT LIVE — agent not streaming
        </span>
      )}
      {streaming && (
        <>
          <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-[#39FF14]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#39FF14] animate-pulse" /> LIVE
          </span>
          <span className="absolute top-1.5 right-1.5 rounded bg-black/60 p-1 text-white opacity-0 group-hover:opacity-100 transition-opacity">
            <Maximize2 className="h-3.5 w-3.5" />
          </span>
        </>
      )}
    </button>
  );
}
