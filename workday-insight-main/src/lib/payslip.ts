import jsPDF from "jspdf";
import type { PayrollItem } from "@/hooks/usePayroll";

/**
 * Payslip generation (payroll module v1).
 *
 * A payslip is assembled entirely from a FINALIZED month's register row plus
 * the employee's compensation snapshot — no recomputation, so what prints is
 * what was locked. The maths always reconciles to the stored net pay:
 *
 *   earnings  = full monthly components (sum to gross) + addition adjustments
 *   deductions = (gross − earned gross) as one "loss of pay / absence" line
 *                + deduction adjustments
 *   net        = earnings − deductions  ≡ item.net_pay
 *
 * where earned gross = net_pay − additions + deductions (i.e. the salary the
 * employee actually earned after LOP and partial-month proration).
 *
 * Note: the ₹ glyph doesn't render in jsPDF's built-in fonts, so amounts are
 * printed as "Rs." — the on-screen UI keeps ₹.
 */

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const round2 = (n: number) => Math.round(n * 100) / 100;
const grp = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const rs = (n: number) => `Rs. ${grp.format(Math.round(n))}`;

export interface PayslipLine {
  label: string;
  amount: number;
  /** Small descriptive text under the label (e.g. "40% of gross"). */
  detail?: string;
}

export interface PayslipInput {
  company: { name: string; logoDataUrl?: string | null };
  period: { month: number; year: number };
  employee: { name: string; department?: string | null; structureName?: string | null };
  attendance: {
    totalDays: number;
    payableDays: number;
    presentDays: number;
    paidLeaveDays: number;
    lopDays: number;
  };
  earnings: PayslipLine[];
  deductions: PayslipLine[];
  totalEarnings: number;
  totalDeductions: number;
  netPay: number;
}

/** A stored compensation version's frozen breakdown (see migration 30000). */
export interface CompSnapshot {
  monthly_gross: number;
  basic_amount: number;
  hra_amount: number;
  special_allowance_amount: number;
  salary_structure_name?: string | null;
  components_snapshot?: { id?: string; name: string; amount: number; calc?: string; value?: number }[] | null;
}

/** Full-monthly component lines summing to the finalized gross. Prefers the
 * frozen snapshot; scales it to the row's gross if they differ (a salary
 * revised after finalize); falls back to basic/HRA/special, then a single
 * gross line. */
export function monthlyComponents(item: PayrollItem, comp?: CompSnapshot): PayslipLine[] {
  const gross = Number(item.gross_salary) || 0;

  const snap = comp?.components_snapshot;
  if (Array.isArray(snap) && snap.length > 0) {
    const snapTotal = snap.reduce((s, c) => s + (Number(c.amount) || 0), 0);
    const factor = snapTotal > 0 ? gross / snapTotal : 1;
    const lines = snap.map((c) => ({ label: c.name, amount: round2((Number(c.amount) || 0) * factor) }));
    // Absorb any rounding drift on the last line so components sum to gross.
    const drift = round2(gross - lines.reduce((s, l) => s + l.amount, 0));
    if (lines.length) lines[lines.length - 1].amount = round2(lines[lines.length - 1].amount + drift);
    return lines;
  }

  if (comp && (comp.basic_amount || comp.hra_amount || comp.special_allowance_amount)) {
    return [
      { label: "Basic", amount: Number(comp.basic_amount) || 0 },
      { label: "HRA", amount: Number(comp.hra_amount) || 0 },
      { label: "Special Allowance", amount: Number(comp.special_allowance_amount) || 0 },
    ];
  }

  return [{ label: "Gross Salary", amount: gross }];
}

