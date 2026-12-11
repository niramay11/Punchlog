import { ArrowRight, Quote } from "lucide-react";
import { Link } from "react-router-dom";
import "./landing.css";
import { useLandingChrome, useHashScroll, useReveal, openBookingPopup } from "./hooks";
import { Seo } from "./Seo";
import { Navbar } from "./components/Navbar";
import { Footer } from "./components/Footer";
import { WhatsAppFab } from "./components/WhatsAppFab";
import { BookingModal } from "./components/BookingModal";
import { FinalCta } from "./components/FinalCta";
import { SocialProof } from "./components/SocialProof";
import { Container } from "./components/Container";
import { SectionLink } from "./components/SectionLink";
import { LandingButton } from "./components/LandingButton";
import { DashboardMock } from "./components/DashboardMock";
import { ABOUT, ABOUT_VALUES, PRODUCT_MENU, BOOKING_URL } from "./content";
import { iconMap } from "./icons";

export function AboutPage() {
  useLandingChrome();
  useHashScroll();
  const featuresRef = useReveal<HTMLDivElement>();
  const missionRef = useReveal<HTMLDivElement>();
  const valuesRef = useReveal<HTMLDivElement>();

  return (
    <div className="landing-root min-h-screen bg-white">
      <Seo path="/about-us" />
      <Navbar />
      <main className="pt-16">
        {/* Hero — copy + a real product mock, so the page opens on the
            company's actual product instead of a wall of text. */}
        <div className="relative overflow-hidden bg-gradient-to-b from-indigo-50/80 to-white pb-14 pt-14 sm:pb-20 sm:pt-20">
          <div className="lp-grid-bg pointer-events-none absolute inset-0 opacity-30" aria-hidden="true" />
          <div
            className="lp-glow pointer-events-none absolute -top-32 left-1/2 h-[420px] w-[420px] -translate-x-1/2 opacity-40"
            aria-hidden="true"
          />
          <Container className="relative grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
            <div className="text-center lg:text-left">
              <p className="text-sm font-semibold uppercase tracking-wider text-indigo-600">{ABOUT.eyebrow}</p>
              <h1 className="mt-3 text-4xl font-bold leading-[1.15] tracking-tight text-slate-900 sm:text-5xl">
                {ABOUT.title}
              </h1>
              <p className="mx-auto mt-4 max-w-xl text-lg leading-relaxed text-slate-600 lg:mx-0">{ABOUT.subtitle}</p>
              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row lg:justify-start">
                <LandingButton to="/auth?mode=register" variant="primary" size="lg">
                  Get started free
                  <ArrowRight className="h-5 w-5" />
                </LandingButton>
                <LandingButton onClick={() => openBookingPopup(BOOKING_URL)} variant="secondary" size="lg">
                  Book a demo
                </LandingButton>
              </div>
            </div>

            <div className="lp-float">
              <DashboardMock />
            </div>
          </Container>
        </div>

        {/* What we built — every real feature, grouped exactly like the
            header's "Product" mega-menu, so "the company" is grounded in the
            full product surface instead of 3 vague pillars. */}
        <Container className="pb-4 pt-16 sm:pt-20">
          <div ref={featuresRef} className="lp-reveal mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold uppercase tracking-wider text-indigo-600">What we built</p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Everything your team's workday needs, automatically
            </h2>
          </div>

          <div className="mx-auto mt-12 max-w-5xl space-y-12">
            {PRODUCT_MENU.map((category) => (
              <div key={category.id}>
                <h3 className="text-lg font-bold text-slate-900">{category.headline}</h3>
                <p className="mt-1 text-sm text-slate-500">{category.blurb}</p>

                <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {category.items.map((item) => {
                    const Icon = iconMap[item.icon];
                    const className =
                      "flex items-start gap-3 rounded-xl border border-slate-100 bg-slate-50/60 p-4 text-left transition-colors hover:border-indigo-200 hover:bg-indigo-50/40";
                    const inner = (
                      <>
                        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-indigo-600 shadow-sm ring-1 ring-slate-100">
                          {Icon && <Icon className="h-4 w-4" />}
                        </span>
                        <span>
                          <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
                            {item.title}
                            {item.badge && (
                              <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                                {item.badge}
                              </span>
                            )}
                          </span>
                          <span className="mt-0.5 block text-xs leading-snug text-slate-500">{item.desc}</span>
                        </span>
                      </>
                    );
                    return item.anchor ? (
                      <SectionLink
                        key={item.title}
                        href={`${item.href}${item.anchor}`}
                        anchor={item.anchor}
                        className={className}
                      >
                        {inner}
                      </SectionLink>
                    ) : (
                      <Link key={item.title} to={item.href} className={className}>
                        {inner}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-10 text-center">
            <Link
              to="/features/"
              className="group inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-600 hover:text-indigo-700"
            >
              See the full feature list
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
            </Link>
          </div>
        </Container>

        {/* Mission */}
        <Container className="pb-16 pt-14 sm:pb-24 sm:pt-16">
          <div ref={missionRef} className="lp-reveal mx-auto max-w-2xl text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
              <Quote className="h-6 w-6" />
            </span>
            <h2 className="mt-5 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">{ABOUT.missionTitle}</h2>
            <p className="mt-4 text-lg leading-relaxed text-slate-600">{ABOUT.missionBody}</p>
          </div>

          {/* Values */}
          <div ref={valuesRef} className="lp-reveal mx-auto mt-16 grid max-w-5xl gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {ABOUT_VALUES.map((value) => {
              const Icon = iconMap[value.icon];
              return (
                <div
                  key={value.title}
                  className="group relative overflow-hidden rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition-all duration-300 hover:-translate-y-1.5 hover:border-indigo-200/80 hover:shadow-xl hover:shadow-indigo-900/10"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-8 -top-8 h-28 w-28 rounded-full bg-gradient-to-br from-indigo-100 to-violet-100 opacity-0 blur-2xl transition-opacity duration-300 group-hover:opacity-80"
                  />
                  <span className="relative flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-lg shadow-indigo-500/25 transition-transform duration-300 group-hover:scale-110">
                    {Icon && <Icon className="h-6 w-6" />}
                  </span>
                  <h3 className="relative mt-5 text-base font-bold text-slate-900">{value.title}</h3>
                  <p className="relative mt-2 text-sm leading-relaxed text-slate-500">{value.desc}</p>
                </div>
              );
            })}
          </div>
        </Container>

        <SocialProof />

        <FinalCta />
      </main>
      <Footer />
      <WhatsAppFab />
      <BookingModal />
    </div>
  );
}
