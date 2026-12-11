import { ArrowRight } from "lucide-react";
import { Container } from "./Container";
import { LandingButton } from "./LandingButton";
import { useReveal, openBookingPopup } from "../hooks";
import { FINAL_CTA, BOOKING_URL } from "../content";

export function FinalCta() {
  const ref = useReveal<HTMLDivElement>();
  return (
    <section className="bg-white py-12 sm:py-16">
      <Container>
        <div
          ref={ref}
          className="lp-reveal relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-600 via-indigo-600 to-violet-600 px-6 py-16 text-center shadow-2xl shadow-indigo-900/20 sm:px-12"
        >
          {/* Decorative blobs */}
          <div className="lp-grid-bg pointer-events-none absolute inset-0 opacity-20" aria-hidden="true" />
          <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-white/10 blur-2xl" aria-hidden="true" />
          <div className="pointer-events-none absolute -bottom-20 -left-10 h-64 w-64 rounded-full bg-violet-400/20 blur-2xl" aria-hidden="true" />

          <div className="relative">
            <h2 className="mx-auto max-w-2xl text-3xl font-bold tracking-tight text-white sm:text-4xl">
              {FINAL_CTA.heading}
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-lg text-indigo-100">{FINAL_CTA.subtitle}</p>
            <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <LandingButton to="/auth?mode=register" variant="white" size="lg">
                {FINAL_CTA.primaryCta}
                <ArrowRight className="h-5 w-5" />
              </LandingButton>
              <LandingButton
                onClick={() => openBookingPopup(BOOKING_URL)}
                variant="ghost"
                size="lg"
                className="text-white ring-1 ring-inset ring-white/60 hover:bg-white/10 hover:text-white"
              >
                {FINAL_CTA.secondaryCta}
              </LandingButton>
            </div>
          </div>
        </div>
      </Container>
    </section>
  );
}
