-- 2026-12-21  公告：預約時間發送、發出後修改 (owner)
-- Run on BOTH projects: live (uobflteojebscsfiortb) and manta-dev.
-- After docs/migration-announcement-reads.sql.
--
-- announcements.pending     true = written, waiting for send_at; families do
--                           not see it and nothing has been pushed or emailed.
--                           The 15-minute cleanup cron sends it (lib/
--                           announcements.ts sendDueAnnouncements), sets
--                           pending false and created_at to the moment it went.
-- announcements.send_at     when the desk asked it to go (kept after sending).
-- announcements.want_push   push it when it goes (a scheduled one)
-- announcements.want_email  email it when it goes (a scheduled one)
-- announcements.edited_at   last time the desk changed the words after posting

begin;

alter table public.announcements
  add column if not exists pending boolean not null default false,
  add column if not exists send_at timestamptz,
  add column if not exists want_push boolean not null default false,
  add column if not exists want_email boolean not null default false,
  add column if not exists edited_at timestamptz;

create index if not exists announcements_pending_idx on public.announcements (send_at) where pending and deleted_at is null;

commit;
