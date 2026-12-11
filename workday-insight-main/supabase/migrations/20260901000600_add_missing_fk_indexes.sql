-- Bug fix (BUGS.md #10): 34 foreign key columns had no covering index —
-- every FK-cascade check and any join/filter on these columns has to
-- sequentially scan the full referencing table. Purely additive: no drops,
-- no behavior change. Ordered high-traffic tables first.

-- High-traffic tables
CREATE INDEX idx_activity_logs_user_id ON public.activity_logs (user_id);
CREATE INDEX idx_app_usage_logs_user_id ON public.app_usage_logs (user_id);
CREATE INDEX idx_break_logs_break_type_id ON public.break_logs (break_type_id);
CREATE INDEX idx_break_logs_company_id ON public.break_logs (company_id);
CREATE INDEX idx_live_view_sessions_requested_by ON public.live_view_sessions (requested_by);
CREATE INDEX idx_ai_usage_logs_user_id ON public.ai_usage_logs (user_id);

-- Everything else
CREATE INDEX idx_profiles_company_id ON public.profiles (company_id);
CREATE INDEX idx_profiles_department_id ON public.profiles (department_id);
CREATE INDEX idx_profiles_shift_id ON public.profiles (shift_id);
CREATE INDEX idx_notifications_company_id ON public.notifications (company_id);
CREATE INDEX idx_break_types_company_id ON public.break_types (company_id);
CREATE INDEX idx_companies_agent_disabled_by ON public.companies (agent_disabled_by);
CREATE INDEX idx_companies_created_by ON public.companies (created_by);
CREATE INDEX idx_shifts_company_id ON public.shifts (company_id);
CREATE INDEX idx_agent_release_updated_by ON public.agent_release (updated_by);
CREATE INDEX idx_agent_release_history_published_by ON public.agent_release_history (published_by);
CREATE INDEX idx_agent_commands_requested_by ON public.agent_commands (requested_by);
CREATE INDEX idx_leave_requests_leave_type_id ON public.leave_requests (leave_type_id);
CREATE INDEX idx_leave_requests_reviewed_by ON public.leave_requests (reviewed_by);
CREATE INDEX idx_regularization_requests_attendance_id ON public.regularization_requests (attendance_id);
CREATE INDEX idx_regularization_requests_reviewed_by ON public.regularization_requests (reviewed_by);
CREATE INDEX idx_issue_reports_user_id ON public.issue_reports (user_id);
CREATE INDEX idx_app_usage_batches_company_id ON public.app_usage_batches (company_id);
CREATE INDEX idx_employee_compensation_created_by ON public.employee_compensation (created_by);
CREATE INDEX idx_employee_compensation_salary_structure_id ON public.employee_compensation (salary_structure_id);
CREATE INDEX idx_payroll_periods_finalized_by ON public.payroll_periods (finalized_by);
CREATE INDEX idx_payroll_periods_reopened_by ON public.payroll_periods (reopened_by);
CREATE INDEX idx_payroll_items_user_id ON public.payroll_items (user_id);
CREATE INDEX idx_payroll_adjustments_company_id ON public.payroll_adjustments (company_id);
CREATE INDEX idx_payroll_adjustments_created_by ON public.payroll_adjustments (created_by);
CREATE INDEX idx_payroll_adjustments_user_id ON public.payroll_adjustments (user_id);
CREATE INDEX idx_ai_seat_allocations_user_id ON public.ai_seat_allocations (user_id);
CREATE INDEX idx_ai_usage_batches_company_id ON public.ai_usage_batches (company_id);
CREATE INDEX idx_employee_bank_details_updated_by ON public.employee_bank_details (updated_by);
