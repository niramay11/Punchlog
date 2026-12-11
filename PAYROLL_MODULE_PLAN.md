# PunchLog Payroll Module — v1 Plan

*Updated 2026-07-07. Supersedes the 2026-07-02 draft: PUNCHLOG_FUTURE.md (which said "don't build payroll") has since been deleted, so the strategy conflict is resolved; the `email_monthly_payroll_csv` preference has shipped (migration `20260706030000`); and this revision adds the admin-pain-point coverage map, the "effortless UI" month-end flow, and the pricing/feature-flag tie-in.*

## Context

PunchLog owns tamper-proof attendance + leave + regularization end-to-end. Most target customers (Indian SMBs, 10–200 employees) run payroll in a third-party tool (Keka, GreytHR) or a spreadsheet, and re-enter attendance into it by hand every month. Time Doctor bundles payroll at its $11.67 Standard tier — proof the "tracking + payroll in one" bundle sells.

### Competitor research — why this can win
- **GreytHR**: strong statutory compliance, but payroll-specific *support* is weak/slow; PF settings auto-select confusingly; rigid leave-accrual config.
- **Keka**: payroll support response ~6–7 days (worst at month-end when errors are time-critical); 6–10 week implementations; inflexible for non-standard processes; attendance corrections take multiple manual steps to reach payroll; ₹6,999+/mo minimum plus ₹15k–50k implementation fees.
- **Hubstaff / Time Doctor**: wage math from tracked hours, but no Indian statutory support and weak overtime handling.
- **Industry-wide**: the #1 failure mode is **attendance-to-payroll sync** (manual reconciliation → ~2.8% cost leakage and most disputes). The #1 *compliance* failure is misconfiguration sitting undetected for months, not calculation bugs.

**PunchLog's wedge**: zero manual re-entry — payroll reads the same corrected `attendance_records` the admin already trusts. v1 deliberately stays out of statutory math (PF/ESI/PT/TDS) to avoid the misconfiguration trap; that's a defensible v2.

### Scope decisions (confirmed with user)
1. **Core payroll first, statutory later** — salary computation + payslips in v1; PF/ESI/PT/TDS/Form 16 deferred to v2.
2. **Fixed monthly CTC per employee, prorated by attendance/leave** — not hourly (salaried Indian office staff, not gig workers).
3. **Replace the spreadsheet entirely** — primary payroll system for the customer, not a feed into GreytHR/Keka.
4. **Admin/HR only in v1** — employee payslip self-service deferred (more sensitive grant; smaller v1 surface).
5. **R2 presigned-URL export** for payslips/register, consistent with the screenshot/log-download pattern.
6. **Ship as a per-company feature flag (`payroll`)** — slots into the additional-features model (superadmin toggle, like `app_usage`/`live_view`/`jiggler_detection`) and into the planned Professional pricing tier as a headline differentiator.

## Admin pain points → how the module answers each

| # | Admin problem today | How v1 answers it |
|---|---|---|
| 1 | Re-entering attendance into Keka/spreadsheet every month | None. Payroll reads `attendance_records`/`leave_requests` directly; the register is pre-filled the moment the month ends. |
| 2 | LOP disputes — "why was I docked 2 days?" | Every computed number drills down: click an employee's LOP count → day-by-day calendar strip (present / paid leave / LOP), reusing the existing attendance timeline. The evidence is one click away, not a support ticket. |
| 3 | Corrections arriving after payroll is done | Regularizations mutate `attendance_records`; a draft register regenerates on demand. Finalized periods can be reopened (admin-only, audit-logged) and regenerated — vs Keka's multi-step manual resync. |
| 4 | Month-end crunch, slow vendor support | Exception-first review (see UI section) turns a 200-row check into "resolve these 8 flags". No implementation project, no support dependency for arithmetic. |
| 5 | Wrong config discovered months later | Generation is always a **draft preview** with validation warnings (missing salary, zero-attendance employee, mid-month joiner, negative net) that must be looked at before finalize locks the month. |
| 6 | Bonuses, advances, reimbursements don't fit rigid tools | `payroll_adjustments` — free-form addition/deduction lines per employee per month, no hardcoded component list. |
| 7 | Overtime goes unpaid or hand-calculated | v1: register shows each employee's overtime hours (already tracked by the agent) next to pay, one click to convert into an adjustment. Auto OT-rate pay is v1.5. |
| 8 | Joiners/leavers mid-month | `employee_compensation.effective_from/effective_to` is versioned; days before `effective_from` (or after exit) simply aren't payable days — proration falls out of the same day-math, flagged in preview. |
| 9 | Salary confidentiality | New tables RLS-restricted to `admin`/`hr` of the owning company; managers and employees get zero rows. |
| 10 | Payslip distribution | v1: per-employee payslip PDF + full register CSV/XLSX via R2 presigned download. The shipped `email_monthly_payroll_csv` pref gets a real payload: the finalized register, emailed automatically. v2: employee-portal payslips. |
| 11 | No audit trail on pay changes | Compensation is append-only versioned (`effective_from/to`, `created_by`); periods carry `finalized_by/at`, reopens are logged. |

