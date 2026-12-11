import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { roleHomePath } from "@/lib/roleHome";
import { getCompanyBlockReason } from "@/lib/companyApproval";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/hooks/use-toast";
import { Eye, EyeOff, Clock, Activity, BarChart3, ArrowLeft } from "lucide-react";
import { PunchLogLogo } from "@/components/PunchLogLogo";

/**
 * Single sign-in for every role. The old admin/HR/employee login tabs are
 * gone — everyone signs in with email + password and lands in their portal
 * based on the roles on their account (superadmin > admin > hr/manager >
 * employee). Company registration (admin signup) is the only other view,
 * reached via ?mode=register or the "Register" link.
 */
const Auth = () => {
  // A returning, still-signed-in visitor (closed the tab, came back later)
  // shouldn't see the login form again — send them straight into their portal.
  const { session, role, loading: authLoading } = useAuth();
  const [searchParams] = useSearchParams();
  // Landing-page "Register" CTAs link to /auth?mode=register.
  const wantsRegister = searchParams.get("mode") === "register";
  const [isRegister, setIsRegister] = useState(wantsRegister);
  const [isForgotPassword, setIsForgotPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const navigate = useNavigate();

  // ProtectedRoute bounces a session-holding-but-unapproved admin back here
  // (see companyBlockReason) — surface that as the same toast the manual
  // sign-in path would have shown.
  useEffect(() => {
    const blocked = searchParams.get("blocked");
    if (blocked) {
      toast({ title: "Error", description: blocked, variant: "destructive" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      // ── Forgot password ──────────────────────────────────────────────────
      // Delivered via the send-password-reset edge function (Resend), not
      // Supabase's rate-limited built-in email.
      if (isForgotPassword) {
        const { data, error } = await supabase.functions.invoke("send-password-reset", {
          body: { email, redirectTo: `${window.location.origin}/reset-password` },
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        toast({
          title: "Reset email sent",
          description: "If an account exists for that email, a reset link is on its way. Check your inbox (and spam).",
        });
        setIsForgotPassword(false);
        return;
      }

      // ── Register a company (admin signup) ────────────────────────────────
      if (isRegister) {
        if (!companyName.trim()) throw new Error("Company name is required");
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: fullName, company_name: companyName.trim() },
            emailRedirectTo: window.location.origin,
          },
        });
        if (error) throw error;
        // If email confirmation is off, signUp() leaves an active session —
        // sign it out so a brand-new, unapproved company can't ride that
        // session straight past the sign-in form's approval check below.
        await supabase.auth.signOut();
        setIsRegister(false);
        toast({ title: "Account created", description: "Please sign in with your new credentials." });
        return;
      }

      // ── Sign in ──────────────────────────────────────────────────────────
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;

      // Fetch ALL roles for this user (can have multiple), then route to the
      // highest-privilege portal. No tabs to get wrong anymore.
      const { data: roleRows, error: roleError } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", data.user.id);

      if (roleError) {
        await supabase.auth.signOut();
        throw new Error(`Role lookup failed: ${roleError.message}`);
      }

      const roles = (roleRows ?? []).map((r: any) => r.role as string);

      if (roles.includes("superadmin")) {
        navigate("/superadmin/overview");
        return;
      }

      if (roles.includes("admin")) {
        // Subscription/approval check applies to admins only — employees and
        // HR sign in under a company an admin already got approved.
        const { data: profile } = await supabase
          .from("profiles")
          .select("company_id")
          .eq("user_id", data.user.id)
          .single();

        if (profile?.company_id) {
          const blockReason = await getCompanyBlockReason(profile.company_id);
          if (blockReason) {
            await supabase.auth.signOut();
            throw new Error(blockReason);
          }
        }

        navigate("/overview");
        return;
      }

      if (roles.includes("hr") || roles.includes("manager")) {
        navigate("/hr/overview");
        return;
      }

      if (roles.includes("employee")) {
        navigate("/employee/dashboard");
        return;
      }

      await supabase.auth.signOut();
      throw new Error("No portal access found for this account. Contact your administrator for support.");
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const cardTitle = () => {
    if (isForgotPassword) return "Reset password";
    if (isRegister) return "Register Your Company";
    return "Welcome back";
  };

  const cardDescription = () => {
    if (isForgotPassword) return "Enter your email and we'll send a link to set or reset your password";
    if (isRegister) return "Create your company and admin account";
    return "Sign in to your account to continue";
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }
  if (session) return <Navigate to={roleHomePath(role)} replace />;

  return (
    <div className="min-h-screen flex">
      {/* Left panel — brand showcase */}
      <div
        className="hidden lg:flex lg:w-1/2 relative flex-col justify-between overflow-hidden p-12 text-white"
        style={{ background: "linear-gradient(135deg, #4F46E5 0%, #5b3ad9 50%, #7C3AED 100%)" }}
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.15]"
          style={{ backgroundImage: "radial-gradient(rgba(255,255,255,0.7) 1px, transparent 1px)", backgroundSize: "22px 22px" }}
        />
        <div className="pointer-events-none absolute -top-24 -right-24 h-80 w-80 rounded-full bg-white/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-28 -left-16 h-72 w-72 rounded-full bg-violet-300/20 blur-3xl" />

        <div className="relative z-10 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white shadow-lg shadow-indigo-950/20">
            <PunchLogLogo size={32} />
          </div>
          <span className="text-2xl font-bold tracking-tight" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            PunchLog
          </span>
        </div>

        <div className="relative z-10 max-w-md space-y-8">
          <div className="space-y-4">
            <h1 className="text-4xl font-bold leading-[1.15] tracking-tight" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              {isRegister ? "Attendance that runs itself." : "Welcome back to effortless attendance."}
            </h1>
            <p className="text-base leading-relaxed text-indigo-100/90">
              {isRegister
                ? "Set up your company in seconds and start capturing real working time, automatically."
                : "Sign in with your work email — we'll take you straight to your portal."}
            </p>
          </div>
          <ul className="space-y-4">
            {[
              { Icon: Clock,     label: "Automatic punch-in & punch-out" },
              { Icon: Activity,  label: "Live activity & idle monitoring" },
              { Icon: BarChart3, label: "Payroll-ready hours & reports" },
            ].map(({ Icon, label }) => (
              <li key={label} className="flex items-center gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/25">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="text-sm font-medium text-indigo-50">{label}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative z-10 flex items-center justify-between text-xs text-indigo-200/80">
          <span>&copy; 2026 PunchLog</span>
        </div>
      </div>

      {/* Right panel — form */}
      <div className="flex-1 relative flex items-center justify-center p-6 bg-background">
        <Link
          to="/"
          className="absolute left-4 top-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground sm:left-6 sm:top-6"
        >
          <ArrowLeft className="h-4 w-4" />
          View website
        </Link>

        <Card className="w-full max-w-md border-0 shadow-xl">
          <CardHeader className="text-center pb-2">
            <div className="lg:hidden flex items-center justify-center gap-2 mb-4">
              <PunchLogLogo size={36} />
              <span className="text-xl font-bold">PunchLog</span>
            </div>

            <CardTitle className="text-2xl">{cardTitle()}</CardTitle>
            <CardDescription>{cardDescription()}</CardDescription>
          </CardHeader>

          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Company-registration fields */}
              {isRegister && !isForgotPassword && (
                <>
                  <div className="space-y-2">
                    <Label htmlFor="companyName">Company Name</Label>
                    <Input
                      id="companyName"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Acme Corporation"
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="fullName">Your Full Name</Label>
                    <Input
                      id="fullName"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="John Doe"
                      required
                    />
                  </div>
                </>
              )}

              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  required
                />
              </div>

              {!isForgotPassword && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="password">Password</Label>
                    {!isRegister && (
                      <button
                        type="button"
                        onClick={() => setIsForgotPassword(true)}
                        className="text-xs text-primary hover:underline"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      required
                      minLength={6}
                      className="pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}

              <Button type="submit" className="w-full" disabled={loading}>
                {loading
                  ? "Please wait..."
                  : isForgotPassword ? "Send Reset Link"
                  : isRegister ? "Create Company & Account"
                  : "Sign In"}
              </Button>
            </form>

            <div className="mt-6 text-center text-sm text-muted-foreground">
              {isForgotPassword ? (
                <button onClick={() => setIsForgotPassword(false)} className="text-primary font-medium hover:underline">
                  Back to sign in
                </button>
              ) : (
                <>
                  {isRegister ? "Already have an account?" : "Don't have a company account?"}{" "}
                  <button
                    onClick={() => { setIsRegister(!isRegister); setIsForgotPassword(false); }}
                    className="text-primary font-medium hover:underline"
                  >
                    {isRegister ? "Sign in" : "Register"}
                  </button>
                </>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default Auth;
