import { useReveal } from "../hooks";

/** Centered eyebrow + title + optional subtitle, with a reveal-on-scroll.
 * `as` picks the heading tag: sections on the one-page landing stay h2, but a
 * standalone section page (/pricing, /faq, …) promotes its first section's
 * title to h1 — every page needs exactly one h1 for SEO and accessibility. */
export function SectionHeading({
  eyebrow,
  title,
  subtitle,
  className = "",
  as: Tag = "h2",
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  className?: string;
  as?: "h1" | "h2";
}) {
  const ref = useReveal<HTMLDivElement>();
  return (
    <div ref={ref} className={`lp-reveal mx-auto max-w-2xl text-center ${className}`}>
      {eyebrow && (
        <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-indigo-600">{eyebrow}</p>
      )}
      <Tag className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">{title}</Tag>
      {subtitle && <p className="mt-4 text-lg leading-relaxed text-slate-600">{subtitle}</p>}
    </div>
  );
}
