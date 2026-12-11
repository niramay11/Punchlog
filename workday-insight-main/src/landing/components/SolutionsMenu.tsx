import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ArrowRight, Quote } from "lucide-react";
import { SOLUTIONS_MENU, TESTIMONIALS } from "../content";
import { ItemRow, ViewMoreIndustriesLink } from "./MegaMenuItemRow";
import { Container } from "./Container";

/** The industry column is longer than what a dropdown should show at once —
 * truncate it here and let "View more" (/industries) carry the rest. */
const INDUSTRY_PREVIEW_COUNT = 3;

const story = TESTIMONIALS[0];
// Short excerpt for the compact promo panel, derived from the real quote
// (not a separately hand-typed copy) so it can't drift out of sync with it.
const storySnippet = story.quote.split("—")[0].trim();

/**
 * "Solutions" mega-menu — flat columns (By industry / By workforce), unlike
 * Product's rail-and-switch layout, since every column is meant to be visible
 * at once (Hubstaff's own Solutions dropdown works the same way). Click-only:
 * hovering the trigger does nothing, it opens only on click and stays open
 * until you click it again, click outside, hit Escape, or pick an item.
 */
export function SolutionsMenu() {
  const [open, setOpen] = useState(false);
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

  const close = () => setOpen(false);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex items-center gap-1 rounded-lg px-3 py-2 text-base font-bold text-slate-600 transition-colors hover:text-indigo-600"
      >
        Solutions
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="fixed inset-x-0 top-16 z-50 border-b border-slate-200 bg-white shadow-2xl shadow-indigo-900/10">
          <Container className="grid grid-cols-[1fr_1fr_320px]">
            {SOLUTIONS_MENU.map((col) => {
              const isIndustry = col.id === "industry";
              const items = isIndustry ? col.items.slice(0, INDUSTRY_PREVIEW_COUNT) : col.items;
              return (
                <div key={col.id} className="p-6">
                  <p className="px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">{col.label}</p>
                  <div className="mt-1 space-y-1">
                    {items.map((item) => (
                      <ItemRow key={item.title} item={item} onNavigate={close} interactive={false} />
                    ))}
                    {isIndustry && <ViewMoreIndustriesLink onNavigate={close} />}
                  </div>
                </div>
              );
            })}

            {/* Customer stories promo panel */}
            <div className="flex flex-col justify-between gap-4 border-l border-slate-100 bg-slate-50/60 p-6">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Customer stories</p>
                <div className="mt-2 flex items-center gap-2">
                  <Quote className="h-4 w-4 shrink-0 text-indigo-400" />
                  <p className="text-sm italic text-slate-600">"{storySnippet}…"</p>
                </div>
                <p className="mt-1.5 text-xs font-medium text-slate-400">{story.role}, {story.company}</p>
              </div>
              <Link
                to="/#customer-stories"
                onClick={close}
                className="group flex items-center gap-1.5 text-sm font-semibold text-indigo-600 hover:text-indigo-700"
              >
                View stories
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </Link>
            </div>
          </Container>
        </div>
      )}
    </div>
  );
}

/** Mobile rendering — a single-level disclosure inside the slide-down nav sheet. */
export function SolutionsMenuMobile({ onNavigate }: { onNavigate: () => void }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="border-b border-slate-100 pb-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-base font-medium text-slate-700 hover:bg-slate-100"
      >
        Solutions
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="mt-1 space-y-4 px-3 pb-2">
          {SOLUTIONS_MENU.map((col) => {
            const isIndustry = col.id === "industry";
            const items = isIndustry ? col.items.slice(0, INDUSTRY_PREVIEW_COUNT) : col.items;
            return (
              <div key={col.id}>
                <p className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{col.label}</p>
                <div className="mt-1 space-y-0.5">
                  {items.map((item) => (
                    <ItemRow key={item.title} item={item} onNavigate={onNavigate} />
                  ))}
                  {isIndustry && <ViewMoreIndustriesLink onNavigate={onNavigate} />}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
