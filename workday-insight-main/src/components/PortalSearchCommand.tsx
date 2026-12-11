import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Command as CommandPrimitive } from "cmdk";
import { Search, type LucideIcon } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export interface SearchPage {
  to: string;
  icon: LucideIcon;
  label: string;
  description: string;
  category: string;
  /** Shown by default when the search box is empty (before the admin/HR types anything). */
  suggested?: boolean;
}

/**
 * Shared top-bar quick-nav. Results drop down directly under the search box
 * (no modal) — empty query shows pages flagged `suggested`; typing searches
 * all pages by name, description, and category. Toggles/focuses with
 * Ctrl/Cmd+K. Each portal (admin, HR, ...) passes its own page list.
 */
export function PortalSearchCommand({ pages }: { pages: SearchPage[] }) {
  const [open, setOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  const suggestedPages = useMemo(() => pages.filter((p) => p.suggested), [pages]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen(true);
        inputRef.current?.focus();
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // Click outside the search box / dropdown closes it.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const trimmed = query.trim().toLowerCase();
  const isSearching = trimmed.length > 0;
  const results = useMemo(() => {
    if (!isSearching) return suggestedPages;
    return pages.filter((p) =>
      p.label.toLowerCase().includes(trimmed) ||
      p.description.toLowerCase().includes(trimmed) ||
      p.category.toLowerCase().includes(trimmed)
    );
  }, [isSearching, trimmed, pages, suggestedPages]);

  const go = (to: string) => {
    setOpen(false);
    setMobileOpen(false);
    setQuery("");
    navigate(to);
  };

  return (
    <>
      {/* Desktop / tablet-landscape — inline bar, results drop down directly under it. */}
      <Command
        ref={containerRef}
        shouldFilter={false}
        className="relative hidden h-auto w-full overflow-visible rounded-md bg-transparent md:block"
      >
        <div
          className="flex w-full cursor-text items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm transition-colors focus-within:bg-background"
          onClick={() => inputRef.current?.focus()}
        >
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <CommandPrimitive.Input
            ref={inputRef}
            value={query}
            onValueChange={setQuery}
            onFocus={() => setOpen(true)}
            placeholder="Search or jump to..."
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <kbd className="hidden shrink-0 rounded border bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline-block">
            Ctrl K
          </kbd>
        </div>

        {open && (
          <div className="absolute left-0 top-full z-50 mt-1.5 w-full rounded-md border bg-popover text-popover-foreground shadow-md">
            <CommandList>
              <CommandEmpty className="py-6 text-center text-sm text-muted-foreground">No pages found.</CommandEmpty>
              <CommandGroup heading={isSearching ? "Pages" : "Suggested"}>
                {results.map((p) => (
                  <CommandItem
                    key={p.to}
                    value={p.to}
                    onSelect={() => go(p.to)}
                    className="items-start gap-3 py-2"
                  >
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border bg-muted/50">
                      <p.icon className="h-3.5 w-3.5" />
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block truncate text-sm font-medium">{p.label}</span>
                      <span className="block truncate text-xs text-muted-foreground">{p.description}</span>
                    </span>
                    <Badge variant="secondary" className="mt-0.5 shrink-0 text-[10px] font-normal">
                      {p.category}
                    </Badge>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>

            <div className="flex items-center justify-between gap-3 border-t px-3 py-1.5 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-3">
                <span className="flex items-center gap-1">
                  <kbd className="rounded border bg-muted px-1 py-0.5 text-[10px]">↑↓</kbd> navigate
                </span>
                <span className="flex items-center gap-1">
                  <kbd className="rounded border bg-muted px-1 py-0.5 text-[10px]">↵</kbd> open
                </span>
                <span className="flex items-center gap-1">
                  <kbd className="rounded border bg-muted px-1 py-0.5 text-[10px]">esc</kbd> close
                </span>
              </span>
              <span>{results.length} result{results.length === 1 ? "" : "s"}</span>
            </div>
          </div>
        )}
      </Command>

      {/* Mobile — a plain search icon; tapping it opens a centered popup instead of
          squeezing the full bar + dropdown into the narrow header. */}
      <Button
        variant="ghost"
        size="icon"
        className="h-9 w-9 shrink-0 md:hidden"
        aria-label="Search"
        onClick={() => setMobileOpen(true)}
      >
        <Search className="h-4 w-4" />
      </Button>
      <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
        <DialogContent className="top-[20%] translate-y-0 gap-0 overflow-hidden p-0 shadow-lg">
          <DialogTitle className="sr-only">Search</DialogTitle>
          <Command shouldFilter={false} className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group]]:px-2 [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-3">
            <CommandInput placeholder="Search or jump to..." value={query} onValueChange={setQuery} />
            <CommandList>
              <CommandEmpty>No pages found.</CommandEmpty>
              <CommandGroup heading={isSearching ? "Pages" : "Suggested"}>
                {results.map((p) => (
                  <CommandItem key={p.to} value={p.to} onSelect={() => go(p.to)}>
                    <p.icon className="mr-2 h-4 w-4 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{p.label}</p>
                      <p className="truncate text-xs text-muted-foreground">{p.description}</p>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  );
}
