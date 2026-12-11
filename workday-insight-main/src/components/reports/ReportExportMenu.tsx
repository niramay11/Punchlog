import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { exportReportExcel, exportReportPdf, type ReportExportInput } from "@/lib/reportExport";

interface ReportExportMenuProps {
  reportInput: ReportExportInput;
  disabled?: boolean;
}

export function ReportExportMenu({ reportInput, disabled }: ReportExportMenuProps) {
  const handleExcel = async () => {
    try {
      await exportReportExcel(reportInput);
    } catch {
      toast.error("Couldn't generate the Excel export. Please try again.");
    }
  };

  const handlePdf = async () => {
    try {
      await exportReportPdf(reportInput);
    } catch {
      toast.error("Couldn't generate the PDF export. Please try again.");
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          <Download className="mr-2 h-4 w-4" />
          Export
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={handleExcel}>Export Excel</DropdownMenuItem>
        <DropdownMenuItem onClick={handlePdf}>Download PDF</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
