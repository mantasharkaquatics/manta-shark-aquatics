-- 2026-12-20  公告：誰看了、誰按了「收到」、沒看的再提醒 (owner)
-- Run on BOTH projects: live (uobflteojebscsfiortb) and manta-dev.
-- After docs/migration-announcement-audience.sql.
--
-- announcement_reads: one row per family member (or the family's email) who
--   saw an announcement. `who` is the person's auth user id, or 'email' for a
--   click on the email's button. `via`: 'app' (the phone app's 通知 list),
--   'web' (the same list on the website), 'email' (the email's button).
--   `acked_at`: they pressed 收到 (only on announcements that ask for it).
-- announcements.needs_ack           the desk asked families to press 收到
-- announcements.remind_after_hours  remind the families who have not seen it
--                                   this many hours after posting (once)
-- announcements.auto_reminded_at    when that reminder went
-- announcements.reminders           every reminder sent, newest last:
--                                   [{ at, auto, push, email, families }]
-- Server-only (RLS on, no policies), like announcements.

begin;

create table if not exists public.announcement_reads (
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  parent_id uuid not null references public.parents(id) on delete cascade,
  who text not null,
  via text not null check (via in ('app', 'web', 'email')),
  seen_at timestamptz not null default now(),
  acked_at timestamptz,
  primary key (announcement_id, parent_id, who)
);
alter table public.announcement_reads enable row level security;
create index if not exists announcement_reads_parent on public.announcement_reads (parent_id);

alter table public.announcements
  add column if not exists needs_ack boolean not null default false,
  add column if not exists remind_after_hours int,
  add column if not exists auto_reminded_at timestamptz,
  add column if not exists reminders jsonb not null default '[]'::jsonb;

do $$ begin
  alter table public.announcements add constraint announcements_remind_chk check (remind_after_hours is null or remind_after_hours between 1 and 336);
exception when duplicate_object then null; end $$;

commit;
