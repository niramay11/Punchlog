import { ArrowRight, MessageCircleQuestion } from "lucide-react";
import { Link } from "react-router-dom";
import { Container } from "./Container";
import { SectionLink } from "./SectionLink";
import { useReveal } from "../hooks";
import { PRODUCT_MENU, type ProductMenuCategory, type MegaMenuItem } from "../content";
import { iconMap } from "../icons";

// One representative icon per PRODUCT_MENU category, for the section badge
// and the jump-nav — categories themselves don't carry an icon, only items do.
const CATEGORY_ICON: Record<string, string> = {
  "time-tracking": "Clock",
  "productivity-monitoring": "MonitorDot",
  "workforce-analytics": "BarChart3",
};

// Some PRODUCT_MENU items share the same legacy anchor (e.g. 3 different
// "productivity-monitoring" items all point at "#monitoring", mirroring the
// header's mega-menu). An id can only exist once in the DOM, so only the
// first item carrying a given anchor keeps it as a real scroll target —
// computed once from the static data, not per render.
const FIRST_ITEM_FOR_ANCHOR = new Map<string, string>();
for (const category of PRODUCT_MENU) {
  for (const item of category.items) {
    if (item.anchor && !FIRST_ITEM_FOR_ANCHOR.has(item.anchor)) {
      FIRST_ITEM_FOR_ANCHOR.set(item.anchor, item.title);
    }
  }
}

/**
 * Full feature list, organized exactly like the header's "Product" mega-menu:
 * one section per category (Time tracking / Productivity monitoring /
 * Workforce analytics), each rendered as a clean card grid of every real item
 * in that category — no mock screenshots or copy blocks, just the feature set.
 */
export function Showcase() {
  return (
    <section className="overflow-hidden bg-white pb-20 pt-4 sm:pb-28 sm:pt-6">
      <Container>
        <CategoryNav />

        <div className="mt-10 space-y-16 sm:mt-14 sm:space-y-20">
          {PRODUCT_MENU.map((category) => (
            <CategorySection key={category.id} category={category} />
          ))}
        </div>
      </Container>
    </section>
  );
}

/** Pill row for jumping straight to a category — same 3 labels as the header's
 * "Product" dropdown, so the page structure reads as the same taxonomy. */
function CategoryNav() {
  return (
    <nav
      aria-label="Jump to a feature category"
      className="flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-2"
    >
      {PRODUCT_MENU.map((category) => {
        const Icon = iconMap[CATEGORY_ICON[category.id]];
        return (
          <a
            key={category.id}
            href={`#${category.id}`}
            className="flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 transition-colors hover:bg-white hover:text-indigo-600 hover:shadow-sm"
          >
            {Icon && <Icon className="h-4 w-4 text-indigo-500" aria-hidden="true" />}
            {category.label}
          </a>
        );
      })}
    </nav>
  );
}

function CategorySection({ category }: { category: ProductMenuCategory }) {
  const headerRef = useReveal<HTMLDivElement>();
  const gridRef = useReveal<HTMLDivElement>();
  const Icon = iconMap[CATEGORY_ICON[category.id]];

  return (
    // No scroll-mt needed — useLandingChrome sets a global scroll-padding-top
    // that already clears the fixed navbar on any anchor jump.
    <div id={category.id}>
      <div ref={headerRef} className="lp-reveal mx-auto max-w-2xl text-center">
        {Icon && (
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
            <Icon className="h-6 w-6" />
          </span>
        )}
        <p className="mt-4 text-sm font-semibold uppercase tracking-wider text-indigo-600">{category.label}</p>
        <h2 className="mt-1 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">{category.headline}</h2>
        <p className="mt-4 text-lg leading-relaxed text-slate-600">{category.blurb}</p>
      </div>

      <div ref={gridRef} className="lp-reveal mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {category.items.map((item) => (
          <FeatureCard
            key={item.title}
            item={item}
            anchorId={item.anchor && FIRST_ITEM_FOR_ANCHOR.get(item.anchor) === item.title ? item.anchor.slice(1) : undefined}
          />
        ))}
      </div>

      <ContactCtaCard />
    </div>
  );
}

function FeatureCard({ item, anchorId }: { item: MegaMenuItem; anchorId?: string }) {
  const Icon = iconMap[item.icon];
  const className =
    "group relative flex h-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-sm transition-all duration-300 hover:-translate-y-1.5 hover:border-indigo-200/80 hover:shadow-xl hover:shadow-indigo-900/10";

  const inner = (
    <>
      {/* Decorative glow that blooms in on hover */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-8 -top-8 h-28 w-28 rounded-full bg-gradient-to-br from-indigo-100 to-violet-100 opacity-0 blur-2xl transition-opacity duration-300 group-hover:opacity-80"
      />

      {item.badge && (
        <span className="absolute right-5 top-5 rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
          {item.badge}
        </span>
      )}

      <span className="relative flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-lg shadow-indigo-500/25 transition-transform duration-300 group-hover:scale-110">
        {Icon && <Icon className="h-6 w-6" />}
      </span>

      <h3 className="relative mt-5 text-base font-bold text-slate-900">{item.title}</h3>
      <p className="relative mt-2 flex-1 text-sm leading-relaxed text-slate-500">{item.desc}</p>
    </>
  );

  return item.anchor ? (
    <SectionLink id={anchorId} href={`${item.href}${item.anchor}`} anchor={item.anchor} className={className}>
      {inner}
    </SectionLink>
  ) : (
    <Link id={anchorId} to={item.href} className={className}>
      {inner}
    </Link>
  );
}

/** Full-width closer under every category's grid — a low-pressure nudge to
 * contact sales for the items that don't resolve to a self-serve answer here. */
function ContactCtaCard() {
  return (
    <Link
      to="/contact/"
      className="group mt-5 flex flex-col items-center gap-4 rounded-2xl border-2 border-dashed border-indigo-200 bg-indigo-50/40 p-6 text-center transition-colors duration-300 hover:border-indigo-300 hover:bg-indigo-50 sm:flex-row sm:text-left"
    >
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white text-indigo-600 shadow-sm ring-1 ring-indigo-100">
        <MessageCircleQuestion className="h-6 w-6" />
      </span>
      <div className="flex-1">
        <h3 className="text-base font-bold text-slate-900">Want to learn more?</h3>
        <p className="mt-1 text-sm leading-relaxed text-slate-500">Talk to us about how this fits your team.</p>
      </div>
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors group-hover:bg-indigo-700">
        Contact us
        <ArrowRight className="h-3.5 w-3.5" />
      </span>
    </Link>
  );
}
