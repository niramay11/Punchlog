import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import type { MegaMenuItem } from "../content";
import { iconMap } from "../icons";
import { SectionLink } from "./SectionLink";

/**
 * One icon + title + description row, shared by the Product and Solutions
 * mega-menus. Renders a SectionLink (same-page smooth scroll on "/", real
 * navigation + hash-scroll elsewhere) when the item has an `anchor`, or a
 * plain route Link otherwise. Pass `interactive={false}` to render it as
 * plain display copy instead — used by the Product menu, where only the
 * category rail and the "Book a demo" CTA should be clickable, not the
 * individual feature rows.
 */
export function ItemRow({
  item,
  onNavigate,
  interactive = true,
}: {
  item: MegaMenuItem;
  onNavigate: () => void;
  interactive?: boolean;
}) {
  const Icon = iconMap[item.icon];
  const inner = (
    <>
      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 transition-colors group-hover:bg-indigo-100">
        {Icon && <Icon className="h-4 w-4" />}
      </span>
      <span>
        <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
          {item.title}
          {item.badge && (
            <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
              {item.badge}
            </span>
          )}
        </span>
        <span className="mt-0.5 block text-xs leading-snug text-slate-500">{item.desc}</span>
      </span>
    </>
  );

  if (!interactive) {
    return <div className="flex items-start gap-3 rounded-xl p-3 text-left">{inner}</div>;
  }

  const className = "group flex items-start gap-3 rounded-xl p-3 text-left transition-colors hover:bg-slate-50";

  return item.anchor ? (
    <SectionLink href={`${item.href}${item.anchor}`} anchor={item.anchor} onNavigate={onNavigate} className={className}>
      {inner}
    </SectionLink>
  ) : (
    <Link to={item.href} onClick={onNavigate} className={className}>
      {inner}
    </Link>
  );
}

/** "View more industries" row — shown under the truncated By-industry list in
 * the Solutions mega-menu (desktop + mobile) and the footer's mirror of it.
 * Default styling matches the dropdown's item rows; pass `className` to fit
 * a different context (e.g. the footer's plain link list). */
export function ViewMoreIndustriesLink({
  onNavigate,
  className = "group flex items-center gap-1.5 rounded-xl p-3 text-sm font-semibold text-indigo-600 transition-colors hover:bg-slate-50 hover:text-indigo-700",
}: {
  onNavigate: () => void;
  className?: string;
}) {
  return (
    <Link to="/industries/" onClick={onNavigate} className={className}>
      View more industries
      <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
    </Link>
  );
}
