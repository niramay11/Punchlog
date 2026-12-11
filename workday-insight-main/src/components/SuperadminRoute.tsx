// Guards /superadmin/* routes. Replaced the legacy hardcoded-password
// gate (worthless since the password lived in the JS bundle) with a
// proper Supabase auth + role check:
//   * Not signed in            → /auth
//   * Signed in but not        → /  (sent home, doesn't reveal the route exists)
//     role='superadmin'
//   * Signed in as superadmin  → renders children
//
// The role check happens client-side here for UX; every superadmin-api
// and admin-api endpoint also re-verifies on the server, so a hand-
// crafted request still can't bypass.

import { Navigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";

export function SuperadminRoute({ children }: { children: React.ReactNode }) {
  const { session, role, loading } = useAuth();

  // Two distinct loading states to wait through before deciding:
  //   1. `loading` — initial session restore not finished.
  //   2. session present but role === null — the user_roles fetch in
  //      useAuth runs in a setTimeout(0) after the auth-state change,
  //      so right after sign-in we briefly have a session with no role
  //      yet. Without this guard, the role !== "superadmin" check below
  //      fires and bounces the user back to /, requiring a second login.
  if (loading || (session && role === null)) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!session) return <Navigate to="/auth" replace />;
  if (role !== "superadmin") return <Navigate to="/" replace />;

  return <>{children}</>;
}
