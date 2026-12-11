-- Migration: Add superadmin role to app_role enum
-- MUST be run separately before 20260421000001_* (postgres requires enum commit before use)

ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'superadmin';
