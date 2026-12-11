import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { PRODUCT_MENU, PRODUCT_MENU_DEMO, BOOKING_URL } from "../content";
import { openBookingPopup } from "../hooks";
import { ItemRow } from "./MegaMenuItemRow";
import { SectionLink } from "./SectionLink";
import { Container } from "./Container";

/**
 * "Product" mega-menu — Hubstaff-style full view: a left rail of categories,
 * a headline + linked feature grid for the active category, and a promo
 * panel with a demo screenshot. Click-only: hovering the trigger does
 * nothing, it opens only on click and stays open until you click it again,
 * click outside, hit Escape, or pick an item.
 */
export function ProductMenu() {
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState(PRODUCT_MENU[0].id);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onClickOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClickOutside);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClickOutside);
    };
  }, [open]);

  const active = PRODUCT_MENU.find((c) => c.id === activeId) ?? PRODUCT_MENU[0];
  const close = () => setOpen(false);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex items-center gap-1 rounded-lg px-3 py-2 text-base font-bold text-slate-600 transition-colors hover:text-indigo-600"
      >
        Product
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="fixed inset-x-0 top-16 z-50 border-b border-slate-200 bg-white shadow-2xl shadow-indigo-900/10">
          <Container className="grid grid-cols-[260px_1fr_320px]">
            {/* Category rail */}
            <div className="border-r border-slate-100 bg-slate-50/60 p-6">
              {PRODUCT_MENU.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onMouseEnter={() => setActiveId(cat.id)}
                  onClick={() => setActiveId(cat.id)}
                  className={`flex w-full items-center justify-between gap-2 whitespace-nowrap rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition-colors ${
                    cat.id === activeId
                      ? "bg-white text-indigo-700 shadow-sm ring-1 ring-slate-200"
                      : "text-slate-600 hover:bg-white/70 hover:text-slate-900"
                  }`}
                >
                  {cat.label}
                  {cat.id === activeId && <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
                </button>
              ))}
            </div>

            {/* Items grid — full view: headline + description for the active
                category, then its features as real links, then a link out to
                the full features page. */}
            <div className="flex flex-col p-6">
              {active.anchor ? (
                <SectionLink
                  href={`${active.href}${active.anchor}`}
                  anchor={active.anchor}
                  onNavigate={close}
                  className="group flex items-center gap-1 text-sm font-bold text-slate-900 hover:text-indigo-600"
                >
                  {active.headline}
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </SectionLink>
              ) : (
                <Link
                  to={active.href}
                  onClick={close}
                  className="group flex items-center gap-1 text-sm font-bold text-slate-900 hover:text-indigo-600"
                >
                  {active.headline}
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </Link>
              )}
              <p className="mt-1 text-xs text-slate-500">{active.blurb}</p>

              <div className="mt-3 grid grid-cols-2 content-start gap-1 border-t border-slate-100 pt-3">
                {active.items.map((item) => (
                  <ItemRow key={item.title} item={item} onNavigate={close} />
                ))}
              </div>

              <Link
                to="/features/"
                onClick={close}
                className="group mt-2 flex items-center gap-1.5 self-start rounded-xl px-3 py-2 text-sm font-semibold text-indigo-600 hover:bg-slate-50 hover:text-indigo-700"
              >
                See all features
                <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
              </Link>
            </div>

            {/* Promo panel */}
            <div className="flex flex-col gap-3 bg-slate-50/60 p-6">
              <div>
                <p className="text-sm font-bold text-slate-900">{PRODUCT_MENU_DEMO.title}</p>
                <p className="mt-1 text-xs text-slate-600">{PRODUCT_MENU_DEMO.desc}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  close();
                  openBookingPopup(BOOKING_URL);
                }}
                className="group flex items-center gap-1.5 text-sm font-semibold text-indigo-600 hover:text-indigo-700"
              >
                {PRODUCT_MENU_DEMO.ctaLabel}
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </button>
              <img
                src={PRODUCT_MENU_DEMO.image}
                alt={PRODUCT_MENU_DEMO.imageAlt}
                loading="lazy"
                className="rounded-xl border border-slate-200 shadow-sm"
              />
            </div>
          </Container>
        </div>
      )}
    </div>
  );
}

/** Mobile rendering — a single-level disclosure inside the slide-down nav sheet. */
export function ProductMenuMobile({ onNavigate }: { onNavigate: () => void }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="border-b border-slate-100 pb-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-base font-medium text-slate-700 hover:bg-slate-100"
      >
        Product
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="mt-1 space-y-4 px-3 pb-2">
          {PRODUCT_MENU.map((cat) => (
            <div key={cat.id}>
              <p className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{cat.label}</p>
              <div className="mt-1 space-y-0.5">
                {cat.items.map((item) => (
                  <ItemRow key={item.title} item={item} onNavigate={onNavigate} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
