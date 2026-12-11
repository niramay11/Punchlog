import { useEffect, useState, createContext, useContext, ReactNode } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { getCompanyBlockReason } from "@/lib/companyApproval";

type AppRole = Database["public"]["Enums"]["app_role"];

interface AuthContextType {
  session: Session | null;
  user: User | null;
  role: AppRole | null;
  profile: Database["public"]["Tables"]["profiles"]["Row"] | null;
  companyId: string | null;
  // Set only for admins whose company isn't approved/active yet (see
  // src/lib/companyApproval.ts). ProtectedRoute is the actual enforcement
  // point — this is just where it gets computed alongside role/profile.
  companyBlockReason: string | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  role: null,
  profile: null,
  companyId: null,
  companyBlockReason: null,
  loading: true,
  signOut: async () => {},
});

export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<AppRole | null>(null);
  const [profile, setProfile] = useState<Database["public"]["Tables"]["profiles"]["Row"] | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [companyBlockReason, setCompanyBlockReason] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(true);
  // True for the brief window between a fresh SIGNED_IN event and role/profile/
  // companyBlockReason resolving for it. Without this, a page reading `session`
  // right after sign-in/sign-up sees it true while role/companyBlockReason are
  // still the *previous* (usually null) values — long enough for a guard like
  // "if (session) navigate into the portal" to fire before we know the company
  // is actually approved, producing a visible flash into the app before the
  // real check catches up and signs back out.
  const [resolving, setResolving] = useState(false);

  const fetchUserData = async (userId: string) => {
    const [roleRes, profileRes] = await Promise.all([
      supabase.from("user_roles").select("role").eq("user_id", userId).single(),
      supabase.from("profiles").select("*").eq("user_id", userId).single(),
    ]);
    if (roleRes.data) setRole(roleRes.data.role);
    if (profileRes.data) {
      setProfile(profileRes.data);
      setCompanyId(profileRes.data.company_id ?? null);
    }

    // Only admins are gated on subscription/approval status — employees and
    // HR sign in under a company an admin already got approved.
    if (roleRes.data?.role === "admin" && profileRes.data?.company_id) {
      setCompanyBlockReason(await getCompanyBlockReason(profileRes.data.company_id));
    } else {
      setCompanyBlockReason(null);
    }
  };

  useEffect(() => {
    let mounted = true;

    // Live auth changes after the initial load (sign in / out / token refresh).
    // We deliberately DON'T toggle `initializing` here — that flag is owned by
    // the getSession() call below, which also waits for role + profile so that
    // `initializing === false` always means "role is known" on first load.
    // Without that, pages that gate on role (e.g. admin-only) briefly see
    // role === null on refresh and wrongly redirect to /monitoring.
    //
    // A genuinely fresh SIGNED_IN (sign-in/sign-up, not a background token
    // refresh — those already have correct role/companyBlockReason and
    // shouldn't flash a spinner) gets its own `resolving` flag instead, so
    // `loading` (initializing || resolving) covers both cases uniformly for
    // consumers.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setSession(session);
        setUser(session?.user ?? null);
        if (session?.user) {
          if (event === "SIGNED_IN") setResolving(true);
          setTimeout(() => {
            fetchUserData(session.user.id).finally(() => setResolving(false));
          }, 0);
        } else {
          setRole(null);
          setProfile(null);
          setCompanyId(null);
          setCompanyBlockReason(null);
          setResolving(false);
        }
      }
    );

    // Initial load / refresh: resolve session AND role/profile before clearing
    // `initializing`, so downstream guards never act on a half-loaded auth state.
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        setSession(session);
        setUser(session?.user ?? null);
        if (session?.user) {
          await fetchUserData(session.user.id);
        }
      } finally {
        if (mounted) setInitializing(false);
      }
    })();

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const signOut = async () => {
    await supabase.auth.signOut();
    setSession(null);
    setUser(null);
    setRole(null);
    setProfile(null);
    setCompanyId(null);
    setCompanyBlockReason(null);
    setResolving(false);
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        role,
        profile,
        companyId,
        companyBlockReason,
        loading: initializing || resolving,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
