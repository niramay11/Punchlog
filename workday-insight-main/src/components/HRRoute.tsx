import { Navigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";

export function HRRoute({ children }: { children: React.ReactNode }) {
  const { session, loading, role } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!session) return <Navigate to="/auth" replace />;

  // Admins, HR users, and managers can access the HR portal
  if (role && role !== "hr" && role !== "manager" && role !== "admin") {
    return <Navigate to="/auth" replace />;
  }

  return <>{children}</>;
}
