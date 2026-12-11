import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";

// ── Booking modal (provider-agnostic) ───────────────────────────────────────
// A plain iframe popup for the "Book a demo" / "Book a call" CTAs. Deliberately
// not tied to a specific scheduling provider's embed SDK — works with any
// embeddable booking link. See components/BookingModal.tsx for the rendering.
type BookingListener = (url: string | null) => void;
let bookingUrl: string | null = null;
const bookingListeners = new Set<BookingListener>();

export function openBookingPopup(url: string) {
  bookingUrl = url;
  bookingListeners.forEach((listener) => listener(bookingUrl));
}

export function closeBookingPopup() {
  bookingUrl = null;
  bookingListeners.forEach((listener) => listener(bookingUrl));
}

/** Subscribes a component (e.g. BookingModal) to the current booking popup URL, if any. */
export function useBookingPopup() {
  const [url, setUrl] = useState(bookingUrl);

  useEffect(() => {
    bookingListeners.add(setUrl);
    return () => {
      bookingListeners.delete(setUrl);
    };
  }, []);

  return { url, close: closeBookingPopup };
}

/**
 * Light marketing-page chrome: forces a white body + smooth anchor scrolling
 * (with padding for the fixed navbar) while mounted, restoring the app's
 * defaults on unmount (the admin panel is dark-by-default). Shared by the
 * one-page landing and the standalone section pages (/features, /pricing, …).
 */
export function useLandingChrome() {
  useEffect(() => {
    const root = document.documentElement;
    const prevScrollBehavior = root.style.scrollBehavior;
    const prevScrollPad = root.style.scrollPaddingTop;
    const prevBodyBg = document.body.style.backgroundColor;

    root.style.scrollBehavior = "smooth";
    root.style.scrollPaddingTop = "5rem"; // clear the fixed navbar on anchor jumps
    document.body.style.backgroundColor = "#ffffff";

    return () => {
      root.style.scrollBehavior = prevScrollBehavior;
      root.style.scrollPaddingTop = prevScrollPad;
      document.body.style.backgroundColor = prevBodyBg;
    };
  }, []);
}

/**
 * Scroll management for cross-page navigation (any real route change, as
 * opposed to a same-page SectionLink click, which scrolls manually itself):
 * jumps to the top of the page when the destination has no hash, or scrolls
 * to the element matching the hash when one is present — e.g. a mega-menu
 * item linking to "/features#monitoring" or "/#customer-stories". React
 * Router does neither on its own, so every page-level component that can be
 * a navigation target (LandingPage, SectionPage, IndustriesPage) calls this.
 */
export function useHashScroll() {
  const { hash } = useLocation();

  useEffect(() => {
    if (!hash) {
      window.scrollTo(0, 0);
      return;
    }
    const id = window.requestAnimationFrame(() => {
      document.querySelector(hash)?.scrollIntoView({ behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(id);
  }, [hash]);
}

/**
 * Adds `.is-visible` to the element the first time it scrolls into view, which
 * triggers the `.lp-reveal` CSS transition. One-shot per element. Respects
 * reduced-motion via the CSS (the class is harmless if animations are off).
 */
export function useReveal<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return ref;
}
