import { useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { Menu, LogOut } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";
import { PunchLogLogo } from "@/components/PunchLogLogo";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { NAV } from "./SuperadminLayout";

/** Hamburger + full-label drawer nav, shown below the `md` breakpoint where SuperadminLayout's rail (nav + notif bell + sign out) hides itself. */
export function SuperadminMobileNav() {
  const location = useLocation();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate("/auth");
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="md:hidden shrink-0" aria-label="Open menu">
          <Menu className="h-5 w-5" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-52 flex flex-col gap-0 p-0">
        <SheetTitle className="flex items-center gap-2 h-14 shrink-0 border-b px-4">
          <PunchLogLogo size={24} />
          <span className="font-semibold">PunchLog</span>
        </SheetTitle>
        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {NAV.map(({ to, icon: Icon, label }) => {
            const active = location.pathname === to;
            return (
              <NavLink
                key={to}
                to={to}
                onClick={() => setOpen(false)}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {label}
              </NavLink>
            );
          })}
        </nav>
        <div className="border-t p-3 space-y-2">
          <div className="flex items-center gap-2.5 px-1">
            <div className="h-8 w-8 shrink-0 rounded-full bg-primary/10 flex items-center justify-center text-sm font-semibold text-primary">
              {profile?.full_name?.charAt(0) ?? "S"}
            </div>
            <p className="truncate text-sm font-medium">{profile?.full_name ?? "Superadmin"}</p>
          </div>
          <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground hover:text-destructive" onClick={handleSignOut}>
            <LogOut className="mr-2 h-4 w-4" /> Sign out
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
