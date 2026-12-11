import { Link } from "react-router-dom";
import { ArrowRight, Check, Sparkles } from "lucide-react";
import { Container } from "./Container";
import { SectionHeading } from "./SectionHeading";
import { useReveal } from "../hooks";
import { COMPARISON, COMPARISON_MATRIX } from "../content";
import { iconMap } from "../icons";

/** Renders a matrix cell: `true` → check, `false` → dash, string → label.
 * `highlight` tints it for the PunchLog column so it reads as the clear pick. */
function ComparisonCell({ value, highlight }: { value: boolean | string; highlight?: boolean }) {
  if (value === true) {
    return (
      <span
        className={`mx-auto flex h-6 w-6 items-center justify-center rounded-full ${
          highlight ? "bg-indigo-600" : "ring-1 ring-inset ring-slate-200"
        }`}
      >
        <Check className={`h-3.5 w-3.5 ${highlight ? "text-white" : "text-slate-400"}`} />
      </span>
    );
  }
  if (value === false) {
    return <span className="text-slate-300">–</span>;
  }
  return <span className={`text-sm font-medium ${highlight ? "text-indigo-700" : "text-slate-600"}`}>{value}</span>;
}

export function ProblemSolution({ headingAs }: { headingAs?: "h1" | "h2" }) {
  const revealRef = useReveal<HTMLDivElement>();

  return (
    <section id="why-choose-us" className="bg-white py-20 sm:py-24">
      <Container>
        <SectionHeading as={headingAs} eyebrow={COMPARISON.eyebrow} title={COMPARISON.title} subtitle={COMPARISON.subtitle} />

        {/* Module-by-module comparison table — the section's proof point for
            buyers doing due diligence, in place of the old before/after
            image slider. PunchLog's column is the highlighted "clear pick". */}
        <div
          ref={revealRef}
          className="lp-reveal mx-auto mt-14 max-w-5xl overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xl shadow-indigo-900/5"
        >
          <table className="w-full min-w-[760px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-100">
                <th scope="col" className="p-5 font-semibold text-slate-900">
                  Module / feature
                </th>
                {COMPARISON.columns.map((col, i) => (
                  <th
                    key={col}
                    scope="col"
                    className={`p-5 text-center font-semibold ${i === 0 ? "bg-indigo-50/80 text-indigo-700" : "text-slate-900"}`}
                  >
                    {i === 0 ? (
                      <span className="inline-flex items-center justify-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5" />
                        {col}
                      </span>
                    ) : (
                      col
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {COMPARISON_MATRIX.map((row, i) => {
                const Icon = iconMap[row.icon];
                return (
                  <tr key={row.label} className={i % 2 === 1 ? "bg-slate-50/60" : undefined}>
                    <th scope="row" className="p-5 font-normal text-slate-700">
                      <span className="flex items-center gap-2.5">
                        {Icon && <Icon className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />}
                        {row.label}
                      </span>
                    </th>
                    {row.values.map((value, j) => (
                      <td key={COMPARISON.columns[j]} className={`p-5 text-center ${j === 0 ? "bg-indigo-50/50" : ""}`}>
                        <ComparisonCell value={value} highlight={j === 0} />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-8 flex justify-center">
          <Link
            to="/auth?mode=register"
            className="group/cta inline-flex items-center gap-2 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-600/30 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-indigo-600/50 sm:px-6 sm:py-3.5"
          >
            Start tracking productivity
            <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover/cta:translate-x-1" />
          </Link>
        </div>
      </Container>
    </section>
  );
}
