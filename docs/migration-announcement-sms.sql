-- School notices by text message (owner, 2026-12-25; lib/announcement-sms.ts).
-- Run on BOTH projects (production and manta-dev) before the code is merged.
--
-- announcements: whether the desk chose a text, and what went out.
-- parents.sms_terms_version: the SMS terms a family agreed to at sign-up;
--   only "2026-12-25" or later lists school notices, so only those families
--   are texted. Server only: not granted to the browser roles.

alter table public.announcements
  add column if not exists want_sms boolean not null default false,
  add column if not exists texted_at timestamptz,
  add column if not exists sms_count integer;

alter table public.parents
  add column if not exists sms_terms_version text;

-- The browser roles read parents by named columns only
-- (docs/migration-family-columns.sql); make sure the new one is not among them.
revoke select (sms_terms_version) on public.parents from anon, authenticated;

notify pgrst, 'reload schema';
