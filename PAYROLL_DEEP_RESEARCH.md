# Payroll Deep Research — Competitor Teardown & Best-in-Class Roadmap

**Date:** 2026-07-14
**Method:** Multi-agent deep-research run — 5 search angles, 21 sources fetched, 99 claims extracted, top 25 adversarially verified by 3-vote panels (19 confirmed, 6 refuted). Facts below are only the claims that survived verification; anything marked *(analysis)* is synthesis on top of the verified evidence, not a cited fact.
**Companion docs:** `PAYROLL_MODULE_PLAN.md` (v1 design, shipped on `feature/payroll-module`), `PRD.md`.

---

## 1. Executive summary

- **Time Doctor is not a payroll competitor.** Verified against its own docs: its "payroll" is a timesheet-to-payment export layer (hours × rates → CSV for PayPal/Wise/Gusto/ADP/Deel/Payoneer). Zero statutory compliance, no tax, no payslips, no salary structures. Time Doctor competes with PunchLog's *attendance/monitoring* side — its payroll gap is actually evidence that "attendance product + real India payroll" is an open lane.
- **greytHR is the India-compliance benchmark to beat** — full PF/ESI/PT/TDS/LWF/gratuity automation, filing-ready ECR/Form 24Q (FVU-validated)/Form 16 outputs, native arrears/loans/increments — at aggressive entry pricing (₹2,495/mo base for 50 employees).
- **Keka is the UX/mid-market benchmark** — it markets a 41-feature table-stakes bar with all statutory forms auto-generated, priced ~4× greytHR at entry (~₹9,999/mo).
- **The verified table-stakes floor for any credible India payroll** is: monthly gross-to-net with the full statutory stack, EPFO ECR text-file generation (ECR 3.0 workflow since Sep 2025), and auto-generated PF ECR, ESI returns, PT returns, Form 16, 24Q, 12BA, 12BB.
- **The pain points that survived verification** map almost exactly onto PunchLog's structural advantage: buyers complain about fake HR↔payroll "integration" (double entry), vendors refusing to disclose error rates, weak support during abnormal events (mid-quarter TDS changes, retro corrections), and mispackaged pricing tiers. PunchLog already owns the attendance/leave/shift data — the single hardest input to get right.

**The strategic claim in one line** *(analysis)*: nobody in this market can say "your payroll inputs are agent-verified attendance, not imported spreadsheets." PunchLog can. Accuracy-by-construction + radical transparency is the wedge; statutory depth is the (large) price of admission.

---

## 2. Competitor teardowns

### 2.1 Time Doctor — verified: no true payroll

*Confidence: high — multiple primary vendor sources, unanimous verifier votes.*

| Aspect | What it actually has |
|---|---|
| Pay computation | Gross only: tracked hours × per-user pay rates; salary or hourly; multi-currency; free-form bonus/deduction adjustments; per-user hourly limits |
| Run workflow | Enable feature → select users → date range → currency → rates → adjustments → export. No draft→finalize, no approval gates beyond timesheet approval |
| Payment execution | None. CSV/ZIP export uploaded manually to PayPal, Wise, Payoneer, Gusto, ADP, Deel. Even the flagship Wise "integration" is manual CSV export + manual upload. "Manual payment" is the default method |
| Statutory compliance | None. No tax withholding, no PF/ESI/PT/TDS equivalents, no filings |
| Payslips, CTC structures, loans, reimbursements, arrears, F&F | None of these exist anywhere in its documentation |

