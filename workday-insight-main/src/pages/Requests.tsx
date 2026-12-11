import { AppLayout } from "@/components/layout/AppLayout";
import { RequestsPanel } from "@/components/RequestsPanel";

// Admin Requests — leave + regularization review merged into one page,
// replacing the separate Leave Requests and Regularizations pages.
export default function AdminRequests() {
  return (
    <AppLayout>
      <RequestsPanel />
    </AppLayout>
  );
}
