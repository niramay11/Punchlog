import { useCallback, useEffect, useRef, type RefObject } from "react";
import { supabase } from "@/integrations/supabase/client";

// Treat the websocket as live if a frame arrived this recently; fallback R2
// URLs are ignored while it's live so a seconds-old polled frame can never
// overwrite a fresh pushed one. Sized to survive a couple of missed frames
// at the agent's 0.4s push cadence without flapping to the fallback.
const WS_FRESH_MS = 3000;
// Rejoin delay after a channel error/close while viewers remain.
const REJOIN_DELAY_MS = 2000;

type FrameListener = (b64: string) => void;

interface Entry {
  channel: ReturnType<typeof supabase.channel>;
  listeners: Set<FrameListener>;
  rejoinTimer: ReturnType<typeof setTimeout> | null;
  gotFrame: boolean;
}

/**
 * Module-level, refcounted registry of live-view broadcast channels.
 *
 * One channel per session topic, shared by every viewer of that session.
 * This is load-bearing, not an optimization: supabase-js dedupes channels by
 * topic and returns the SAME instance to whoever asks, so if the tile and the
 * modal each "owned" a channel for one session, whichever unmounted first
 * would removeChannel() the shared instance and silently kill the other's
 * stream. The registry is the single owner; viewers only attach listeners,
 * and the channel is torn down when the last one detaches.
 */
const registry = new Map<string, Entry>();

function joinChannel(sessionId: string, entry: Entry) {
  entry.channel = supabase
    .channel(`live_view:${sessionId}`)
    .on("broadcast", { event: "frame" }, (msg) => {
      const b64 = (msg as { payload?: { b64?: string } }).payload?.b64;
      if (!b64) return;
      if (!entry.gotFrame) {
        entry.gotFrame = true;
        console.info(`[live-view] ${sessionId.slice(0, 8)}: first WS frame (${b64.length} b64 chars)`);
      }
      for (const listener of entry.listeners) listener(b64);
    })
    .subscribe((status) => {
      // Deliberately logged: "did the browser even join the channel?" is
      // the first question when live view shows nothing.
      console.info(`[live-view] ${sessionId.slice(0, 8)}: channel ${status}`);
      // realtime channels don't recover from these on their own; recreate
      // the channel while anyone is still watching, else the stream is
      // silently dead until the session rotates (~5 min).
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        if (entry.listeners.size === 0 || entry.rejoinTimer) return;
        entry.rejoinTimer = setTimeout(() => {
          entry.rejoinTimer = null;
          if (entry.listeners.size === 0) return;
          supabase.removeChannel(entry.channel);
          joinChannel(sessionId, entry);
        }, REJOIN_DELAY_MS);
      }
    });
}

function acquireLiveViewChannel(sessionId: string, listener: FrameListener): () => void {
  let entry = registry.get(sessionId);
  if (!entry) {
    entry = { channel: null as never, listeners: new Set(), rejoinTimer: null, gotFrame: false };
    registry.set(sessionId, entry);
    joinChannel(sessionId, entry);
  }
  entry.listeners.add(listener);

  return () => {
    // Listener detaches synchronously — no more frames delivered to this
    // viewer even if broadcasts are already in flight on the socket.
    entry.listeners.delete(listener);
    if (entry.listeners.size === 0) {
      if (entry.rejoinTimer) clearTimeout(entry.rejoinTimer);
      registry.delete(sessionId);
      supabase.removeChannel(entry.channel);
    }
  };
}

/**
 * Shared live-view frame transport for one session (tile + modal both use
 * this — it is the single home of the wire format and the WS-vs-fallback
 * arbitration).
 *
 * Frames are written imperatively to the provided <img> ref rather than
 * through state: at ~2.5 fps a >100 KB data-URI in state would re-render the
 * whole subtree per frame. The <img> must therefore be UNCONTROLLED (no src
 * prop) — React would clobber the imperative writes otherwise.
 */
export function useLiveViewStream(sessionId: string | null, imgRef: RefObject<HTMLImageElement>) {
  const lastWsFrameAtRef = useRef(0);

  useEffect(() => {
    if (!sessionId) return;
    // New session (or first): reset freshness so a previous session's stamp
    // can't suppress this one's fallback during the connect window.
    lastWsFrameAtRef.current = 0;
    const release = acquireLiveViewChannel(sessionId, (b64) => {
      lastWsFrameAtRef.current = Date.now();
      const img = imgRef.current;
      if (img) img.src = `data:image/jpeg;base64,${b64}`;
    });
    return release;
    // imgRef is a stable ref object — sessionId is the real dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const wsIsFresh = useCallback(() => Date.now() - lastWsFrameAtRef.current < WS_FRESH_MS, []);

  /** Paint a fallback (R2 presigned URL) frame — ignored while WS is live. */
  const showFallbackFrame = useCallback((url: string) => {
    if (Date.now() - lastWsFrameAtRef.current < WS_FRESH_MS) return;
    const img = imgRef.current;
    if (img) img.src = url;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { wsIsFresh, showFallbackFrame };
}
