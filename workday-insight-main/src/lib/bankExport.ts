import { format as fmtDate } from "date-fns";

/**
 * Bank Export Engine (payroll module).
 *
 * Every bank's corporate bulk-transfer upload has its own spec — different
 * columns, headers, delimiters, and even file types (HDFC/Axis CSV, ICICI
 * Excel, Kotak fixed-width TXT, an ISO-ish XML). There is no universal
 * standard, so formats are DATA, not code: each `BankFormat` below declares
 * its fields and file type, and a small set of renderers turns a normalized
 * payout list into the right file. Adding a bank = adding one registry entry.
 *
 *   payout rows ─▶ [BankFormat] ─▶ renderer ─▶ CSV | XLSX | TXT | XML
 *
 * The column specs are sensible, widely-used templates — a given corporate
 * account may be on a different version, so treat them as a starting point
 * the admin confirms against their bank's current spec.
 *
 * PunchLog never moves money: it generates the file; HR uploads it to their
 * corporate net-banking portal.
 */

/** The normalized, bank-agnostic view of one salary payout. */
export interface PayoutRow {
  employeeName: string;
  employeeCode?: string;
  accountNumber: string;
  ifsc: string;
  bankName: string;
  email?: string;
  amount: number;
  narration: string;
}

export interface BankExportContext {
  paymentMode: "NEFT" | "RTGS" | "IMPS";
  valueDate: Date;
  debitAccount: string;
  companyName: string;
  monthLabel: string;
}

export type BankFileType = "csv" | "xlsx" | "txt" | "xml";

type Cell = string | number;

interface BankField {
  header: string;
  /** XML element name; defaults to a sanitized header. */
  tag?: string;
  /** Fixed-width only: character width of the field. */
  width?: number;
  align?: "left" | "right";
  /** Fixed-width pad char (default space; use "0" for numeric fields). */
  pad?: string;
  value: (r: PayoutRow, ctx: BankExportContext, index: number) => Cell;
}

export interface BankFormat {
  id: string;
  bank: string;
  label: string;
  fileType: BankFileType;
  fields: BankField[];
  delimiter?: string;        // csv (default ",")
  includeHeader?: boolean;   // csv/txt (default true / false)
  xml?: { root: string; record: string };
  note?: string;
}

// ── Value helpers shared across formats ──
const amt2 = (r: PayoutRow) => r.amount.toFixed(2);         // "12345.00"
const paise = (r: PayoutRow) => String(Math.round(r.amount * 100)); // integer paise
const ddmmyyyy = (ctx: BankExportContext) => fmtDate(ctx.valueDate, "dd/MM/yyyy");
const dashDate = (ctx: BankExportContext) => fmtDate(ctx.valueDate, "dd-MM-yyyy");

/**
 * Format registry. Each entry is a complete, self-contained spec.
 * To add a bank: append one object here — no renderer changes needed.
 */
