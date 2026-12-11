import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export function useSettings() {
  const queryClient = useQueryClient();
  const { companyId } = useAuth();

  const settings = useQuery({
    queryKey: ["app_settings", companyId],
    // RLS now scopes rows to the caller's own company (plus true globals
    // like agent_download_url with company_id IS NULL) — see BUGS.md #2 —
    // so this stays a plain select, no explicit .eq needed.
    queryFn: async () => {
      const { data, error } = await supabase.from("app_settings").select("*");
      if (error) throw error;
      const map: Record<string, string> = {};
      // Globals (company_id IS NULL) first, then this company's rows, so a
      // company-specific value always wins when both exist for the same key
      // (e.g. agent_api_key: a global legacy row AND the company's own row —
      // showing the global one gives agents a key agent-api rejects with 403).
      const rows = [...(data ?? [])].sort(
        (a, b) => Number(a.company_id !== null) - Number(b.company_id !== null),
      );
      rows.forEach((s) => (map[s.key] = s.value));
      return map;
    },
    enabled: !!companyId,
  });

  const updateSetting = useMutation({
    mutationFn: async ({ key, value }: { key: string; value: string }) => {
      if (!companyId) throw new Error("No company for current user");
      // Upsert so newly-introduced settings (no seeded row yet) save on
      // first toggle. app_settings is now unique per (company_id, key), not
      // just key — see BUGS.md #2 — so both the conflict target and the
      // row itself need company_id.
      const { error } = await supabase
        .from("app_settings")
        .upsert({ key, value, company_id: companyId }, { onConflict: "company_id,key" });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["app_settings"] }),
  });

  const regenerateKey = useMutation({
    mutationFn: async (key: string) => {
      if (!companyId) throw new Error("No company for current user");
      // Generate a new random key client-side
      const array = new Uint8Array(32);
      crypto.getRandomValues(array);
      const newKey = Array.from(array, (b) => b.toString(16).padStart(2, "0")).join("");
      // Scoped to this company's own row only — without this, regenerating
      // your key would previously overwrite every other tenant's key too
      // (they all shared one row). See BUGS.md #2.
      const { error } = await supabase
        .from("app_settings")
        .update({ value: newKey })
        .eq("key", key)
        .eq("company_id", companyId);
      if (error) throw error;
      return newKey;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["app_settings"] }),
  });

  return { settings, updateSetting, regenerateKey };
}
