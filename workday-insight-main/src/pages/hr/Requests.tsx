import { RequestsPanel } from "@/components/RequestsPanel";

// HR Requests — leave + regularization review merged into one page.
// Wrapped in HRLayout by the route in App.tsx.
export default function HRRequests() {
  return (
    <div className="px-6 pt-4 pb-6">
      <RequestsPanel />
    </div>
  );
}
