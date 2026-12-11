import { useMemo, useState } from "react";
import { Check, ChevronsUpDown, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface EmployeeOption {
  user_id: string;
  full_name: string | null;
}

interface EmployeeComboboxProps {
  options: EmployeeOption[];
  /** Selected user_id, or "all" for the "All Employees" sentinel. */
  value: string;
  onChange: (value: string) => void;
  className?: string;
  allLabel?: string;
  placeholder?: string;
  /** Shown in place of the label below the `sm` breakpoint, so a filter bar can
   * collapse to icon-only buttons on mobile instead of the full-width trigger. */
  icon?: LucideIcon;
}

/**
 * Searchable single-select for picking an employee (or "All Employees").
 * Drop-in replacement for the plain shadcn <Select> used as an employee
 * filter — the trigger keeps the same w-[200px] footprint so layouts are
 * unchanged, but the panel adds a type-to-filter search box (cmdk) which
 * scales past the handful of names a <Select> is comfortable with.
 */
export function EmployeeCombobox({
  options,
  value,
  onChange,
  className,
  allLabel = "All Employees",
  placeholder = "Search employee…",
  icon: Icon,
}: EmployeeComboboxProps) {
  const [open, setOpen] = useState(false);

  const sorted = useMemo(
    () =>
      options
        .filter((o) => o.full_name)
        .sort((a, b) => (a.full_name ?? "").localeCompare(b.full_name ?? "")),
    [options],
  );

  const selected = value === "all" ? null : sorted.find((o) => o.user_id === value);
  const label = selected?.full_name ?? allLabel;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn("w-[200px] justify-between font-normal", className)}
        >
          {Icon && <Icon className="h-4 w-4 shrink-0 sm:hidden" />}
          <span className={cn("truncate", Icon && "hidden sm:inline")}>{label}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[200px] p-0" align="start">
        <Command>
          <CommandInput placeholder={placeholder} />
          <CommandList>
            <CommandEmpty>No employee found.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value={allLabel}
                onSelect={() => {
                  onChange("all");
                  setOpen(false);
                }}
              >
                <Check className={cn("mr-2 h-4 w-4", value === "all" ? "opacity-100" : "opacity-0")} />
                {allLabel}
              </CommandItem>
              {sorted.map((o) => (
                <CommandItem
                  // Include the id so cmdk keeps distinct entries even when two
                  // employees share a name; search still matches on the name.
                  key={o.user_id}
                  value={`${o.full_name} ${o.user_id}`}
                  onSelect={() => {
                    onChange(o.user_id);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={cn("mr-2 h-4 w-4", value === o.user_id ? "opacity-100" : "opacity-0")}
                  />
                  <span className="truncate">{o.full_name}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