## Effortless UI — the month-end flow

Design principle (matches the rest of the panel): **the admin's job is to review exceptions and click Finalize, not to compute anything.** One page, one obvious next action, everything else a drill-down.

**Page: `/payroll` (admin) and `/hr/payroll`** — a month picker plus a status strip: `Draft → Reviewed → Finalized`, same visual language as the requests/reports pages.

1. **Zero-state / onboarding** — first visit: "Add salaries to get started" → inline `CompensationForm` per employee **plus bulk CSV import** (paste from their existing sheet; map columns; done in minutes — vs Keka's 6-week implementation). Sensible defaults everywhere: calendar-day basis, all existing leave types paid.
2. **Generate preview** — one button. Produces the register table: employee · gross · present/paid-leave/LOP days · OT hours · adjustments · net pay. Loading and empty states match the Reports page.
3. **Exception cards above the table** — "3 employees have no salary set", "2 joined mid-month", "1 has 6+ LOP days", "1 negative net". Each card filters the table to those rows. When no exceptions remain, the Finalize button goes primary.
4. **Inline fixes** — adjustments added from the row (sheet slide-over, like ApplyLeaveSheet); salary fixes deep-link to the employee profile's new Compensation tab; attendance disputes deep-link to the existing regularization flow. **No modal mazes.**
5. **Drill-down transparency** — every day-count is clickable → per-day breakdown drawer (reuses `aggregateAttendance` + the timeline component). This is the anti-dispute feature.
6. **Finalize** — confirmation dialog stating the lock semantics; after locking: download payslips/register, auto-email if `email_monthly_payroll_csv` is on. Reopen lives behind an overflow menu with a mandatory reason.
7. **Mobile** — the register collapses to cards (same pattern as Activity Logs mobile), exceptions stay at top; review-and-finalize must be doable from a phone.

## What already exists (verified against code)

- **Attendance**: `attendance_records.effective_hours` computed server-side at punch-out; `aggregateAttendance()` collapses multi-session days; `getShiftDate()` handles overnight shifts. **Reuse — don't re-derive.**
- **Leave**: `leave_types/leave_balances/leave_requests` with approval + half-days, but **no paid/unpaid concept** — `leave_types.is_paid` is still absent as of 2026-07-07; payroll must add it.
- **Regularization**: approved requests mutate `attendance_records` via RPC — payroll reads the corrected truth.
- **Compensation data**: none anywhere in the schema — clean greenfield.
- **Roles**: `app_role` has `hr` (leave/regularization approver) — natural payroll co-owner with `admin`.
- **Email groundwork**: `companies.email_monthly_payroll_csv` pref exists (default off); the scheduled sender doesn't — payroll's finalized register becomes its payload.
- **Feature flags**: `companies.features TEXT[]` + `src/lib/features.ts` + superadmin SubscriptionDialog — add `payroll` here.
- **Edge function convention**: `admin-api` action router with role checks via `loadCallerContext()` — new payroll actions follow it.

## Design

### New tables (migration `<ts>_payroll_module.sql`)
- **`employee_compensation`** — versioned salary: `user_id`, `company_id`, `monthly_gross`, `basic_amount`, `hra_amount`, `special_allowance_amount`, `effective_from`, `effective_to` (null = current), `created_by`, `created_at`. Versioning keeps finalized history stable through raises.
- **`leave_types.is_paid`** (new column, default `true`; backfill existing types to `true` so nobody is silently LOP'd).
- **`payroll_periods`** — per company per month: `company_id`, `period_month`, `period_year`, `status` (`draft | finalized`), `pay_days_basis` (`calendar_days | fixed_30`), `finalized_at`, `finalized_by`.
- **`payroll_items`** — per employee per period: snapshot `gross_salary`, `total_days_in_period`, `present_days`, `paid_leave_days`, `lop_days`, `lop_amount`, `overtime_hours` (display + one-click adjustment), `net_pay`, `status`.
- **`payroll_adjustments`** — `payroll_item_id`, `type (addition|deduction)`, `label`, `amount`, `note`, `created_by`.

RLS: all payroll tables company-scoped via `get_user_company()`, read/write restricted to `admin`/`hr` — same pattern as `regularization_requests`.

### Calculation (per company, month, year)
1. Total period days from `pay_days_basis`.
2. Present days: shift-aware via `aggregateAttendance()`/`getShiftDate()`; a day counts if `effective_hours > 0` for that shift-date.
3. Paid leave days: approved `leave_requests` with `is_paid=true` overlapping the period (half-days = 0.5).
4. Payable window clipped to the compensation record's `effective_from/to` (joiners/leavers).
5. **LOP days = payable days − present − paid leave.**
6. `daily_rate = gross / total_days`; `lop_amount = lop_days × daily_rate`.
7. `net = gross − lop_amount + Σadditions − Σdeductions`.
8. Always generated as a **draft** with validation warnings; `finalize_payroll` locks.

**Known v1 simplification** (surface, don't hide): a present-but-short day (left early, no half-day leave) is not auto-LOP'd — needs a regularization or manual adjustment. Revisit with usage data.

### Edge function actions (`admin-api`, new `PAYROLL_ACTIONS`, admin/hr-gated)
`get_employee_compensation`, `set_employee_compensation`, `import_compensation_csv`, `generate_payroll_preview`, `add_payroll_adjustment`, `remove_payroll_adjustment`, `finalize_payroll`, `reopen_payroll_period` (admin-only, reason required, audit-logged), `get_payroll_register`, `get_employee_payslip`, `export_payroll_register`, `export_payslip` (R2 presign pattern).

### Frontend
- `src/pages/Payroll.tsx` + `src/pages/hr/Payroll.tsx` (shared core component, both feature-gated on `payroll` — sidebar + search entries follow the `app_usage` precedent).
- `src/hooks/usePayroll.ts`.
- Components: `PayrollRegisterTable` (+ mobile card collapse), `PayrollExceptionCards`, `CompensationForm` (+ Compensation tab on employee profile), `CompensationImportDialog` (CSV), `AdjustmentSheet`, `PayslipView`, `FinalizeDialog`, day-breakdown drawer reusing the attendance timeline.
- `LeaveTypesSettings`: `is_paid` toggle per leave type.
- Settings: `pay_days_basis` in the company settings page.

### Out of scope for v1
PF/ESI/PT/TDS, Form 16, statutory filings, bank disbursal files, employee payslip self-service, salary revision workflows, loan/advance tracking as a module, automatic OT-rate pay (v1.5).

## Rollout phasing
- **v1** — everything above; feature flag off by default, enabled per company by superadmin (Professional-tier feature per the pricing plan).
- **v1.5** — automatic overtime pay (rate × tracked OT), employee-portal payslips, payslip emails to employees, finalized-register auto-email via `email_monthly_payroll_csv`.
- **v2** — Indian statutory: PF/ESI/PT/TDS with guided (validated) setup — attacking the misconfiguration failure mode directly, Form 16, bank advice file.

## Verification
- Apply migration locally; confirm RLS: `employee`/`manager` roles get zero rows on all payroll tables; admin/hr of company A can't read company B.
- Seed: one full-attendance employee, one approved-paid-leave week, one unapproved absence, one mid-month joiner, one with an unpaid-type leave. Hand-verify present/paid-leave/LOP/net for each against `generate_payroll_preview`.
- Mid-period salary change: finalize month N, raise salary effective month N+1, regenerate N → numbers unchanged (versioning holds).
- `finalize → reopen (reason) → regenerate → re-finalize`; audit fields correct at each step.
- Export via R2 presign end-to-end; register CSV matches the on-screen table exactly.
- UI pass on the dev server: zero-state → CSV import → preview → exception cards → inline adjustment → finalize → download; repeat at mobile width; both themes.
