// Modal wrapper around FetchLogsPanel for the superadmin Employees list,
// where there's no per-employee detail page to embed the panel inline.

import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FetchLogsPanel } from "./FetchLogsPanel";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string | null;
  employeeName?: string;
}

export function FetchLogsDialog({ open, onOpenChange, userId, employeeName }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Agent diagnostics{employeeName ? ` — ${employeeName}` : ""}</DialogTitle>
        </DialogHeader>
        {userId ? (
          <FetchLogsPanel userId={userId} employeeName={employeeName} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
