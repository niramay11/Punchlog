import { useEffect, useRef, useState } from "react";
import { ChevronsLeftRight, ClipboardX, Sparkles } from "lucide-react";

// Continuous auto-sweep: hold at one extreme, glide to the other, hold, repeat.
// Dragging the handle pauses it; it resumes on its own after RESUME_DELAY_MS
// of no interaction.
const SWEEP_HOLD_MS = 1400;
const SWEEP_DURATION_MS = 1800;
const RESUME_DELAY_MS = 2500;

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Drag-to-compare image slider — "before" (`beforeSrc`) clipped on top of
 * "after" (`afterSrc`), revealed by dragging, with a self-driving auto-sweep
 * when idle. Shared by the Why-choose-us section (card, both labelled) and
 * the Hero background (full-bleed, unlabelled).
 */
export function CompareSlider({
  beforeSrc,
  beforeAlt,
  afterSrc,
  afterAlt,
  initialPercent = 100,
  showLabels = true,
  fill = false,
  objectFit = "contain",
  interactive = true,
  className = "",
}: {
  beforeSrc: string;
  beforeAlt: string;
  afterSrc: string;
  afterAlt: string;
  /** 0 = only `afterSrc` visible, 100 = only `beforeSrc` visible. */
  initialPercent?: number;
  /** Corner "before/after" badges. */
  showLabels?: boolean;
  /** Images fill the frame edge-to-edge instead of following the base
   * image's natural aspect ratio — for full-bleed backgrounds. */
  fill?: boolean;
  /** Only matters when `fill` is true. "contain" (default) never crops —
   * pair the frame's aspect-ratio with the image's own to avoid letterboxing.
   * "cover" fills the frame with no gaps, cropping as needed — for a purely
   * decorative background where a hair of cropping doesn't matter. */
  objectFit?: "contain" | "cover";
  /** false drops the drag handle and the transparent range input — for a
   * purely decorative background (e.g. sitting behind other page content,
   * possibly under an `aria-hidden` ancestor) where a focusable, draggable
   * control would be a dead/hidden a11y trap. The auto-sweep still runs. */
  interactive?: boolean;
  className?: string;
}) {
  const fillFitClass = objectFit === "cover" ? "object-cover" : "object-contain object-top";
  const [percent, setPercent] = useState(initialPercent);
  const [paused, setPaused] = useState(false);
  const resumeTimeout = useRef<number | null>(null);

  const pauseAutoplay = () => {
    setPaused(true);
    if (resumeTimeout.current) window.clearTimeout(resumeTimeout.current);
  };
  const scheduleResume = () => {
    if (resumeTimeout.current) window.clearTimeout(resumeTimeout.current);
    resumeTimeout.current = window.setTimeout(() => setPaused(false), RESUME_DELAY_MS);
  };

  useEffect(() => () => {
    if (resumeTimeout.current) window.clearTimeout(resumeTimeout.current);
  }, []);

  useEffect(() => {
    if (paused || prefersReducedMotion()) return;
    let atBefore = initialPercent >= 50;
    const id = window.setInterval(() => {
      atBefore = !atBefore;
      setPercent(atBefore ? 100 : 0);
    }, SWEEP_HOLD_MS + SWEEP_DURATION_MS);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initialPercent only sets the starting side, not a live dependency
  }, [paused]);

  return (
    <div className={`relative w-full touch-none select-none overflow-hidden ${className}`}>
      {/* Base layer — the after/"PunchLog way" image. */}
      <img
        src={afterSrc}
        alt={afterAlt}
        draggable={false}
        className={fill ? `absolute inset-0 h-full w-full select-none ${fillFitClass}` : "block h-auto w-full select-none"}
      />

      {/* Top layer — the before/"old way" image, clipped to `percent` from the
          left so it shares the box with the image underneath instead of
          covering it. */}
      <div
        className={`absolute inset-0 overflow-hidden transition-[clip-path] ease-in-out ${
          paused ? "duration-0" : "duration-[1800ms]"
        }`}
        style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }}
      >
        <img
          src={beforeSrc}
          alt={beforeAlt}
          draggable={false}
          className={`h-full w-full select-none ${fill ? fillFitClass : "object-cover"}`}
        />
      </div>

      {showLabels && (
        <>
          <span className="pointer-events-none absolute left-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500 shadow-sm ring-1 ring-slate-200 sm:left-4 sm:top-4 sm:px-3 sm:text-xs">
            <ClipboardX className="h-3 w-3 text-red-500 sm:h-3.5 sm:w-3.5" />
            The old way
          </span>
          <span className="pointer-events-none absolute right-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full bg-white/80 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-indigo-700 shadow-sm ring-1 ring-inset ring-indigo-100 backdrop-blur sm:right-4 sm:top-4 sm:px-3 sm:text-xs">
            <Sparkles className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
            The PunchLog way
          </span>
        </>
      )}

      {interactive && (
        <>
          {/* Decorative divider + grip — visual only, driven by `percent`.
              Instant while the user is actively dragging, smooth during
              auto-sweep. */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-0 z-20 transition-[left] ease-in-out ${
              paused ? "duration-0" : "duration-[1800ms]"
            }`}
            style={{ left: `${percent}%` }}
          >
            <div className="absolute inset-y-0 left-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_16px_rgba(255,255,255,0.9)]" />
            <div className="absolute left-0 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white shadow-lg shadow-indigo-900/30 ring-4 ring-white/40 sm:h-11 sm:w-11">
              <ChevronsLeftRight className="h-4 w-4 text-indigo-600 sm:h-5 sm:w-5" />
            </div>
          </div>

          {/* Real range input — fully transparent, drives drag/touch/keyboard;
              pauses the auto-sweep while it's in use. */}
          <input
            type="range"
            min={0}
            max={100}
            value={percent}
            onChange={(e) => setPercent(Number(e.target.value))}
            onPointerDown={pauseAutoplay}
            onPointerUp={scheduleResume}
            onFocus={pauseAutoplay}
            onBlur={scheduleResume}
            onKeyDown={pauseAutoplay}
            aria-label={`Drag to compare ${beforeAlt} with ${afterAlt}`}
            className="absolute inset-0 z-30 h-full w-full cursor-ew-resize opacity-0"
          />
        </>
      )}
    </div>
  );
}
