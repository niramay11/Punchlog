import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import HRLeaveRequests from "@/pages/hr/LeaveRequests";
import { RegularizationReview } from "@/components/RegularizationReview";

// Shared "Requests" surface for admin + HR: leave requests and attendance
// regularizations in one place, split by a tab, with a single shared status
// filter on the tab row. Layout/padding is owned by the wrapping page.
export function RequestsPanel() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "regularizations" ? "regularizations" : "leaves";
  const [status, setStatus] = useState("pending");

  const setTab = (value: string) => {
    setParams(value === "regularizations" ? { tab: "regularizations" } : {}, { replace: true });
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-bold tracking-tight" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Requests</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Review and act on employee leave and attendance-correction requests.
        </p>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="leaves">Leave</TabsTrigger>
            <TabsTrigger value="regularizations">Regularization</TabsTrigger>
          </TabsList>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="approved">Approved</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
              <SelectItem value="all">All</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <TabsContent value="leaves" className="mt-4">
          <HRLeaveRequests embedded fullWidth status={status} />
        </TabsContent>
        <TabsContent value="regularizations" className="mt-4">
          <RegularizationReview embedded fullWidth status={status} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
