import { cn } from "@/lib/utils";

interface PunchLogLogoProps {
  className?: string;
  size?: number;
  /** Sets the mark on a white rounded chip — the purple logo needs it to stay
   * legible on dark-theme surfaces (sidebars, dark headers). */
  chip?: boolean;
}

export function PunchLogLogo({ className, size = 36, chip = false }: PunchLogLogoProps) {
  const img = (
    <img
      src="/punchloglogo.png"
      alt="PunchLog"
      width={size}
      height={size}
      draggable={false}
      className={cn("shrink-0 object-contain", !chip && className)}
    />
  );
  if (!chip) return img;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-lg bg-white p-1.5 shadow-sm ring-1 ring-black/10",
        className
      )}
    >
      {img}
    </span>
  );
}