Sources: [timedoctor.com/features/payroll](https://www.timedoctor.com/features/payroll), [support KB: How to Configure and Use Payroll](https://support.timedoctor.com/knowledge/how-to-configure-and-use-payroll-in-time-doctor), [Wise integration page](https://www.timedoctor.com/integrations/wise), [business.com review](https://www.business.com/reviews/time-doctor/). Verified live 2026-07-14.

**Implication** *(analysis)*: exclude Time Doctor from the payroll competitive set. It validates the market gap PunchLog is walking into: a monitoring/attendance product whose payroll story ends at CSV export.

### 2.2 greytHR — the compliance-depth benchmark

*Confidence: high on capabilities (marketing claims corroborated against product help docs); pricing medium.*

- **Statutory stack:** automates PF, ESI, PT, TDS, LWF, gratuity. Auto-generates **filing-ready** outputs: ECR text file for EPFO, ESI upload file, state-wise PT returns, FVU-validated Form 24Q, Form 16.
- **Important precision:** outputs are filing-*ready* files that admins upload manually to EPFO/ESIC/TRACES portals — **not** direct API e-filing. Nobody verified true e-filing anywhere in this research.
- **Payroll-native features:** arrears calculation, loans (auto monthly deduction; **only one concurrent loan per employee**), increments — all inside payroll processing, integrated with attendance (attendance module required, higher plan tiers).
- **Compliance breadth claim:** "100+ Acts, 500+ compliances" incl. state-wise Shops & Establishment, Factory Act, Labour Code readiness — **vendor self-reported**, partly informational tracking rather than automation. Keep attribution if quoted.
- **Pricing (verified from greytHR's own page):** Essential ₹2,495/month base covering 50 employees + ₹45/employee above 50. Essential excludes attendance.

Sources: [greythr.com/payroll-software](https://www.greythr.com/payroll-software), [admin-help.greythr.com](https://admin-help.greythr.com/), [support.greythr.com](https://support.greythr.com/), [greytHR pricing](https://www.greythr.com/pricing).

**Known weaknesses** *(indicative only — from search-phase Capterra reviews and India roundups, not adversarially verified)*: dated interface, limited customization, no guided payroll wizard; payroll support agents "don't have a clear idea about payroll rules," tickets unresolved for months.

### 2.3 Keka — the UX/mid-market benchmark

*Confidence: medium — Keka's run-workflow depth did NOT survive verification; what's below is what did.*

- **Table-stakes framing (attributive, from Keka's own marketing):** 41 features across five categories — core payroll processing, statutory compliance, employee & HR management, security/reporting/analytics, scalability. Statutory form auto-generation positioned as baseline: **PF ECR, ESI returns, PT returns, Form 16, Form 24Q, Form 12BA, Form 12BB — "all filing-ready."**
- **Pricing (converging secondary sources; official page unreachable):** Foundation ~₹9,999/mo (up to 100 employees), Strength ~₹12,999, Growth ~₹15,999 + ~₹150/employee beyond 100; 25-employee billing floor plus setup fee. Roughly **4× greytHR at 50 employees**, though plans aren't feature-equivalent (Keka Foundation includes attendance).
- **⚠️ Refuted (1-2 vote):** Keka's claim of direct bulk bank disbursement (NACH/NEFT/RTGS/IMPS/UPI, penny-drop validation, no manual file uploads). Do not treat Keka as having verified API-level payouts.
- **Not verified at all:** Keka's actual run workflow (draft/finalize gates, arrears engine, loans, reimbursements, F&F), ESS depth. Treat as open questions.

Source: [keka.com/payroll-software-features](https://www.keka.com/payroll-software-features).

### 2.4 Refuted claims — do NOT carry these forward

The adversarial pass killed these; they circulate in competitor comparisons but failed fact-checking:

1. "greytHR is deeper than Keka on PT (15+ states) / Keka's LWF is only partial / Keka minimum-wage updates need manual tickets" — sourced only from a rival vendor's (HROne) unsourced scorecard; Keka's own help docs document automated LWF per pay group. **0-3.**
2. "Neither meets the wage code's 2-day F&F target out of the box" — same biased source. **0-3.**
3. "greytHR includes payroll in ALL paid plans, no setup fees, vs Keka custom pricing" — greytHR marketing framing. **0-3.**
4. Keka's direct bank-rail disbursement claim (above). **1-2.**

---

## 3. India statutory table stakes (verified against government primary sources)

*Confidence: high — EPFO's own documents.*

- **PF remittance mechanics:** employer uploads an **ECR (Electronic Challan-cum-Return) text file per wage month** to the EPFO Unified Portal. Contribution rate selectable **12% or 10%** (default 12%; 10% only for notified categories: bidi/brick/coir/jute/guar-gum industries, <20-employee establishments, sick establishments). Any credible India payroll must emit this exact .txt format every run.
- **ECR 3.0 (effective wage month September 2025):** file format unchanged, workflow tightened — return must be submitted and **approved before** challan generation, stricter validations, OTP instead of DSC. Build against the revamped flow, not the old ECR 2.0 PDF.
- **Deadlines/penalties:** PF due by the 15th of the following month; delays attract Section 7Q interest + Section 14B damages.
- **Baseline statutory output set** (both incumbents converge on this): PF ECR, ESI returns, PT returns (state-wise slabs), TDS Form 24Q (FVU-validated), Form 16, Form 12BA, Form 12BB.

Sources: [EPFO ECR process flow](https://www.epfindia.gov.in/site_docs/PDFs/EPFOUnifiedPortal/ProcessFlow_ECR2.0.pdf), [EPFO Online ECR](https://www.epfindia.gov.in/site_en/Online_ECR.php), [EPFO revamped ECR](https://www.epfindia.gov.in/site_en/revamped_ecr.php).

*(Analysis — standard rates any engine must encode, from the compliance-guide sources; verify each against current notifications at build time: PF 12% employee + 12% employer split EPF/EPS with ₹15,000 wage ceiling; ESI 0.75% employee / 3.25% employer under the ₹21,000 gross threshold; PT per-state slab matrix; LWF per-state rate/frequency matrix; TDS §192 with old vs new regime election and investment declarations.)*

---

## 4. Pain points — what buyers and payroll admins actually complain about

*Confidence: medium. Verified verbatim on Keka's page with links to six Reddit threads (r/hrsoftwares, r/Payroll, r/payrollsystem), but it's a curated sample, not systematic review mining — treat as indicative.*

1. **Fake HR↔payroll integration.** "A lot of tools claim this but still make you jump between systems" — double data entry between attendance/HR and payroll remains the norm.
2. **Vendor opacity on accuracy.** "Ask vendors for their error rates. Some publish this, some don't. Flag it if they can't answer."
3. **Weak support during abnormal events** — mid-quarter TDS slab changes, retroactive corrections across many employees. Normal months are easy; exceptional months are where tools and support collapse.
4. **Mispackaged pricing** — base plans missing key features, expensive plans bundling unused ones.

Corroborating (unverified, search-phase): greytHR Capterra reviews citing payroll support agents without payroll-rule knowledge and months-long ticket resolution.

---

## 5. What "best payroll on the globe" actually means for PunchLog *(analysis)*

The research caveats are explicit: no surviving claim directly defines "best-in-class," so this section is synthesis from the verified table-stakes bar + pain points + PunchLog's position.

### The thesis

Every pain point above is a **data-trust problem**. Payroll is downstream of attendance, leave, and shifts — and every incumbent imports that data from somewhere else (or from a sibling module the buyer doesn't trust). PunchLog's agent *generates* the ground truth. The winning position is:

> **"Payroll that can prove itself."** Every payslip line traces to agent-verified attendance events, every run shows its variance vs last month before you commit, and the product publishes its own reconciliation — the exact transparency buyers say vendors refuse to give.

"Easy to use and 100% effective" translates to three product principles:

1. **Accuracy by construction** — pay-days snapshots come from PunchLog's own attendance/leave/shift state machine (v1 already does this — keep it the spine). No imports, no double entry: pain point #1 eliminated structurally, not by "integration."
2. **Explainability** — every net-pay figure expandable to its inputs: which days, which leave type (paid/LOP), which statutory rule version. Pre-finalize **variance report** ("these 4 people changed >10% vs last month, here's why") turns pain points #2/#3 into a feature.
3. **Compliance as a maintained service** — statutory tables (PT slabs, LWF matrix, PF/ESI thresholds, TDS regimes) as versioned, dated data with effective-from semantics, shipped like app updates, with a visible changelog. Incumbents' support failures during rule changes become PunchLog's marketing moment.

### Table stakes vs delighters

| | Capability |
|---|---|
| **Table stakes** (must exist to be considered) | Full gross-to-net: PF (12%/10%, EPF/EPS split, wage ceiling), ESI (thresholds), PT (state slabs), LWF (state matrix), TDS §192 old/new regime · payslips (PDF, employee-visible) · statutory outputs: **ECR .txt (ECR 3.0 flow)**, ESI file, PT returns, Form 24Q FVU, Form 16, 12BA, 12BB · CTC/salary-structure templates · loans/advances with EMI schedules · reimbursements · arrears · full & final settlement · bank-advice file export · attendance/leave-prorated pay days (✅ v1 has this) |
| **Delighters** (where the market is verifiably weak) | Pre-run variance & anomaly flags · line-item explainability drill-down to attendance events · published error/reconciliation stats · guided run wizard (greytHR verifiably lacks one) · statutory-change changelog with effective dates · retro-correction engine that recomputes and shows the diff instead of manual adjustments · transparent flat pricing (undercut Keka's ₹9,999 entry, avoid greytHR's module-fragmentation) |

### Phased roadmap

**Phase 2 — Statutory core (the credibility phase).** Extend v1's draft→finalize engine with the full gross-to-net stack: PF/ESI/PT/LWF/TDS computation on versioned statutory tables; salary-structure templates (CTC → components); payslip PDF generation + employee visibility; ECR .txt, ESI, and PT output files. *Exit criterion: a real company can run a compliant month end-to-end in PunchLog.*

**Phase 3 — The full lifecycle.** Loans/advances (EMI schedules, payroll auto-deduction — beat greytHR's one-concurrent-loan limit); reimbursements; arrears engine (retro salary revisions recompute past periods as explicit arrear lines — v1's versioned compensation was designed for exactly this); F&F settlement (leave encashment, gratuity, notice recovery); Form 24Q FVU + Form 16 generation; investment-declaration ESS with old/new regime comparison.

**Phase 4 — The moat.** Variance intelligence + published reconciliation; payout rails (research RazorpayX / Cashfree / bank corporate APIs — note **no incumbent verifiably has direct API disbursement**, so even bank-advice-file-done-well matches them, and real API payout leapfrogs them); compliance calendar with deadline nudges (PF by the 15th, etc.); anomaly detection wired to agent data (ghost employees, impossible attendance).

**Sequencing rationale:** statutory depth before payout rails — a payroll that computes correctly but pays via bank file is sellable (that's what incumbents do); a payroll that pays via API but computes PT wrong is a lawsuit.

---

## 6. Open questions for the next research/validation round

1. Keka's actual end-to-end run workflow depth (draft/finalize gates, arrears, loans, reimbursements, F&F) — only its marketing framing survived verification.
2. Do Keka/greytHR offer genuine API-level bank disbursement vs bank-file export? Which Indian payout rails (RazorpayX, Cashfree, ICICI/HDFC corporate APIs) could PunchLog integrate?
3. Systematic third-party review mining (G2, Capterra, Gartner Peer Insights) on accuracy, compliance-update lag, and support quality — to validate the pain-point synthesis beyond Keka's curated sample.
4. True TDS depth per product (old/new regime handling, investment-proof workflows, 24Q FVU e-filing, digitally signed Form 16) and the real PT/LWF state-matrix automation level — the direct comparison claim on this was refuted 0-3.

## 7. Source register

**Primary (government):** EPFO ECR process flow, Online ECR, revamped-ECR pages (epfindia.gov.in).
**Primary (vendor):** timedoctor.com feature/integration pages + support KB; greythr.com product/pricing + admin-help/support portals; keka.com payroll-features page.
**Secondary/blog (used with attribution, several vendor-biased):** hrone.cloud Keka-vs-greytHR (partially refuted — use with care), greythr.com blog, mewurk.com, darwinbox.com, business.com Time Doctor review, paybooks.in state-wise compliance guide, salarybox.in 2026 compliance guide, qkrbiz.com multi-state compliance, runtimehrms.com, myndsolution.com, hrsuggest.com.
**Forum:** Capterra greytHR reviews; Reddit r/hrsoftwares, r/Payroll, r/payrollsystem (via Keka's curation — direct fetch blocked).

*Full verification journal (per-claim votes and evidence): workflow run `wf_aa237773-9bd`, 103 agents, 2026-07-14.*
