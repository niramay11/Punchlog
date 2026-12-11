-- Release history for the agent. Every superadmin "Publish" appends a row.
-- The current live release lives in agent_release (singleton); this is the
-- audit trail and the source of "previous versions to roll back to".
--
-- Rollback in the superadmin UI is just: take an old history row, repost
-- it through publish_release. Nothing magical — same write path.

CREATE TABLE public.agent_release_history (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version        TEXT NOT NULL,
  download_url   TEXT NOT NULL,
  release_notes  TEXT,
  published_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX idx_agent_release_history_published_at
  ON public.agent_release_history (published_at DESC);

ALTER TABLE public.agent_release_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated can read agent_release_history"
  ON public.agent_release_history FOR SELECT
  TO authenticated
  USING (true);

CREATE POLICY "Superadmins can manage agent_release_history"
  ON public.agent_release_history FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'superadmin'))
  WITH CHECK (public.has_role(auth.uid(), 'superadmin'));

-- Seed the current live release into history so the first audit entry
-- isn't missing. If agent_release has no row yet this no-ops.
INSERT INTO public.agent_release_history (version, download_url, release_notes, published_at)
SELECT latest_version, download_url, release_notes, released_at
FROM public.agent_release
WHERE id = 1;