/** Assemble a payslip from a finalized register row + the employee's comp. */
export function buildPayslipInput(
  item: PayrollItem,
  period: { month: number; year: number },
  company: { name: string; logoDataUrl?: string | null },
  comp?: CompSnapshot,
): PayslipInput {
  const gross = Number(item.gross_salary) || 0;
  const additions = round2(Number(item.additions_total) || 0);
  const deductionsAdj = round2(Number(item.deductions_total) || 0);
  const net = round2(Number(item.net_pay) || 0);

  // What the employee earned from salary after LOP / partial-month proration.
  const earnedGross = round2(net - additions + deductionsAdj);
  const salaryNotPaid = round2(gross - earnedGross);

  const earnings: PayslipLine[] = monthlyComponents(item, comp);
  for (const a of item.adjustments.filter((x) => x.type === "addition")) {
    earnings.push({ label: a.label, amount: round2(Number(a.amount) || 0) });
  }

  const deductions: PayslipLine[] = [];
  if (salaryNotPaid > 0.5) {
    const unpaidDays = round2((Number(item.payable_days) || 0) - (Number(item.present_days) || 0) - (Number(item.paid_leave_days) || 0));
    const partial = (Number(item.payable_days) || 0) < (Number(item.total_days_in_period) || 0);
    const bits = [
      Number(item.lop_days) > 0 ? `${item.lop_days} LOP` : "",
      partial ? "partial month" : "",
    ].filter(Boolean).join(", ");
    deductions.push({
      label: "Loss of pay / absence",
      amount: salaryNotPaid,
      detail: bits ? `${bits} — of ${item.total_days_in_period} days` : undefined,
    });
  }
  for (const d of item.adjustments.filter((x) => x.type === "deduction")) {
    deductions.push({ label: d.label, amount: round2(Number(d.amount) || 0) });
  }

  const totalEarnings = round2(earnings.reduce((s, l) => s + l.amount, 0));
  const totalDeductions = round2(deductions.reduce((s, l) => s + l.amount, 0));

  return {
    company,
    period,
    employee: {
      name: item.full_name,
      department: item.department,
      structureName: comp?.salary_structure_name ?? null,
    },
    attendance: {
      totalDays: Number(item.total_days_in_period) || 0,
      payableDays: Number(item.payable_days) || 0,
      presentDays: Number(item.present_days) || 0,
      paidLeaveDays: Number(item.paid_leave_days) || 0,
      lopDays: Number(item.lop_days) || 0,
    },
    earnings,
    deductions,
    totalEarnings,
    totalDeductions,
    // Trust the stored net as the source of truth (what's actually paid).
    netPay: net,
  };
}

/** Best-effort load of a logo URL into a data URL for embedding. Never throws
 * — a logo that can't be fetched (CORS, 404) just yields a text header. */
export async function loadImageAsDataUrl(url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { mode: "cors" });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith("image/")) return null;
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

// ── PDF rendering ────────────────────────────────────────────────────────────

const PAGE = { w: 595.28, h: 841.89 }; // A4 in pt
const M = 40; // margin
const RIGHT = PAGE.w - M;

