import type { ReactNode } from "react";
import { Link } from "react-router-dom";

type Variant = "primary" | "secondary" | "ghost" | "white";
type Size = "md" | "lg";

const base =
  "inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 disabled:opacity-60 disabled:pointer-events-none";

const variants: Record<Variant, string> = {
  primary:
    "bg-indigo-600 text-white shadow-lg shadow-indigo-600/20 hover:bg-indigo-700 hover:shadow-indigo-600/30 hover:-translate-y-0.5",
  secondary:
    "bg-white text-slate-800 ring-1 ring-inset ring-slate-200 hover:ring-slate-300 hover:bg-slate-50",
  ghost: "text-slate-600 hover:text-indigo-600 hover:bg-slate-100",
  white:
    "bg-white text-indigo-700 shadow-lg shadow-black/10 hover:bg-indigo-50 hover:-translate-y-0.5",
};

const sizes: Record<Size, string> = {
  md: "px-4 py-2.5 text-sm",
  lg: "px-6 py-3.5 text-base",
};

interface CommonProps {
  children: ReactNode;
  variant?: Variant;
  size?: Size;
  className?: string;
}

type Props =
  | (CommonProps & { to: string; href?: never; onClick?: never })
  | (CommonProps & { href: string; to?: never; onClick?: never })
  | (CommonProps & { onClick: () => void; to?: never; href?: never })
  | (CommonProps & { to?: never; href?: never; onClick?: never });

/**
 * One button styled four ways. Renders a router <Link> (`to`), an anchor for
 * in-page jumps (`href`), or a <button> (`onClick`) — whichever prop is given.
 */
export function LandingButton(props: Props) {
  const { children, variant = "primary", size = "md", className = "" } = props;
  const cls = `${base} ${variants[variant]} ${sizes[size]} ${className}`;

  if ("to" in props && props.to) {
    return (
      <Link to={props.to} className={cls}>
        {children}
      </Link>
    );
  }
  if ("href" in props && props.href) {
    return (
      <a href={props.href} className={cls}>
        {children}
      </a>
    );
  }
  return (
    <button type="button" onClick={"onClick" in props ? props.onClick : undefined} className={cls}>
      {children}
    </button>
  );
}
