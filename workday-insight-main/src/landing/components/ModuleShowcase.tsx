import { useEffect, useRef, useState } from "react";
import { ChevronRight, Play } from "lucide-react";
import { Container } from "./Container";
import { SectionHeading } from "./SectionHeading";
import { useReveal } from "../hooks";
import { MODULE_TABS } from "../content";
import { iconMap } from "../icons";

// How far the ">" control scrolls the tab strip per click.
const SCROLL_STEP_PX = 240;

export function ModuleShowcase({ headingAs }: { headingAs?: "h1" | "h2" }) {
  const revealRef = useReveal<HTMLDivElement>();
  const tabsRef = useRef<HTMLDivElement>(null);
  const [canScrollNext, setCanScrollNext] = useState(false);
  const [activeId, setActiveId] = useState(MODULE_TABS[0]?.id);
  const active = MODULE_TABS.find((s) => s.id === activeId) ?? MODULE_TABS[0];

  // Only show the ">" control while there's more of the tab strip to reveal.
  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    const update = () => setCanScrollNext(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  if (!active) return null;

  return (
    <section id="modules" className="bg-white pt-4 pb-16 sm:pt-6 sm:pb-24">
      <Container>
        <SectionHeading
          as={headingAs}
          eyebrow="See it in action"
          title="Tap a module, see it live"
          subtitle="One software tool, one dashboard — every module PunchLog runs, right here."
        />

        <div ref={revealRef} className="lp-reveal mt-10">
          {/* Tab bar — always a single scrollable row; the ">" control (not a
              second row) reveals tabs past the visible edge on wide screens. */}
          <div className="relative">
            <div
              ref={tabsRef}
              className="-mx-5 flex gap-1 overflow-x-auto scroll-smooth border-b border-slate-200 px-5 sm:mx-0 sm:px-0"
            >
              {MODULE_TABS.map((item) => {
                const Icon = iconMap[item.icon];
                const isActive = item.id === active.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveId(item.id)}
                    aria-pressed={isActive}
                    className={`flex shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition-colors ${
                      isActive
                        ? "border-indigo-600 text-indigo-600"
                        : "border-transparent text-slate-500 hover:text-slate-700"
                    }`}
                  >
                    {Icon && <Icon className="h-4 w-4" />}
                    {item.label}
                  </button>
                );
              })}
            </div>

            {canScrollNext && (
              <>
                <div
                  className="pointer-events-none absolute right-8 top-0 bottom-0 w-12 bg-gradient-to-l from-white to-transparent"
                  aria-hidden="true"
                />
                <button
                  type="button"
                  onClick={() => tabsRef.current?.scrollBy({ left: SCROLL_STEP_PX, behavior: "smooth" })}
                  aria-label="Show more modules"
                  className="absolute right-0 top-0 flex h-11 w-8 items-center justify-center bg-white text-slate-500 transition-colors hover:text-indigo-600"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </>
            )}
          </div>

          {/* Active module visual — a short muted, click-to-play video per
              module replaces this image as it's ready; modules without
              either yet show a plain "coming soon" placeholder instead of a
              fabricated screenshot. */}
          <div className="mt-10 overflow-hidden rounded-3xl bg-gradient-to-b from-indigo-50/70 to-white p-6 sm:p-10">
            {active.video ? (
              <ModuleVideo key={active.id} src={active.video} label={active.label} />
            ) : active.image ? (
              <img
                key={active.id}
                src={active.image}
                alt={active.imageAlt ?? active.label}
                loading="lazy"
                className="mx-auto w-full max-w-3xl select-none drop-shadow-xl"
              />
            ) : (
              <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 text-slate-400 sm:min-h-[420px]">
                {(() => {
                  const Icon = iconMap[active.icon];
                  return Icon ? <Icon className="h-10 w-10" aria-hidden="true" /> : null;
                })()}
                <p className="text-sm font-medium">{active.label} preview coming soon</p>
              </div>
            )}
          </div>
        </div>
      </Container>
    </section>
  );
}

/** Muted module clip — never autoplays and exposes no native controls (so
 * there's no volume/unmute option at all), just a custom play/pause tap
 * target matching the "tap to see it live" framing of this section. */
function ModuleVideo({ src, label }: { src: string; label: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const toggle = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play();
    else video.pause();
  };

  return (
    <div className="relative mx-auto w-full max-w-4xl overflow-hidden rounded-2xl shadow-xl shadow-indigo-900/10">
      <video
        ref={videoRef}
        muted
        playsInline
        className="w-full cursor-pointer"
        onClick={toggle}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
      >
        <source src={src} type="video/mp4" />
      </video>

      {!isPlaying && (
        <button
          type="button"
          onClick={toggle}
          aria-label={`Play ${label} video`}
          className="group absolute inset-0 flex items-center justify-center bg-slate-900/10 transition-colors hover:bg-slate-900/20"
        >
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white shadow-lg transition-transform group-hover:scale-105 sm:h-20 sm:w-20">
            <Play className="h-6 w-6 translate-x-0.5 text-indigo-600 sm:h-7 sm:w-7" fill="currentColor" />
          </span>
        </button>
      )}
    </div>
  );
}
