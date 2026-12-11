import { Check } from "lucide-react";
import { Container } from "./Container";
import { SectionHeading } from "./SectionHeading";
import { LandingButton } from "./LandingButton";
import { useReveal } from "../hooks";
import { PRICING, PRICING_PLANS, PRICING_MATRIX_GROUPS, PRODUCT_MENU } from "../content";

// Shared column template for the full-breakdown grid (header + every row),
// so the sticky plan-name header always lines up with the rows below it.
// Hardcodes 3 plan columns, matching PRICING_PLANS (same assumption the
// plan-cards grid above makes with its own "md:grid-cols-3").
const PRICING_GRID_COLS = "grid grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))]";

function MatrixCell({ value }: { value: boolean | string }) {
  if (value === true) {
    return (
      <span className="mx-auto flex h-6 w-6 items-center justify-center rounded-full ring-1 ring-inset ring-indigo-200">
        <Check className="h-3.5 w-3.5 text-indigo-600" />
      </span>
    );
  }
  if (value === false) {
    return <span className="text-slate-300">–</span>;
  }
  return <span className="text-sm font-medium text-slate-700">{value}</span>;
}

export function Pricing({ headingAs }: { headingAs?: "h1" | "h2" }) {
  const ref = useReveal<HTMLDivElement>();
  const tableRef = useReveal<HTMLDivElement>();
  return (
    <section id="pricing" className="bg-slate-50 py-20 sm:py-28">
      <Container>
        <SectionHeading as={headingAs} eyebrow="Pricing" title={PRICING.heading} subtitle={PRICING.subtitle} />

        {/* Plan cards — price + one-line positioning + CTA. The row-by-row
            breakdown lives in the matrix table below instead of being
            repeated here. Mobile: a horizontal snap-scroll strip (same
            pattern as Showcase); md+: the classic 3-column grid. */}
        <div
          ref={ref}
          className="lp-reveal -mx-5 mt-12 flex snap-x snap-mandatory gap-6 overflow-x-auto px-5 pb-4 sm:-mx-6 sm:px-6 md:mx-auto md:grid md:max-w-5xl md:grid-cols-3 md:overflow-visible md:px-0 md:pb-0"
        >
          {PRICING_PLANS.map((plan) => (
            <div
              key={plan.name}
              className={`flex w-[85%] shrink-0 snap-center flex-col rounded-3xl border bg-white p-8 shadow-xl shadow-indigo-900/5 sm:w-[70%] md:w-auto md:shrink ${
                plan.popular ? "border-indigo-300 ring-2 ring-indigo-100" : "border-slate-200"
              }`}
            >
              <div className="flex items-center justify-between">
                <p className="text-lg font-bold text-slate-900">{plan.name}</p>
                {plan.popular && (
                  <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-700">
                    Hot
                  </span>
                )}
              </div>

              <p className="mt-4 flex items-baseline gap-1">
                <span className="text-4xl font-bold tracking-tight text-slate-900">${plan.price}</span>
                <span className="text-sm text-slate-500">/ seat / mo</span>
              </p>

              <p className="mt-4 flex-1 text-sm text-slate-600">{plan.blurb}</p>

              <LandingButton href="#contact" variant={plan.popular ? "primary" : "secondary"} size="lg" className="mt-8 w-full">
                {PRICING.cta} {plan.name}
              </LandingButton>
            </div>
          ))}
        </div>

        {/* Full breakdown — grouped into the same 3 sections as the header's
            "Product" mega-menu (Time tracking / Productivity monitoring /
            Workforce analytics) instead of one flat table, with the plan
            names pinned under the navbar while scrolling through them —
            mirrors how Hubstaff's full plan-comparison page is laid out.
            Built as a CSS grid rather than a <table> inside an
            overflow-x-auto wrapper: an ancestor with any overflow other than
            visible silently breaks position:sticky on its descendants, which
            is exactly what kept this header from sticking under a scrollable
            table. The grid shrinks instead of scrolling horizontally on
            narrow screens, so there's no overflow ancestor to fight. */}
        <div
          ref={tableRef}
          className="lp-reveal mx-auto mt-16 max-w-5xl rounded-2xl border border-slate-200 bg-white"
        >
          <div className={`sticky top-16 z-20 ${PRICING_GRID_COLS} items-center gap-2 rounded-t-2xl border-b border-slate-200 bg-white/95 px-4 py-4 backdrop-blur sm:gap-4 sm:px-6`}>
            <p className="text-sm font-semibold text-slate-900">Full plan comparison</p>
            {PRICING_PLANS.map((plan) => (
              <div key={plan.name} className="text-center">
                <p className="text-sm font-bold text-slate-900">{plan.name}</p>
                <p className="text-xs text-slate-500">
                  ${plan.price}
                  <span className="hidden sm:inline"> /seat/mo</span>
                </p>
              </div>
            ))}
          </div>

          {PRICING_MATRIX_GROUPS.map((group) => {
            const category = PRODUCT_MENU.find((c) => c.id === group.categoryId);
            return (
              <div key={group.categoryId}>
                <div className="border-t border-slate-200 bg-slate-50/80 px-4 pb-4 pt-6 sm:px-6">
                  <p className="text-sm font-bold text-slate-900">{category?.label}</p>
                  {category?.blurb && <p className="mt-0.5 text-xs text-slate-500">{category.blurb}</p>}
                </div>
                {group.rows.map((row, i) => (
                  <div
                    key={row.label}
                    className={`${PRICING_GRID_COLS} items-center gap-2 px-4 py-3.5 sm:gap-4 sm:px-6 ${
                      i % 2 === 1 ? "bg-slate-50/60" : ""
                    }`}
                  >
                    <p className="text-sm text-slate-700">{row.label}</p>
                    {row.included.map((value, j) => (
                      <div key={PRICING_PLANS[j].name} className="text-center">
                        <MatrixCell value={value} />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </Container>
    </section>
  );
}