export const BANK_FORMATS: BankFormat[] = [
  {
    id: "hdfc_neft_csv",
    bank: "HDFC",
    label: "HDFC — Bulk NEFT/RTGS (CSV)",
    fileType: "csv",
    includeHeader: true,
    fields: [
      { header: "Transaction Type", value: (_r, c) => c.paymentMode },
      { header: "Beneficiary Name", value: (r) => r.employeeName },
      { header: "Beneficiary Account Number", value: (r) => r.accountNumber },
      { header: "IFSC Code", value: (r) => r.ifsc },
      { header: "Amount", value: amt2 },
      { header: "Debit Account Number", value: (_r, c) => c.debitAccount },
      { header: "Payment Date", value: (_r, c) => ddmmyyyy(c) },
      { header: "Narration", value: (r) => r.narration },
    ],
  },
  {
    id: "icici_corp_xlsx",
    bank: "ICICI",
    label: "ICICI — Corporate Bulk (Excel)",
    fileType: "xlsx",
    fields: [
      { header: "Sr No", value: (_r, _c, i) => i + 1 },
      { header: "Payment Type", value: (_r, c) => c.paymentMode },
      { header: "Beneficiary Name", value: (r) => r.employeeName },
      { header: "Beneficiary Account No", value: (r) => r.accountNumber },
      { header: "IFSC", value: (r) => r.ifsc },
      { header: "Amount", value: (r) => Number(r.amount.toFixed(2)) }, // real number for Excel
      { header: "Beneficiary Email", value: (r) => r.email ?? "" },
      { header: "Remarks", value: (r) => r.narration },
    ],
  },
  {
    id: "axis_corp_csv",
    bank: "Axis",
    label: "Axis — Corporate Internet Banking (CSV)",
    fileType: "csv",
    includeHeader: true,
    fields: [
      { header: "PYMT_MODE", value: (_r, c) => c.paymentMode },
      { header: "BENEFICIARY_NAME", value: (r) => r.employeeName },
      { header: "BENE_ACCOUNT_NO", value: (r) => r.accountNumber },
      { header: "IFSC_CODE", value: (r) => r.ifsc },
      { header: "AMOUNT", value: amt2 },
      { header: "DEBIT_ACC_NO", value: (_r, c) => c.debitAccount },
      { header: "VALUE_DATE", value: (_r, c) => dashDate(c) },
      { header: "REMARKS", value: (r) => r.narration },
    ],
  },
  {
    id: "kotak_fixed_txt",
    bank: "Kotak",
    label: "Kotak — Bulk Upload (fixed-width TXT)",
    fileType: "txt",
    includeHeader: false,
    note: "Amount is in paise (no decimal), right-padded with zeros.",
    fields: [
      { header: "Beneficiary Name", width: 40, align: "left", value: (r) => r.employeeName },
      { header: "Account Number", width: 20, align: "left", value: (r) => r.accountNumber },
      { header: "IFSC", width: 11, align: "left", value: (r) => r.ifsc },
      { header: "Amount (paise)", width: 15, align: "right", pad: "0", value: paise },
      { header: "Mode", width: 5, align: "left", value: (_r, c) => c.paymentMode },
      { header: "Narration", width: 30, align: "left", value: (r) => r.narration },
    ],
  },
  {
    id: "sbi_corp_csv",
    bank: "SBI",
    label: "SBI — Corporate (CSV)",
    fileType: "csv",
    includeHeader: true,
    fields: [
      { header: "Beneficiary Account Number", value: (r) => r.accountNumber },
      { header: "Beneficiary Name", value: (r) => r.employeeName },
      { header: "Amount", value: amt2 },
      { header: "IFSC Code", value: (r) => r.ifsc },
      { header: "Transaction Type", value: (_r, c) => c.paymentMode },
      { header: "Credit Narration", value: (r) => r.narration },
    ],
  },
  {
    id: "generic_csv",
    bank: "Generic",
    label: "Generic (CSV)",
    fileType: "csv",
    includeHeader: true,
    fields: [
      { header: "Employee", value: (r) => r.employeeName },
      { header: "Account Number", value: (r) => r.accountNumber },
      { header: "IFSC", value: (r) => r.ifsc },
      { header: "Amount", value: amt2 },
      { header: "Narration", value: (r) => r.narration },
    ],
  },
  {
    id: "generic_xml",
    bank: "Generic",
    label: "Generic (XML)",
    fileType: "xml",
    xml: { root: "Payments", record: "Payment" },
    fields: [
      { header: "Beneficiary Name", tag: "BeneficiaryName", value: (r) => r.employeeName },
      { header: "Account Number", tag: "AccountNumber", value: (r) => r.accountNumber },
      { header: "IFSC", tag: "IFSC", value: (r) => r.ifsc },
      { header: "Amount", tag: "Amount", value: amt2 },
      { header: "Payment Mode", tag: "PaymentMode", value: (_r, c) => c.paymentMode },
      { header: "Narration", tag: "Narration", value: (r) => r.narration },
    ],
  },
];

/** Light metadata for the picker UI. */
export function listBankFormats() {
  return BANK_FORMATS.map((f) => ({
    id: f.id, bank: f.bank, label: f.label, fileType: f.fileType, note: f.note,
  }));
}

// ── Renderers ────────────────────────────────────────────────────────────────

