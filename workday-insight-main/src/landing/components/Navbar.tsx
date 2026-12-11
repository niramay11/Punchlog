import { useEffect, useState } from "react";
import { Menu, X, LayoutDashboard, ArrowRight } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { BrandLogo } from "./BrandLogo";
import { Container } from "./Container";
import { LandingButton } from "./LandingButton";
import { SectionLink } from "./SectionLink";
import { ProductMenu, ProductMenuMobile } from "./ProductMenu";
import { SolutionsMenu, SolutionsMenuMobile } from "./SolutionsMenu";
import { ResourcesMenu, ResourcesMenuMobile } from "./ResourcesMenu";
import { BOOKING_URL } from "../content";
import { openBookingPopup } from "../hooks";

/** Where a logged-in user's "Dashboard" button should point. */
function dashboardPath(role: string | null) {
  return role === "superadmin" ? "/superadmin/overview" : "/monitoring";
}

export function Navbar() {
  const { session, role } = useAuth();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Lock body scroll while the mobile menu is open.
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 transition-all duration-300 ${
        scrolled
          ? "border-b border-slate-200/80 bg-white/85 backdrop-blur-md shadow-sm"
          : "border-b border-transparent bg-transparent"
      }`}
    >
      <Container className="flex h-16 items-center justify-between">
        {/* Brand + desktop links grouped together on the left. */}
        <div className="flex items-center gap-8">
          <SectionLink href="/" anchor="#top" className="flex items-center" aria-label="PunchLog home">
            <BrandLogo />
          </SectionLink>

          <nav className="hidden items-center gap-1 lg:flex">
            <ProductMenu />
            <SolutionsMenu />
            <ResourcesMenu />
          </nav>
        </div>

        {/* Desktop CTAs */}
        <div className="hidden items-center gap-2 lg:flex">
          {session ? (
            <LandingButton to={dashboardPath(role)} variant="primary">
              <LayoutDashboard className="h-4 w-4" />
              Go to dashboard
            </LandingButton>
          ) : (
            <>
              <SectionLink
                href="/pricing/"
                anchor="#pricing"
                className="rounded-lg px-3 py-2 text-base font-bold text-slate-600 transition-colors hover:text-indigo-600"
              >
                See pricing
              </SectionLink>
              <LandingButton to="/auth" variant="ghost" className="ring-1 ring-inset ring-slate-300 !text-base">
                Sign in
              </LandingButton>
              <LandingButton onClick={() => openBookingPopup(BOOKING_URL)} variant="primary">
                Book demo
                <ArrowRight className="h-4 w-4" />
              </LandingButton>
            </>
          )}
        </div>

        {/* Mobile toggle */}
        <button
          type="button"
          className="inline-flex items-center justify-center rounded-lg p-2 text-slate-700 hover:bg-slate-100 lg:hidden"
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
        >
          {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </button>
      </Container>

      {/* Mobile menu */}
      {open && (
        <div className="border-t border-slate-200 bg-white lg:hidden">
          <Container className="flex flex-col gap-1 py-4">
            <ProductMenuMobile onNavigate={() => setOpen(false)} />
            <SolutionsMenuMobile onNavigate={() => setOpen(false)} />
            <ResourcesMenuMobile onNavigate={() => setOpen(false)} />
            <div className="mt-3 flex flex-col gap-2 border-t border-slate-100 pt-4">
              {session ? (
                <LandingButton to={dashboardPath(role)} variant="primary" size="lg">
                  <LayoutDashboard className="h-4 w-4" />
                  Go to dashboard
                </LandingButton>
              ) : (
                <>
                  <SectionLink
                    href="/pricing/"
                    anchor="#pricing"
                    onNavigate={() => setOpen(false)}
                    className="flex items-center justify-center rounded-xl px-4 py-2.5 text-sm font-bold text-slate-600 ring-1 ring-inset ring-slate-200 transition-colors hover:bg-slate-50"
                  >
                    See pricing
                  </SectionLink>
                  <LandingButton to="/auth" variant="secondary" size="lg">
                    Sign in
                  </LandingButton>
                  <LandingButton
                    onClick={() => {
                      setOpen(false);
                      openBookingPopup(BOOKING_URL);
                    }}
                    variant="primary"
                    size="lg"
                  >
                    Book demo
                    <ArrowRight className="h-4 w-4" />
                  </LandingButton>
                </>
              )}
            </div>
          </Container>
        </div>
      )}
    </header>
  );
}
