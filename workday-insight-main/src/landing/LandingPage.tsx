import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { roleHomePath } from "@/lib/roleHome";
import "./landing.css";
import { useLandingChrome, useHashScroll } from "./hooks";
import { Seo } from "./Seo";
import { Navbar } from "./components/Navbar";
import { Hero } from "./components/Hero";
import { SocialProof } from "./components/SocialProof";
import { ProblemSolution } from "./components/ProblemSolution";
import { ModuleShowcase } from "./components/ModuleShowcase";
import { FinalCta } from "./components/FinalCta";
import { Contact } from "./components/Contact";
import { Footer } from "./components/Footer";
// import { ChatWidget } from "./components/ChatWidget"; // FAB temporarily disabled
import { WhatsAppFab } from "./components/WhatsAppFab";
import { BookingModal } from "./components/BookingModal";

/**
 * Public marketing landing page. Self-contained under `src/landing/` with its
 * own light palette so it's unaffected by the admin app's dark theme and can be
 * extracted into a standalone marketing site later.
 *
 * The effect below forces a light document background + smooth anchor scrolling
 * only while this page is mounted, then restores the app's defaults on unmount
 * (the admin app is dark-by-default).
 */
export default function LandingPage() {
  const { session, role, loading } = useAuth();
  const navigate = useNavigate();

  // A returning visitor who's still signed in (closed the tab, came back
  // later) shouldn't have to look at the marketing page again — send them
  // straight into their portal. Renders the landing page immediately either
  // way (no blocking spinner) since most hits here are anonymous marketing
  // traffic; this just redirects once the session check resolves.
  useEffect(() => {
    if (!loading && session) {
      navigate(roleHomePath(role), { replace: true });
    }
  }, [loading, session, role, navigate]);

  useLandingChrome();
  useHashScroll();

  return (
    <div className="landing-root min-h-screen bg-white">
      <Seo path="/" />
      <Navbar />
      <main>
        <Hero />
        <ModuleShowcase />
        <SocialProof />
        <FinalCta />
        <ProblemSolution />
        <Contact />
      </main>
      <Footer />
      {/* Chat FAB temporarily disabled — re-enable by uncommenting */}
      {/* <ChatWidget /> */}
      <WhatsAppFab />
      <BookingModal />
    </div>
  );
}
