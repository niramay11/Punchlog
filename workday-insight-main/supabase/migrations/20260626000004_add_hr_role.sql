-- Add 'hr' to the app_role enum.
-- HR users access the HR portal (/hr/*) for leave approval.
-- 'manager' is kept for future use in other portals.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'hr';
