import { BRAND } from "../content";

/**
 * Self-contained brand mark for the landing page: the PunchLog logo image,
 * optionally followed by the wordmark. The image has a transparent background
 * so it sits cleanly on the landing palette as well as dark surfaces.
 */
export function BrandLogo({
  size = 34,
  withWordmark = true,
  className = "",
}: {
  size?: number;
  withWordmark?: boolean;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <img
        src="/punchloglogo.png"
        alt={withWordmark ? "" : BRAND.name}
        aria-hidden={withWordmark || undefined}
        width={size}
        height={size}
        draggable={false}
        className="shrink-0 object-contain"
      />
      {withWordmark && (
        <span className="text-xl font-bold tracking-tight text-slate-900">{BRAND.name}</span>
      )}
    </span>
  );
}
