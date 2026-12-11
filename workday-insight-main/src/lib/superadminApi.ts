// Frontend wrapper for the superadmin-api Edge Function. Calls go through
// supabase.functions.invoke so the user's JWT is auto-attached in the
// Authorization header — no shared password, no header to hand-craft.
// The Edge Function validates the JWT and confirms `user_roles.role =
// 'superadmin'` before doing anything.

import { supabase } from "@/integrations/supabase/client";

async function callSuperadminApi(action: string, data?: any): Promise<any> {
  const { data: res, error } = await supabase.functions.invoke("superadmin-api", {
    body: { action, data },
  });
  // functions.invoke surfaces non-2xx responses through `error`. Some
  // handlers also return a JSON body of {error: ...} with a 200, so
  // double-check on the success path.
  if (error) throw new Error(error.message);
  if (res?.error) throw new Error(String(res.error));
  return res;
}

export const superadminApi = {
  listCompanies: () => callSuperadminApi("list_companies"),
  getOverviewStats: () => callSuperadminApi("get_overview_stats"),
  getNewCompanies: () => callSuperadminApi("get_new_companies"),
  createCompany: (data: {
    company_name: string;
    full_name: string;
    email: string;
    password: string;
    features?: string[];
  }) => callSuperadminApi("create_company", data),
  updateCompanyFeatures: (data: {
    company_id: string;
    features: string[];
  }) => callSuperadminApi("update_company_features", data),
  setCompanyAgentEnabled: (data: {
    company_id: string;
    enabled: boolean;
    reason?: string;
  }) => callSuperadminApi("set_company_agent_enabled", data),
  listEmployees: (data: {
    page?: number;
    pageSize?: number;
    search?: string;
    company_id?: string | null;
    subscription_status?: string | null;
    agent_version?: string | null;
  }) => callSuperadminApi("list_employees", data),
  updateSubscription: (data: {
    company_id: string;
    plan: string;
    status: string;
    current_period_start: string;
    current_period_end: string;
    notes?: string | null;
    max_employees?: number;
  }) => callSuperadminApi("update_subscription", data),
  deleteCompany: (data: {
    company_id: string;
    confirm_name: string;
  }) => callSuperadminApi("delete_company", data),
  getRelease: () => callSuperadminApi("get_release"),
  publishRelease: (data: {
    latest_version: string;
    download_url: string;
    release_notes?: string;
    download_sha256?: string;
  }) => callSuperadminApi("publish_release", data),
  listReleases: (data?: { limit?: number }) => callSuperadminApi("list_releases", data ?? {}),
  listIssueReports: (data: {
    page?: number;
    pageSize?: number;
    status?: string | null;
    company_id?: string | null;
    search?: string;
  }) => callSuperadminApi("list_issue_reports", data ?? {}),
  updateIssueReportStatus: (data: {
    id: string;
    status: string;
  }) => callSuperadminApi("update_issue_report_status", data),
};
