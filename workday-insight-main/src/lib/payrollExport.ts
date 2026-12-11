import type { PayrollItem } from "@/hooks/usePayroll";
import { monthlyComponents, type CompSnapshot } from "@/lib/payslip";

/**
 * Payroll register + bank-advice export (payroll module v1).
 *
 * Two sheets in one .xlsx (exceljs — matching the Reports/Activity exports):
 *   • Salary Register — the accounting view: gross, every earning component
 *     (columns are the union across all employees' structures), attendance/LOP,
 *     adjustments, and net pay, with a bold totals row.
 *   • Bank Advice — the payout view: beneficiary + net amount in the column
 *     shape a bank bulk-transfer upload expects. Account/IFSC/Bank columns are
 *     present but blank — the system doesn't store bank details yet (that's the
 *     next slice); the amounts are ready to map.
 *
 * Amounts are written as real numbers so Excel can sum/verify them.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const round2 = (n: number) => Math.round(n * 100) / 100;

// Palette + border, same tokens as reportExport.ts.
const XL = {
  brand: "FF1F2A6B",
  colHeader: "FFE6E9F5",
  white: "FFFFFFFF",
  ink: "FF1E293B",
  muted: "FF64748B",
  total: "FFF1F5F9",
} as const;
const THIN = {
  top: { style: "thin", color: { argb: "FFBFBFBF" } },
  left: { style: "thin", color: { argb: "FFBFBFBF" } },
  bottom: { style: "thin", color: { argb: "FFBFBFBF" } },
  right: { style: "thin", color: { argb: "FFBFBFBF" } },
} as const;
const RUPEE_FMT = '#,##0;[Red]-#,##0';

export interface BankInfo {
  account_holder_name?: string | null;
  account_number?: string | null;
  ifsc?: string | null;
  bank_name?: string | null;
}

export async function exportPayrollWorkbook(
  items: PayrollItem[],
  period: { month: number; year: number; status: "draft" | "finalized" },
  companyName: string,
  compByUser: Map<string, CompSnapshot>,
  bankByUser?: Map<string, BankInfo>,
) {
  const ExcelJS = (await import("exceljs")).default;
  const monthLabel = `${MONTHS[period.month - 1]} ${period.year}`;
  const wb = new ExcelJS.Workbook();
  wb.creator = "PunchLog";
  wb.created = new Date();

  // ── Component columns: union across every employee, first-seen order ──
  const componentNames: string[] = [];
  const seen = new Set<string>();
  const linesByUser = new Map<string, { label: string; amount: number }[]>();
  for (const it of items) {
    const lines = monthlyComponents(it, compByUser.get(it.user_id));
    linesByUser.set(it.user_id, lines);
    for (const l of lines) {
      if (!seen.has(l.label)) { seen.add(l.label); componentNames.push(l.label); }
    }
  }

  const band = (sheet: any, text: string, lastCol: number) => {
    const row = sheet.addRow([text]);
    sheet.mergeCells(row.number, 1, row.number, lastCol);
    row.height = 22;
    const cell = row.getCell(1);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: XL.brand } };
    cell.font = { color: { argb: XL.white }, bold: true, size: 12 };
    cell.alignment = { horizontal: "left", vertical: "middle" };
    return row;
  };

  const headerRow = (sheet: any, labels: string[]) => {
    const row = sheet.addRow(labels);
    row.height = 20;
    row.eachCell((cell: any) => {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: XL.colHeader } };
      cell.font = { bold: true, color: { argb: XL.brand } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.border = THIN;
    });
    return row;
  };

  // ═══ Salary Register ═══
  const reg = wb.addWorksheet("Salary Register");
  const regCols = [
    "Employee", "Department", "Structure", "Gross",
    ...componentNames,
    "Total days", "Payable", "Present", "Paid leave",
    "LOP days", "LOP amount", "Additions", "Deductions", "Net pay",
  ];
  reg.columns = regCols.map((_, i) => ({ width: i === 0 ? 22 : i < 3 ? 15 : 12 }));

  band(reg, `${companyName || "Company"} — Salary Register`, regCols.length);
  const sub = reg.addRow([`${monthLabel}${period.status === "draft" ? "   (DRAFT — not finalized)" : ""}`]);
  reg.mergeCells(sub.number, 1, sub.number, regCols.length);
  sub.getCell(1).font = { italic: true, size: 9, color: { argb: XL.muted } };
  reg.addRow([]);

  headerRow(reg, regCols);

  const moneyCols = new Set<number>(); // 1-indexed columns that hold rupee amounts
  // Gross(4), components(5..4+n), LOP amount, Additions, Deductions, Net pay
  moneyCols.add(4);
  componentNames.forEach((_, i) => moneyCols.add(5 + i));
  const afterComp = 4 + componentNames.length; // last component col index
  const colLopAmt = afterComp + 6;   // after Total days, Payable, Present, Paid leave, LOP days
  [colLopAmt, colLopAmt + 1, colLopAmt + 2, colLopAmt + 3].forEach((c) => moneyCols.add(c));

  for (const it of items) {
    const lineAmt = new Map((linesByUser.get(it.user_id) ?? []).map((l) => [l.label, l.amount]));
    const row = reg.addRow([
      it.full_name,
      it.department ?? "",
      compByUser.get(it.user_id)?.salary_structure_name ?? "",
      round2(it.gross_salary),
      ...componentNames.map((n) => round2(lineAmt.get(n) ?? 0)),
      Number(it.total_days_in_period),
      Number(it.payable_days),
      Number(it.present_days),
      Number(it.paid_leave_days),
      Number(it.lop_days),
      round2(it.lop_amount),
      round2(it.additions_total),
      round2(it.deductions_total),
      round2(it.net_pay),
    ]);
    row.eachCell((cell: any, col: number) => {
      cell.border = THIN;
      cell.alignment = { vertical: "middle", horizontal: col === 1 || col === 2 || col === 3 ? "left" : "right" };
      if (moneyCols.has(col)) cell.numFmt = RUPEE_FMT;
    });
    row.getCell(regCols.length).font = { bold: true, color: { argb: XL.ink } }; // Net pay
  }

  // Totals row (sums for money + LOP days; blanks for the day/label columns).
  const sum = (pick: (it: PayrollItem) => number) => round2(items.reduce((s, it) => s + pick(it), 0));
  const compTotals = componentNames.map((n) =>
    round2(items.reduce((s, it) => s + ((linesByUser.get(it.user_id) ?? []).find((l) => l.label === n)?.amount ?? 0), 0)),
  );
  const totals = reg.addRow([
    `Total (${items.length})`, "", "",
    sum((it) => it.gross_salary),
    ...compTotals,
    "", "", "", "",
    sum((it) => it.lop_days),
    sum((it) => it.lop_amount),
    sum((it) => it.additions_total),
    sum((it) => it.deductions_total),
    sum((it) => it.net_pay),
  ]);
  totals.eachCell((cell: any, col: number) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: XL.total } };
    cell.font = { bold: true, color: { argb: XL.ink } };
    cell.border = THIN;
    cell.alignment = { vertical: "middle", horizontal: col === 1 ? "left" : "right" };
    if (moneyCols.has(col)) cell.numFmt = RUPEE_FMT;
  });

  // ═══ Bank Advice ═══
  const bank = wb.addWorksheet("Bank Advice");
  const bankCols = ["Employee", "Bank A/C No.", "IFSC", "Bank Name", "Amount", "Narration"];
  bank.columns = [{ width: 22 }, { width: 18 }, { width: 14 }, { width: 20 }, { width: 13 }, { width: 20 }];

  const missingBank = items.filter((it) => !bankByUser?.get(it.user_id)?.account_number).length;
  band(bank, `${companyName || "Company"} — Bank Advice`, bankCols.length);
  const bsub = bank.addRow([
    missingBank > 0
      ? `${missingBank} of ${items.length} rows have no account on file — fill those before upload.`
      : "All beneficiary details filled from employee records.",
  ]);
  bank.mergeCells(bsub.number, 1, bsub.number, bankCols.length);
  bsub.getCell(1).font = { italic: true, size: 9, color: { argb: XL.muted } };
  bank.addRow([]);

  headerRow(bank, bankCols);
  for (const it of items) {
    const b = bankByUser?.get(it.user_id);
    const row = bank.addRow([
      b?.account_holder_name || it.full_name,
      b?.account_number ?? "",
      b?.ifsc ?? "",
      b?.bank_name ?? "",
      round2(it.net_pay),
      `Salary ${monthLabel}`,
    ]);
    row.eachCell((cell: any, col: number) => {
      cell.border = THIN;
      cell.alignment = { vertical: "middle", horizontal: col === 5 ? "right" : "left" };
      if (col === 5) cell.numFmt = RUPEE_FMT;
    });
  }
  const bankTotal = bank.addRow([`Total (${items.length})`, "", "", "", sum((it) => it.net_pay), ""]);
  bankTotal.eachCell((cell: any, col: number) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: XL.total } };
    cell.font = { bold: true, color: { argb: XL.ink } };
    cell.border = THIN;
    if (col === 5) { cell.numFmt = RUPEE_FMT; cell.alignment = { horizontal: "right" }; }
  });

  // ── Download ──
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const slug = (companyName || "Payroll").replace(/[^\w.-]+/g, "_").replace(/^_|_$/g, "");
  a.download = `${slug}_Payroll_${MONTHS[period.month - 1]}_${period.year}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}
/* eslint-enable @typescript-eslint/no-explicit-any */
