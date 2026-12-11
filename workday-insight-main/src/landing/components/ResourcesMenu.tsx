import { useEffect, useRef, useState } from "react";
import { ChevronDown, Layers, Mail, Phone } from "lucide-react";
import { RESOURCES_MENU, OTHER_PRODUCTS, TALK_TO_US } from "../content";
import { ItemRow } from "./MegaMenuItemRow";
import { Container } from "./Container";

const COLUMN_HEADER_CLASS = "border-b border-slate-200 pb-2 text-xs font-bold uppercase tracking-wide text-slate-900";

/**
 * "Company" mega-menu — 3 columns: the flat resource list (About us, FAQ,
 * Contact, Blog), other products from the same maker, and how to reach us.
 * Click-only: hovering the trigger does nothing, it opens only on click and
 * stays open until you click it again, click outside, hit Escape, or pick
 * an item.
 */
export function ResourcesMenu() {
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
        Company
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="fixed inset-x-0 top-16 z-50 border-b border-slate-200 bg-white shadow-2xl shadow-indigo-900/10">
          <Container className="grid grid-cols-3 gap-8 py-6">
            {/* Company */}
            <div>
              <p className={COLUMN_HEADER_CLASS}>Company</p>
              <div className="mt-2 space-y-0.5">
                {RESOURCES_MENU.map((item) => (
                  <ItemRow key={item.title} item={item} onNavigate={close} />
                ))}
              </div>
            </div>

            {/* Other products — links out to the product's own site, or a
                "Coming soon" badge for ones with no live site yet. */}
            <div>
              <p className={COLUMN_HEADER_CLASS}>Other products</p>
              <div className="mt-2 space-y-1">
                {OTHER_PRODUCTS.map((product) =>
                  product.href ? (
                    <a
                      key={product.name}
                      href={product.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2.5 rounded-xl p-3 text-sm font-bold text-slate-800 transition-colors hover:bg-slate-50 hover:text-indigo-600"
                    >
                      <Layers className="h-4 w-4 shrink-0 text-indigo-500" aria-hidden="true" />
                      {product.name}
                    </a>
                  ) : (
                    <div
                      key={product.name}
                      className="flex items-center gap-2.5 rounded-xl p-3 text-sm font-bold text-slate-400"
                    >
                      <Layers className="h-4 w-4 shrink-0 text-slate-300" aria-hidden="true" />
                      {product.name}
                      {product.comingSoon && (
                        <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                          Coming soon
                        </span>
                      )}
                    </div>
                  ),
                )}
              </div>
            </div>

            {/* Talk to us */}
            <div>
              <p className={COLUMN_HEADER_CLASS}>Talk to us</p>
              <div className="mt-2 space-y-0.5">
                <a
                  href={`mailto:${TALK_TO_US.enquiryEmail}`}
                  className="group flex items-start gap-3 rounded-xl p-3 text-left transition-colors hover:bg-slate-50"
                >
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 transition-colors group-hover:bg-indigo-100">
                    <Mail className="h-4 w-4" />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-slate-800">For enquiries</span>
                    <span className="mt-0.5 block text-xs leading-snug text-slate-500">{TALK_TO_US.enquiryEmail}</span>
                  </span>
                </a>
                <a
                  href={`tel:${TALK_TO_US.phone}`}
                  className="group flex items-start gap-3 rounded-xl p-3 text-left transition-colors hover:bg-slate-50"
                >
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 transition-colors group-hover:bg-indigo-100">
                    <Phone className="h-4 w-4" />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-slate-800">Call us on</span>
                    <span className="mt-0.5 block text-xs leading-snug text-slate-500">{TALK_TO_US.phone}</span>
                  </span>
                </a>
              </div>
            </div>
          </Container>
        </div>
      )}
    </div>
  );
}

/** Mobile rendering — a single-level disclosure inside the slide-down nav sheet. */
export function ResourcesMenuMobile({ onNavigate }: { onNavigate: () => void }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="border-b border-slate-100 pb-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-base font-medium text-slate-700 hover:bg-slate-100"
      >
        Company
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="mt-1 space-y-4 px-3 pb-2">
          <div className="space-y-0.5">
            {RESOURCES_MENU.map((item) => (
              <ItemRow key={item.title} item={item} onNavigate={onNavigate} />
            ))}
          </div>

          <div>
            <p className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Other products</p>
            <div className="mt-1 space-y-0.5">
              {OTHER_PRODUCTS.map((product) =>
                product.href ? (
                  <a
                    key={product.name}
                    href={product.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-bold text-slate-800 hover:bg-slate-100"
                  >
                    <Layers className="h-4 w-4 shrink-0 text-indigo-500" aria-hidden="true" />
                    {product.name}
                  </a>
                ) : (
                  <div
                    key={product.name}
                    className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-bold text-slate-400"
                  >
                    <Layers className="h-4 w-4 shrink-0 text-slate-300" aria-hidden="true" />
                    {product.name}
                    {product.comingSoon && (
                      <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        Coming soon
                      </span>
                    )}
                  </div>
                ),
              )}
            </div>
          </div>

          <div>
            <p className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Talk to us</p>
            <div className="mt-1 space-y-0.5">
              <a
                href={`mailto:${TALK_TO_US.enquiryEmail}`}
                className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
              >
                <Mail className="h-4 w-4 shrink-0 text-indigo-500" aria-hidden="true" />
                <span>
                  <span className="block font-semibold text-slate-800">For enquiries</span>
                  <span className="block text-xs text-slate-500">{TALK_TO_US.enquiryEmail}</span>
                </span>
              </a>
              <a
                href={`tel:${TALK_TO_US.phone}`}
                className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-100"
              >
                <Phone className="h-4 w-4 shrink-0 text-indigo-500" aria-hidden="true" />
                <span>
                  <span className="block font-semibold text-slate-800">Call us on</span>
                  <span className="block text-xs text-slate-500">{TALK_TO_US.phone}</span>
                </span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
