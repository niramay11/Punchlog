import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export interface CompanyBranding {
  name: string | null;
  logoUrl: string | null;
}

/**
 * Reads the current user's company name + logo for portal branding.
 *
 * Scoped automatically by RLS to the caller's own company (the "Users can view
 * their own company" SELECT policy), so this is safe for employees, HR, and
 * admins alike. Cached for 5 min — branding rarely changes mid-session.
 */
export function useCompanyBranding() {
  const { companyId } = useAuth();
  return useQuery({
    queryKey: ["company_branding", companyId],
    enabled: !!companyId,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<CompanyBranding> => {
      const { data, error } = await supabase
        .from("companies")
        .select("name, logo_url")
        .eq("id", companyId)
        .single();
      if (error) throw error;
      const row = data as { name: string | null; logo_url: string | null };
      return { name: row.name ?? null, logoUrl: row.logo_url ?? null };
    },
  });
}
