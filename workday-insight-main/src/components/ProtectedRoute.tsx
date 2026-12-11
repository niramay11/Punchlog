import { useEffect } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { session, loading, role, companyBlockReason, signOut } = useAuth();

  // The real enforcement point for the "company pending approval" gate — not
  // just the Auth.tsx sign-in form. A session can land here without ever
  // going through that form's submit handler (e.g. signUp() returning an
  // active session directly), so this is the only place guaranteed to run.
  useEffect(() => {
    if (!loading && session && role === "admin" && companyBlockReason) {
      signOut();
    }
  }, [loading, session, role, companyBlockReason, signOut]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/auth" replace />;
  }

  // Only admins can access the portal
  if (role && role !== "admin") {
    return <Navigate to="/auth" replace />;
  }

  if (companyBlockReason) {
    return <Navigate to={`/auth?blocked=${encodeURIComponent(companyBlockReason)}`} replace />;
  }

  return <>{children}</>;
}
