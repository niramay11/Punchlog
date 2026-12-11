-- Migration: Add shift configuration and effective hours tracking
-- Purpose: Support night shifts (cross-midnight), accurate break-deducted hours

-- 1. Add effective_hours and total_break_minutes to attendance_records
ALTER TABLE public.attendance_records
  ADD COLUMN IF NOT EXISTS effective_hours NUMERIC,
  ADD COLUMN IF NOT EXISTS total_break_minutes NUMERIC DEFAULT 0;

-- 2. Add shift configuration settings (per company via app_settings)
INSERT INTO public.app_settings (company_id, key, value)
SELECT company_id, 'shift_start_time', '09:00'
FROM public.app_settings
WHERE key = 'idle_threshold_minutes'
  AND NOT EXISTS (
    SELECT 1 FROM public.app_settings a2
    WHERE a2.company_id = app_settings.company_id AND a2.key = 'shift_start_time'
  );

INSERT INTO public.app_settings (company_id, key, value)
SELECT company_id, 'shift_end_time', '18:00'
FROM public.app_settings
WHERE key = 'idle_threshold_minutes'
  AND NOT EXISTS (
    SELECT 1 FROM public.app_settings a2
    WHERE a2.company_id = app_settings.company_id AND a2.key = 'shift_end_time'
  );