/** Render one payslip onto the current page of `doc`, starting at top. */
function renderPayslip(doc: jsPDF, p: PayslipInput) {
  let y = M;

  // ── Header: logo + company, period ──
  if (p.company.logoDataUrl) {
    try {
      const fmt = p.company.logoDataUrl.includes("image/png") ? "PNG" : "JPEG";
      doc.addImage(p.company.logoDataUrl, fmt, M, y, 40, 40);
    } catch { /* ignore a bad image, keep the text header */ }
  }
  const textX = p.company.logoDataUrl ? M + 52 : M;
  doc.setFont("helvetica", "bold").setFontSize(15).setTextColor(20);
  doc.text(p.company.name || "Company", textX, y + 16);
  doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(110);
  doc.text(`Payslip for ${MONTHS[p.period.month - 1]} ${p.period.year}`, textX, y + 32);

  y += 54;
  doc.setDrawColor(225).line(M, y, RIGHT, y);
  y += 20;

  // ── Employee + attendance grid ──
  doc.setFontSize(9).setTextColor(110);
  const field = (label: string, value: string, x: number, yy: number) => {
    doc.setTextColor(140).text(label.toUpperCase(), x, yy);
    doc.setTextColor(30).setFont("helvetica", "bold").text(value, x, yy + 13);
    doc.setFont("helvetica", "normal");
  };
  const colB = M + 190;
  field("Employee", p.employee.name || "-", M, y);
  field("Structure", p.employee.structureName || "-", colB, y);
  y += 34;
  field("Department", p.employee.department || "-", M, y);
  field(
    "Paid days",
    `${round2(p.attendance.presentDays + p.attendance.paidLeaveDays)} of ${p.attendance.payableDays}`,
    colB, y,
  );
  y += 34;
  field(
    "Attendance",
    `Present ${p.attendance.presentDays} · Paid leave ${p.attendance.paidLeaveDays} · LOP ${p.attendance.lopDays}`,
    M, y,
  );
  y += 26;

  // ── Earnings + deductions, side by side ──
  const gap = 16;
  const colW = (RIGHT - M - gap) / 2;
  const leftX = M;
  const rightX = M + colW + gap;

  const drawSection = (x: number, title: string, lines: PayslipLine[], total: number, startY: number): number => {
    let yy = startY;
    doc.setFillColor(245, 245, 245).rect(x, yy, colW, 20, "F");
    doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(60);
    doc.text(title.toUpperCase(), x + 8, yy + 13);
    doc.text("AMOUNT", x + colW - 8, yy + 13, { align: "right" });
    yy += 20;
    doc.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(40);
    for (const l of lines) {
      yy += 18;
      doc.text(l.label, x + 8, yy, { maxWidth: colW - 90 });
      doc.text(rs(l.amount), x + colW - 8, yy, { align: "right" });
      if (l.detail) {
        yy += 11;
        doc.setFontSize(7.5).setTextColor(150).text(l.detail, x + 8, yy);
        doc.setFontSize(9.5).setTextColor(40);
      }
    }
    if (lines.length === 0) {
      yy += 18;
      doc.setTextColor(150).text("None", x + 8, yy);
      doc.setTextColor(40);
    }
    yy += 16;
    doc.setDrawColor(225).line(x, yy - 8, x + colW, yy - 8);
    doc.setFont("helvetica", "bold").setTextColor(20);
    doc.text("Total", x + 8, yy);
    doc.text(rs(total), x + colW - 8, yy, { align: "right" });
    doc.setFont("helvetica", "normal");
    return yy;
  };

  const leftEnd = drawSection(leftX, "Earnings", p.earnings, p.totalEarnings, y);
  const rightEnd = drawSection(rightX, "Deductions", p.deductions, p.totalDeductions, y);
  y = Math.max(leftEnd, rightEnd) + 24;

  // ── Net pay band ──
  doc.setFillColor(79, 70, 229).rect(M, y, RIGHT - M, 34, "F"); // indigo (primary)
  doc.setTextColor(255).setFont("helvetica", "bold").setFontSize(11);
  doc.text("NET PAY", M + 12, y + 22);
  doc.setFontSize(13).text(rs(p.netPay), RIGHT - 12, y + 22, { align: "right" });
  y += 34;

  const inWords = amountInWords(p.netPay);
  if (inWords) {
    y += 16;
    doc.setFont("helvetica", "italic").setFontSize(8.5).setTextColor(90);
    doc.text(`Rupees ${inWords} only`, M, y);
  }

  // ── Footer ──
  doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(150);
  doc.text(
    "System-generated payslip. Earnings are prorated from agent-verified attendance and approved leave.",
    M, PAGE.h - 30, { maxWidth: RIGHT - M },
  );
}

export function generatePayslipsPdf(inputs: PayslipInput[]): jsPDF {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  inputs.forEach((p, i) => {
    if (i > 0) doc.addPage();
    renderPayslip(doc, p);
  });
  return doc;
}

export function downloadPayslips(inputs: PayslipInput[], filename: string) {
  generatePayslipsPdf(inputs).save(filename);
}

// ── Number to Indian-English words (for the "in words" line) ─────────────────

const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
  "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n];
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? " " + ONES[n % 10] : ""}`;
}

function threeDigits(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return `${h ? ONES[h] + " hundred" + (rest ? " " : "") : ""}${rest ? twoDigits(rest) : ""}`;
}

/** Indian numbering: crore / lakh / thousand / hundred. Returns "" for 0. */
function amountInWords(amount: number): string {
  let n = Math.round(Math.abs(amount));
  if (n === 0) return "zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000); n %= 10_000_000;
  const lakh = Math.floor(n / 100_000); n %= 100_000;
  const thousand = Math.floor(n / 1000); n %= 1000;
  if (crore) parts.push(`${threeDigits(crore)} crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} thousand`);
  if (n) parts.push(threeDigits(n));
  const words = parts.join(" ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
