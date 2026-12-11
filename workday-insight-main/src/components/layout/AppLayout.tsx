import { ReactNode } from "react";
import { Building2 } from "lucide-react";
import { AppSidebar } from "./AppSidebar";
import { MobileNav } from "./MobileNav";
import { NotificationBell } from "@/components/NotificationBell";
import { ProfileMenu } from "@/components/ProfileMenu";
import { AdminSearchCommand } from "@/components/AdminSearchCommand";
import { AssistantWidget } from "@/components/assistant/AssistantWidget";
import { useCompanyBranding } from "@/hooks/useCompanyBranding";
import { useCompanyFeatures } from "@/hooks/useCompanyFeatures";

export function AppLayout({ children }: { children: ReactNode }) {
  const { data: branding, isLoading: brandingLoading } = useCompanyBranding();
  const { has: hasFeature } = useCompanyFeatures();

  return (
    <div className="min-h-screen bg-background">
      <AppSidebar />
      <main className="md:ml-16">
        {/* Company brand top bar — tenant name + logo, left-aligned + compact */}
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-background/80 px-3 backdrop-blur-sm sm:gap-2.5 sm:px-4 md:px-6">
          {/* Mobile-only hamburger — AppSidebar's rail hides itself below md.
              Must stay a non-fixed element: this header has backdrop-blur, which
              creates a containing block for `position: fixed` descendants and
              would break a fixed-positioned nav nested in here. */}
          <MobileNav />

          {branding?.logoUrl ? (
            <img
              src={branding.logoUrl}
              alt={branding.name ?? "Company logo"}
              className="h-9 w-9 shrink-0 rounded-md object-contain"
            />
          ) : (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border bg-muted/50">
              <Building2 className="h-5 w-5 text-muted-foreground" />
            </div>
          )}
          {/* Company name — logo alone carries the brand on mobile; full name returns once the sidebar rail does, at md */}
          {brandingLoading ? (
            <div className="hidden h-5 w-40 animate-pulse rounded bg-muted md:block" />
          ) : (
            <span className="hidden truncate text-lg font-semibold tracking-tight md:inline-block">
              {branding?.name ?? "Company"}
            </span>
          )}

          {/* Pushes the search icon + notifications + profile to the right edge on
              mobile; on desktop the search wrapper itself grows instead (see below). */}
          <div className="flex-1 md:hidden" />

          {/* Quick-nav search — jump to any admin page. Desktop gets a centered
              inline bar in the space between brand and the right-side icons;
              mobile gets just the icon button (rendered by AdminSearchCommand
              itself), kept snug against the icons that follow it. */}
          <div className="flex min-w-0 justify-center px-1 sm:px-6 md:flex-1">
            <div className="w-full max-w-md sm:max-w-xl">
              <AdminSearchCommand />
            </div>
          </div>

          {/* Right side: notifications + profile menu (theme + report + logout) */}
          <div className="flex items-center gap-1">
            <NotificationBell />
            <ProfileMenu />
          </div>
        </header>
        <div className="px-3 pt-4 pb-4 sm:px-4 md:px-8 md:pb-8">{children}</div>
      </main>

      {/* Punch — company-scoped AI chat assistant. Superadmin-controlled
          feature flag (companies.features): FAB only renders when enabled. */}
      {hasFeature("ai_chatbot") && <AssistantWidget />}
    </div>
  );
}
