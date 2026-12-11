import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import type { FeatureKey } from "@/lib/features";

/** The caller company's enabled feature flags (companies.features), managed by
 * superadmin via update_company_features. Used to gate feature-specific UI —
 * e.g. hiding the App Usage nav item for companies without `app_usage`.
 *
 * `has` returns false while the query is still loading, so gated UI stays
 * hidden until we positively know the feature is on (fail-closed). */
export function useCompanyFeatures() {
  const { companyId } = useAuth();

  const query = useQuery({
    queryKey: ["company_features", companyId],
    enabled: !!companyId,
    // Feature flags change rarely (superadmin action) — cache generously so
    // every nav render doesn't refetch.
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<FeatureKey[]> => {
      // `features` isn't in the generated Supabase types — cast the builder
      // (same convention as useAdminOverview.ts / useAppUsageData.ts).
      const { data } = await (supabase.from("companies") as any)
        .select("features")
        .eq("id", companyId)
        .maybeSingle();
      return ((data?.features as FeatureKey[] | null) ?? []);
    },
  });

  const features = query.data ?? [];
  return {
    features,
    isLoading: query.isLoading,
    has: (key: FeatureKey) => features.includes(key),
  };
}