function csvCell(v: Cell, delim: string): string {
  const s = String(v ?? "");
  return /[\n\r"]/.test(s) || s.includes(delim) ? `"${s.replace(/"/g, '""')}"` : s;
}

function pad(v: Cell, width: number, align: "left" | "right" = "left", ch = " "): string {
  let s = String(v ?? "");
  if (s.length > width) s = s.slice(0, width);
  const fill = ch.repeat(Math.max(0, width - s.length));
  return align === "right" ? fill + s : s + fill;
}

function xmlEscape(v: Cell): string {
  return String(v ?? "").replace(/[<>&'"]/g, (c) =>
    ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[c] as string));
}

function renderCsv(fmt: BankFormat, rows: PayoutRow[], ctx: BankExportContext): string {
  const delim = fmt.delimiter ?? ",";
  const lines: string[] = [];
  if (fmt.includeHeader !== false) lines.push(fmt.fields.map((f) => csvCell(f.header, delim)).join(delim));
  rows.forEach((r, i) => lines.push(fmt.fields.map((f) => csvCell(f.value(r, ctx, i), delim)).join(delim)));
  return lines.join("\r\n");
}

function renderTxt(fmt: BankFormat, rows: PayoutRow[], ctx: BankExportContext): string {
  const lines = rows.map((r, i) =>
    fmt.fields.map((f) => pad(f.value(r, ctx, i), f.width ?? 20, f.align ?? "left", f.pad ?? " ")).join(""),
  );
  return lines.join("\r\n");
}

function renderXml(fmt: BankFormat, rows: PayoutRow[], ctx: BankExportContext): string {
  const root = fmt.xml?.root ?? "Records";
  const rec = fmt.xml?.record ?? "Record";
  const body = rows.map((r, i) => {
    const inner = fmt.fields
      .map((f) => {
        const tag = (f.tag ?? f.header).replace(/[^A-Za-z0-9_]/g, "");
        return `    <${tag}>${xmlEscape(f.value(r, ctx, i))}</${tag}>`;
      })
      .join("\n");
    return `  <${rec}>\n${inner}\n  </${rec}>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${root}>\n${body}\n</${root}>`;
}

async function renderXlsx(fmt: BankFormat, rows: PayoutRow[], ctx: BankExportContext): Promise<Blob> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "PunchLog";
  const ws = wb.addWorksheet(fmt.bank);
  ws.columns = fmt.fields.map((f) => ({ header: f.header, width: Math.max(12, f.header.length + 2) }));
  ws.getRow(1).font = { bold: true };
  rows.forEach((r, i) => ws.addRow(fmt.fields.map((f) => f.value(r, ctx, i))));
  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

const EXT: Record<BankFileType, string> = { csv: ".csv", xlsx: ".xlsx", txt: ".txt", xml: ".xml" };
const MIME: Record<BankFileType, string> = {
  csv: "text/csv;charset=utf-8",
  txt: "text/plain;charset=utf-8",
  xml: "application/xml;charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Render the chosen bank format to a file and trigger its download. */
export async function generateBankExport(
  formatId: string,
  rows: PayoutRow[],
  ctx: BankExportContext,
): Promise<void> {
  const fmt = BANK_FORMATS.find((f) => f.id === formatId);
  if (!fmt) throw new Error(`Unknown bank format: ${formatId}`);

  const slug = (s: string) => (s || "Payroll").replace(/[^\w.-]+/g, "_").replace(/^_|_$/g, "");
  const filename = `${slug(ctx.companyName)}_${fmt.bank}_${ctx.monthLabel.replace(/\s+/g, "_")}${EXT[fmt.fileType]}`;

  if (fmt.fileType === "xlsx") {
    download(await renderXlsx(fmt, rows, ctx), filename);
    return;
  }
  const text =
    fmt.fileType === "csv" ? renderCsv(fmt, rows, ctx) :
    fmt.fileType === "txt" ? renderTxt(fmt, rows, ctx) :
    renderXml(fmt, rows, ctx);
  download(new Blob([text], { type: MIME[fmt.fileType] }), filename);
}
