# Payroll — Status & Roadmap

**Last updated:** 2026-07-15
**Branch:** `feature/payroll-module`
**Companion docs:** `PAYROLL_MODULE_PLAN.md` (original v1 design), `PAYROLL_DEEP_RESEARCH.md` (competitor teardown + market analysis).

This is the working reference for where the payroll module stands and what's next. Read it before picking payroll back up.

---

## 1. What's built (current progress)

### Already on the branch before this work (commit 93c99cf)
- **v1 core engine** — versioned per-employee compensation, monthly `draft → finalized` periods, attendance + approved-paid-leave prorated pay-days, free-form adjustments (bonus / advance / reimbursement). Migration `20260707010000_payroll_module.sql`. Admin/HR-only RLS.
- Exception-first Payroll page (generate → resolve exception cards → finalize).

### Built this session (on top of v1)
1. **Settings → Salary structures only.** Per-employee salary setting was removed from Settings (it lives on the employee profile); Settings now holds just the CTC templates.
2. **Flexible CTC components.** A configurable component list per structure — each component is `% of gross`, `% of basic`, `flat ₹`, or `remainder` (exactly one remainder, so a payslip always sums to gross). Presets for common Indian components (conveyance, medical, LTA, DA…).
3. **Named salary structures, assigned per employee.** `salary_structures` table — grade-based templates ("Executive", "Staff", "Intern") employees are assigned to. Deliberately per-structure, not free-form per employee, to keep payroll auditable. One default per company; unassigned employees use it.
4. **Structure snapshot immutability.** `employee_compensation` now stores `salary_structure_id`, `salary_structure_name` (name at the time), and `components_snapshot` (resolved components with rupee amounts). The edge function resolves the structure **server-side** and snapshots it — nothing recomputes from the live structure, so reassigning/renaming a structure never rewrites a historical package. Also closes a security gap (basic no longer trusted from the client).
5. **Payslip PDF.** `src/lib/payslip.ts` (jsPDF). Per-employee + bulk ("one PDF, one page each"), branded (logo + name), side-by-side earnings/deductions, net-pay band, amount-in-words. Earnings − deductions always reconciles to the finalized net. (₹ prints as "Rs." — jsPDF's built-in fonts lack the glyph.)
6. **Salary register + bank-advice XLSX.** `src/lib/payrollExport.ts` (exceljs). Two sheets: full Salary Register (component columns = union across employees' structures, totals row) and Bank Advice (payable amounts, beneficiary details).
7. **Bank Export Engine.** `src/lib/bankExport.ts` — a declarative format registry (HDFC/ICICI/Axis/Kotak/SBI + generic) with renderers for CSV / XLSX / fixed-width TXT / XML. Adding a bank = one registry entry. Export dialog: pick format, payment mode, value date, debit account.
8. **Employee bank details.** `employee_bank_details` table (dedicated, admin/HR-only RLS — NOT columns on `profiles`, whose read policies are broader). Profile card with masked account display + soft IFSC validation. Wired into the export engine so bank files carry real account/IFSC.
9. **Employee profile UI cleanup.** Stats moved to top; agent status moved to bottom; removed Attendance History, Idle Events, and Screenshots cards (now deep-linked). Header buttons: **View activity** (`/activity?employee=<id>`, pre-filtered), **View screenshots** (`/screenshots?user_id=<id>`, pre-filtered), **Process payroll** (`/payroll`). Improved Compensation + Bank Details card UI. Department shown as a badge; role badge removed.

### New migrations this session (apply in order)
| Migration | Purpose | Note |
|---|---|---|
| `20260714010000_company_ctc_structure.sql` | basic/HRA percent on companies | **Superseded** by structures — dead columns, harmless |
| `20260715010000_company_ctc_components.sql` | CTC component list on companies | **Superseded** — used only to seed the default structure |
| `20260715020000_salary_structures.sql` | salary_structures table + profiles.salary_structure_id | Live |
| `20260715030000_compensation_structure_snapshot.sql` | snapshot columns on employee_compensation | Live |
| `20260715040000_employee_bank_details.sql` | bank details table | Live |

### Verification done (pre-deploy)
- **Payroll math: 15/15 scenarios** correct (full month, LOP, paid-leave offset, mid-month joiner, fixed-30, adjustments, half-day).
- **Contract consistency:** all 8 edge-function actions the UI calls exist; all direct-RLS reads target real tables.
- **Migration stack:** ordered and dependency-coherent.
- **Types:** payroll code is clean. The 33 project-wide TS errors are the repo's pre-existing stale-`types.ts` issue (unrelated columns) and **do not block the build** (`vite build` = esbuild, no tsc).

---

## 2. Deployment checklist (do these to ship)

1. **Apply the 5 migrations** above, in order.
2. **Reconcile + deploy `admin-api` carefully.** The deployed function runs *ahead* of this clone (Lovable drift) — diff deployed vs local, merge, then deploy. Do **not** blind-push local over it. `generate_payroll_preview`, finalize/reopen, and the structure-snapshot logic live there.
   - Direct-RLS features (salary structures, bank details, reading compensation, the dialog's snapshot fallback) work **without** an admin-api deploy — migrations alone suffice.
3. **Enable the `payroll` feature flag** for the test company (superadmin).
4. *Optional:* regenerate Supabase types (`supabase gen types`) to clear the 33 TS errors and drop the `as any` casts.
5. **Review non-payroll working-tree changes** before pushing (leave sheets, Guide, Dashboard, HR inbox were dirty — `git diff` them).

---

## 3. Known limitations (must-fix / accepted)

- **⚠️ LOP over-counts (the big one).** Presence = punch-days only; payable = every calendar day in the window. So weekends, holidays, and (for an in-progress month) future days all count as "loss of pay." Real absences are massively overstated. **This is the #1 correctness issue — see roadmap §4.1.**
- **First-time salary effective date defaults to *today*,** not the 1st of the month → the payable window starts mid-month for a new salary. Should default to month start.
- **`payroll_items` doesn't snapshot components** — only `employee_compensation` does. Fine while nothing statutory keys off components; must fix when PF/HRA-exemption math arrives.
- **Bank export column specs are templates** — realistic but may not match a given bank's current version; admin should confirm against their bank's spec.
- **Employee self-service deferred** — employees can't log into the panel, so admin/HR enter bank details for now.

---

## 4. Roadmap / future goals

### 4.1 Immediate next iteration (fixes the LOP bug)
- **Working-days pay basis.** Compute presence/LOP against *working days* (using shift `working_days` + `company_holidays` / calendar-gate data), so weekends/holidays are paid and only genuine absences on working days are docked. This is the correct payroll behaviour and makes the numbers sane.
- **Completed-months-only guard.** Block finalizing an in-progress month (or cap it at today), and default the page to last month, so future days can't count as absence.
- **Default first-time salary effective date to the 1st of the month.**

### 4.2 Pay basis / cycle / model (the "different companies pay differently" axis)
Three distinct, differently-sized problems — **keep them separate**:

- **Basis** (denominator + payable universe) — *near-term.* Extend the existing `pay_days_basis` enum: `calendar_days | fixed_30 | fixed_26 | working_days`. Covers "monthly-calendar vs working-days" — 90% of salaried variation. The engine is already basis-parameterized; this is config + a branch, not a rewrite. Store as a per-company setting first; move onto a **pay group** when a company needs *mixed* bases (salaried staff vs factory workers) — reuse the salary-structures pattern.
- **Cycle** (monthly | weekly | fortnightly | semi-monthly) — *later, structural.* Breaks the `(year, month)` period key; periods become date ranges. Deliberate later phase.
- **Pay model** (salaried-prorated vs **hourly / daily-wage**) — *separate track, validate demand.* Different segment (blue-collar/contract), almost a parallel engine ("units worked × rate"). Even Keka/greytHR treat wage-based as a separate module.

### 4.3 Statutory core (the credibility phase — from PAYROLL_DEEP_RESEARCH.md)
- PF, ESI, PT, TDS on **versioned, effective-dated statutory tables** (someone owns their maintenance).
- Filing-ready outputs: **ECR .txt** (EPFO, ECR 3.0 flow), ESI file, state-wise PT, Form 24Q (FVU), Form 16, 12BA, 12BB.
- Snapshot components onto `payroll_items` (prereq for PF/HRA-exemption math).
- Statutory deductions on the payslip.
- **Gate this on a validation pilot** — put the non-statutory core in front of 1–2 real tenants for a couple of month-ends first; the recurring "now do my ECR/Form 16" ask is the signal to commit.

### 4.4 Lifecycle depth
- Loans/advances (EMI schedules, auto-deduction — beat greytHR's one-concurrent-loan limit), reimbursements, **arrears engine** (retro revisions → arrear lines; versioned compensation already supports this), **full & final settlement** (leave encashment, gratuity, notice recovery).

### 4.5 Payout rails
- Bank-detail capture ✅ done. Next: **API-level disbursement** (research RazorpayX / Cashfree / bank corporate APIs) — note no incumbent verifiably has direct API payout, so even bank-file-done-well matches them. After validation.

---

## 5. Guiding principle

**Config-driven, not hardcoded.** We've applied this four times now — CTC as components, salary structures per grade, bank formats as a registry, and (next) pay basis as an enum/config. Adding a variant should be *data*, not a rewrite. Keep betting on this; it's what stops payroll becoming a pile of special cases.

The strategic wedge (from the research): **"payroll that can prove itself"** — every figure traces to agent-verified attendance, variance is shown before finalize, and statutory tables are maintained like app updates. Nobody else can say their payroll inputs are agent-verified rather than imported.
