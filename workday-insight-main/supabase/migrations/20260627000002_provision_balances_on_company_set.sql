-- Invited employees never get leave balances.
--
-- handle_new_user() inserts an invited employee's profile with a NULL
-- company_id (only admin signups get company_id at insert). The invite-employee
-- edge function then sets company_id in a SEPARATE UPDATE. The existing
-- AFTER INSERT trigger (provision_leave_balances_for_new_employee) bails out
-- when company_id IS NULL, so invited employees end up with zero leave balances
-- — every leave type shows "0 days left" on the apply-leave dropdown and the
-- dashboard shows no cards.
--
-- Fire the SAME provisioning function when company_id is first set on the
-- profile. The function is idempotent (ON CONFLICT DO NOTHING), so this can't
-- create duplicates for admins who already got provisioned at insert.

CREATE TRIGGER trg_provision_leave_balances_on_company_set
  AFTER UPDATE OF company_id ON public.profiles
  FOR EACH ROW
  WHEN (OLD.company_id IS DISTINCT FROM NEW.company_id AND NEW.company_id IS NOT NULL)
  EXECUTE FUNCTION public.provision_leave_balances_for_new_employee();
