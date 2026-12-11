import type { MouseEvent, ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";

interface SectionLinkProps {
  /** Real route (e.g. "/pricing") — what crawlers, new tabs and non-home pages get. */
  href: string;
  /** Section id on the one-page landing (e.g. "#pricing") for the scroll behavior. */
  anchor: string;
  className?: string;
  id?: string;
  "aria-label"?: string;
  /** Extra click work (e.g. closing the mobile menu) — runs for both behaviors. */
  onNavigate?: () => void;
  children: ReactNode;
}

/**
 * Nav link that points at a real URL so Google sees /pricing, /faq, … as
 * distinct pages (a prerequisite for sitelinks), while keeping the original
 * one-page experience: on "/" a plain click smooth-scrolls to the section
 * instead of navigating. Modified clicks (ctrl/cmd, middle) still open the
 * standalone page in a new tab.
 */
export function SectionLink({ href, anchor, className, onNavigate, children, ...rest }: SectionLinkProps) {
  const { pathname } = useLocation();

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    onNavigate?.();
    if (pathname !== "/") return;
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const target = document.querySelector(anchor);
    if (!target) return;
    e.preventDefault();
    window.history.replaceState(null, "", anchor === "#top" ? "/" : `/${anchor}`);
    target.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <Link to={href} className={className} onClick={handleClick} {...rest}>
      {children}
    </Link>
  );
}
