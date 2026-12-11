-- Stop auto-creating a default subscription when a company is registered.
-- Subscriptions must now be explicitly created by a superadmin via the admin panel,
-- so companies pending setup don't appear with misleading trial/monthly defaults.

DROP TRIGGER IF EXISTS on_company_created ON public.companies;
DROP FUNCTION IF EXISTS public.create_default_subscription();
