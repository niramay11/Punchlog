import type { ReactNode } from "react";
import "./landing.css";
import { useLandingChrome, useHashScroll } from "./hooks";
import { Seo } from "./Seo";
import { Navbar } from "./components/Navbar";
import { Footer } from "./components/Footer";
// import { ChatWidget } from "./components/ChatWidget"; // FAB temporarily disabled
import { WhatsAppFab } from "./components/WhatsAppFab";
import { BookingModal } from "./components/BookingModal";
import { Features } from "./components/Features";
import { Showcase } from "./components/Showcase";
import { ProblemSolution } from "./components/ProblemSolution";
import { Pricing } from "./components/Pricing";
import { Faq } from "./components/Faq";
import { FinalCta } from "./components/FinalCta";
import { Contact } from "./components/Contact";
import { LegalContent } from "./components/LegalContent";
import { LEGAL_META, TERMS_SECTIONS, PRIVACY_SECTIONS } from "./legalContent";

/**
 * Standalone landing section pages (/features, /pricing, /faq, …).
 *
 * These exist so Google sees distinct, individually-titled URLs — the
 * prerequisite for sitelinks under a branded search result. Each page reuses
 * the one-page landing's section components verbatim; the one-page scroll
 * experience on "/" is untouched (see SectionLink for how the nav does both).
 *
 * Per-route <title>/<meta> for crawlers is stamped into static HTML at build
 * time by scripts/prerender-landing.mjs; the <Seo> component covers
 * client-side navigations. Both read src/landing/seo-meta.json.
 */
function SectionPage({ path, children }: { path: string; children: ReactNode }) {
  useLandingChrome();
  useHashScroll();

  return (
    <div className="landing-root min-h-screen bg-white">
      <Seo path={path} />
      <Navbar />
      {/* pt-16 clears the fixed navbar — these pages have no hero to do it.
          lp-section-page (landing.css) trims the first section's own large
          top padding so it doesn't stack into a huge gap. */}
      <main className="lp-section-page pt-16">{children}</main>
      <Footer />
      {/* Chat FAB temporarily disabled — re-enable by uncommenting */}
      {/* <ChatWidget /> */}
      <WhatsAppFab />
      <BookingModal />
    </div>
  );
}

// headingAs="h1": each standalone page promotes its first section title to the
// page's single h1 (the one-page landing's h1 lives in the Hero).
export function FeaturesPage() {
  return (
    <SectionPage path="/features">
      <Features headingAs="h1" />
      <Showcase />
      <FinalCta />
    </SectionPage>
  );
}

export function WhyChooseUsPage() {
  return (
    <SectionPage path="/why-choose-us">
      <ProblemSolution headingAs="h1" />
      <FinalCta />
    </SectionPage>
  );
}

export function PricingPage() {
  return (
    <SectionPage path="/pricing">
      <Pricing headingAs="h1" />
      {/* The pricing CTA anchors to #contact — keep the form on the same page */}
      <Contact />
    </SectionPage>
  );
}

export function FaqPage() {
  return (
    <SectionPage path="/faq">
      <Faq headingAs="h1" />
      <FinalCta />
    </SectionPage>
  );
}

export function ContactPage() {
  return (
    <SectionPage path="/contact">
      <Contact headingAs="h1" />
    </SectionPage>
  );
}

export function TermsPage() {
  return (
    <SectionPage path="/terms">
      <LegalContent title="Terms of Service" lastUpdated={LEGAL_META.lastUpdated} sections={TERMS_SECTIONS} />
    </SectionPage>
  );
}

export function PrivacyPage() {
  return (
    <SectionPage path="/privacy">
      <LegalContent title="Privacy Policy" lastUpdated={LEGAL_META.lastUpdated} sections={PRIVACY_SECTIONS} />
    </SectionPage>
  );
}
