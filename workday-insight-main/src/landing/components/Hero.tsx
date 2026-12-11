import { ArrowRight, Check, Sparkles } from "lucide-react";
import { Container } from "./Container";
import { LandingButton } from "./LandingButton";
import { RotatingWord } from "./RotatingWord";
import { CompareSlider } from "./CompareSlider";
import { HERO } from "../content";

export function Hero() {
  return (
    <section id="top" className="relative overflow-hidden pt-24 pb-24 sm:pt-20 lg:pt-24">
      {/* Background — the old-way/PunchLog-way compare image, full-bleed
          behind the content, with a scrim so the headline stays legible. */}
      <div className="absolute inset-0" aria-hidden="true">
        <CompareSlider
          beforeSrc="/oldway.jpg"
          beforeAlt=""
          afterSrc="/punchlogway.jpg"
          afterAlt=""
          initialPercent={100}
          showLabels={false}
          fill
          objectFit="cover"
          interactive={false}
          className="absolute inset-0 h-full"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-white/80 via-white/80 to-white/80" />
      </div>

      <Container className="relative">
        <div className="mx-auto max-w-4xl text-center">
          <span className="inline-flex items-start gap-1.5 rounded-full border border-indigo-100 bg-indigo-50 px-3.5 py-1.5 text-xs font-semibold text-indigo-700 sm:items-center sm:gap-2">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 sm:mt-0" />
            {HERO.eyebrow}
          </span>

          <h1 className="mt-6 text-5xl font-bold leading-[1.1] tracking-tight text-slate-900 sm:text-6xl lg:text-7xl">
            {/* Fixed lines — never reflow with the animated word between them,
                even during the blank instant mid-transition. */}
            <span className="block">{HERO.titlePrefix}</span>
            <span className="block">
              <RotatingWord words={HERO.titleWords} className="capitalize lp-gradient-text" />
            </span>
            <span className="block">
              {HERO.titleSuffix} {HERO.titleEmphasis}
            </span>
          </h1>

          <div className="mt-8 flex justify-center">
            <LandingButton to="/auth?mode=register" variant="primary" size="lg">
              {HERO.primaryCta}
              <ArrowRight className="h-5 w-5" />
            </LandingButton>
          </div>
          <div className="mt-4 flex flex-col items-center justify-center gap-1.5 text-sm text-slate-500 sm:flex-row sm:gap-x-2 sm:gap-y-1">
            <span className="flex items-center gap-1.5">
              <Check className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              {HERO.trialNote}
            </span>
            <span className="hidden text-slate-300 sm:inline" aria-hidden="true">
              ·
            </span>
            <span className="flex items-center gap-1.5">
              <Check className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              {HERO.noCreditCardNote}
            </span>
          </div>
        </div>
      </Container>
    </section>
  );
}
