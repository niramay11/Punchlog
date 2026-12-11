import { Container } from "./Container";
import type { LegalSection } from "../legalContent";

/**
 * Plain prose renderer for Terms of Service / Privacy Policy — no marketing
 * chrome, just a readable article. Always the h1 for its page (these have no
 * one-page-landing equivalent, unlike the other SectionPage components).
 */
export function LegalContent({
  title,
  lastUpdated,
  sections,
}: {
  title: string;
  lastUpdated: string;
  sections: LegalSection[];
}) {
  return (
    <section className="bg-white py-16 sm:py-20">
      <Container className="max-w-3xl">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">{title}</h1>
        <p className="mt-2 text-sm text-slate-400">Last updated: {lastUpdated}</p>

        <div className="mt-10 space-y-8">
          {sections.map((s) => (
            <div key={s.heading}>
              <h2 className="text-lg font-semibold text-slate-900">{s.heading}</h2>
              <div className="mt-2 space-y-3">
                {s.paragraphs.map((p, i) => (
                  <p key={i} className="text-sm leading-relaxed text-slate-600">
                    {p}
                  </p>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Container>
    </section>
  );
}
