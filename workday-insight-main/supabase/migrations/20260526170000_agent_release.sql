-- Agent release publishing model.
-- Splits "what version is available + where to download it" (controlled by
-- superadmin, global across all tenants) from "what version is required for
-- my company's employees" (controlled by each company admin, still lives in
-- app_settings). Avoids per-tenant binary management while letting each
-- company stagger when their employees get forced to update.

CREATE TABLE public.agent_release (
  -- Singleton row: id is always 1. Use UPSERT with onConflict:'id'.
  id             INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  latest_version TEXT    NOT NULL,
  download_url   TEXT    NOT NULL,
  release_notes  TEXT,
  released_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by     UUID    REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE public.agent_release ENABLE ROW LEVEL SECURITY;

-- Any authenticated user reads the current release. Both superadmins (who
-- publish) and company admins (who view "what's available") need this.
-- The agent itself uses the service_role key via the edge function, which
-- bypasses RLS — no special agent policy needed.
CREATE POLICY "Authenticated can read agent_release"
  ON public.agent_release FOR SELECT
  TO authenticated
  USING (true);

-- Only superadmins can write. Company admins see this card as read-only.
CREATE POLICY "Superadmins can manage agent_release"
  ON public.agent_release FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'superadmin'))
  WITH CHECK (public.has_role(auth.uid(), 'superadmin'));

-- Seed the singleton row so the UPSERT pattern works without special-casing
-- the first publish. Initial values are deliberately blank — superadmin
-- must publish a real release before the agent will pick up an update flow.
INSERT INTO public.agent_release (id, latest_version, download_url, release_notes)
VALUES (1, '1.0.0', '', 'Initial release.')
ON CONFLICT (id) DO NOTHING;
