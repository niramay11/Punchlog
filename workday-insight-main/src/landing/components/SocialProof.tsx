import { useEffect, useState } from "react";
import { Quote } from "lucide-react";
import { Container } from "./Container";
import { useReveal } from "../hooks";
import { TESTIMONIALS } from "../content";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  type CarouselApi,
} from "@/components/ui/carousel";

const ROTATE_INTERVAL_MS = 4000;

/**
 * Full-bleed customer-proof slider (violet/slate palette, matching the
 * brand's CTA gradient). Auto-rotates through TESTIMONIALS, pauses on hover,
 * and exposes arrow + dot navigation for manual control.
 */
export function SocialProof() {
  const ref = useReveal<HTMLDivElement>();
  const [api, setApi] = useState<CarouselApi>();
  const [current, setCurrent] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!api) return;
    setCurrent(api.selectedScrollSnap());
    api.on("select", () => setCurrent(api.selectedScrollSnap()));
  }, [api]);

  useEffect(() => {
    if (!api || paused || TESTIMONIALS.length < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => api.scrollNext(), ROTATE_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [api, paused]);

  return (
    <section id="customer-stories" className="relative overflow-hidden bg-gradient-to-br from-slate-900 via-violet-950 to-slate-900 py-20">
      <div className="lp-grid-bg pointer-events-none absolute inset-0 opacity-20" aria-hidden="true" />
      <div className="lp-glow pointer-events-none absolute -top-40 left-1/2 h-[560px] w-[560px] -translate-x-1/2 opacity-50" aria-hidden="true" />

      <Container className="relative">
        <div
          ref={ref}
          className="lp-reveal mx-auto max-w-3xl"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
        >
          <h2 className="text-center text-3xl font-bold tracking-tight text-white sm:text-4xl">
            See what our customers say
          </h2>

          <Carousel setApi={setApi} opts={{ loop: true }}>
            <CarouselContent>
              {TESTIMONIALS.map((t) => (
                <CarouselItem key={t.company} className="flex flex-col items-center text-center">
                  <div className="mt-6 flex items-center gap-3">
                    <img
                      src={t.logo}
                      alt={`${t.company} logo`}
                      loading="lazy"
                      decoding="async"
                      className="h-12 w-12 rounded-xl bg-white object-contain p-1"
                    />
                    <span className="text-3xl font-bold tracking-tight text-white">{t.company}</span>
                  </div>

                  <figure className="mt-10">
                    <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-violet-500/20 ring-1 ring-violet-400/30">
                      <Quote className="h-5 w-5 text-violet-300" />
                    </span>
                    <blockquote className="mx-auto mt-5 max-w-2xl text-2xl font-medium leading-snug text-white sm:text-3xl">
                      "{t.quote}"
                    </blockquote>
                    <figcaption className="mt-5 text-sm font-medium text-slate-400">
                      {t.role}, {t.company}
                    </figcaption>
                  </figure>
                </CarouselItem>
              ))}
            </CarouselContent>
            <CarouselPrevious className="hidden border-white/20 bg-white/5 text-white hover:bg-white/10 hover:text-white sm:flex" />
            <CarouselNext className="hidden border-white/20 bg-white/5 text-white hover:bg-white/10 hover:text-white sm:flex" />
          </Carousel>

          {TESTIMONIALS.length > 1 && (
            <div className="mt-8 flex items-center justify-center gap-2">
              {TESTIMONIALS.map((t, i) => (
                <button
                  key={t.company}
                  type="button"
                  aria-label={`Show ${t.company}'s testimonial`}
                  onClick={() => api?.scrollTo(i)}
                  className={`h-2 rounded-full transition-all ${
                    i === current ? "w-6 bg-violet-400" : "w-2 bg-white/20 hover:bg-white/40"
                  }`}
                />
              ))}
            </div>
          )}
        </div>
      </Container>
    </section>
  );
}
