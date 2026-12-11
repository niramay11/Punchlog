import { X } from "lucide-react";

/** Small removable filter pill with an X. Used by the list/report screens
 * to show active filters that can each be cleared individually. */
export function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border bg-muted/50 py-0.5 pl-2.5 pr-1 text-xs">
      {label}
      <button
        onClick={onClear}
        aria-label={`Remove filter: ${label}`}
        className="rounded-full p-0.5 text-muted-foreground hover:bg-muted-foreground/20 hover:text-foreground"
      >
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}
