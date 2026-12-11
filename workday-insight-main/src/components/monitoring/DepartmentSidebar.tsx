import { cn } from "@/lib/utils";
import { Building2 } from "lucide-react";

interface Department {
  id: string;
  name: string;
}

interface Props {
  departments: Department[];
  employeeCounts: Record<string, number>;
  selectedDepartment: string | null;
  onSelect: (departmentId: string | null) => void;
}

export function DepartmentSidebar({ departments, employeeCounts, selectedDepartment, onSelect }: Props) {
  const totalEmployees = Object.values(employeeCounts).reduce((a, b) => a + b, 0);

  return (
    <div className="bg-card rounded-xl shadow-sm border border-border/50 overflow-hidden">
      <div className="px-4 py-3 border-b border-border/50">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
          <Building2 className="h-4 w-4" />
          Departments
        </h3>
      </div>
      <div className="py-1">
        <button
          onClick={() => onSelect(null)}
          className={cn(
            "w-full text-left px-4 py-2.5 text-sm transition-colors flex items-center justify-between",
            selectedDepartment === null
              ? "bg-primary/10 text-primary font-medium border-l-2 border-primary"
              : "text-muted-foreground hover:bg-muted/50 border-l-2 border-transparent"
          )}
        >
          <span>All Employees</span>
          <span className="text-xs bg-muted rounded-full px-2 py-0.5">{totalEmployees}</span>
        </button>
        {departments.map((dept) => (
          <button
            key={dept.id}
            onClick={() => onSelect(dept.id)}
            className={cn(
              "w-full text-left px-4 py-2.5 text-sm transition-colors flex items-center justify-between",
              selectedDepartment === dept.id
                ? "bg-primary/10 text-primary font-medium border-l-2 border-primary"
                : "text-muted-foreground hover:bg-muted/50 border-l-2 border-transparent"
            )}
          >
            <span className="truncate">{dept.name}</span>
            <span className="text-xs bg-muted rounded-full px-2 py-0.5">{employeeCounts[dept.id] ?? 0}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
