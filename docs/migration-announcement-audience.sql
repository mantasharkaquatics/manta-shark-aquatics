-- 2026-12-20  公告：全部會員／只傳給選的會員／封閉某些會員 (owner)
-- Run on BOTH projects: live (uobflteojebscsfiortb) and manta-dev.
--
-- announcements.audience  'all'  = every family, except those in `excluded`
--                          'some' = only the families in `recipients`
-- announcements.excluded   families left out of an 'all' announcement: the ones
--                          the desk unticked for this one, plus every family
--                          blocked at the moment it was posted (a snapshot, so
--                          unblocking later does not show them old ones).
-- announcements.kind       'notice' = school information (closures, schedule
--                          changes): pushed to everyone with the app, emailed
--                          to every chosen family.
--                          'promo'  = events and offers: pushed only to people
--                          who turned on 學校公告與活動 (Apple 4.5.4), emailed
--                          only to newsletter subscribers, with an unsubscribe
--                          link (CAN-SPAM).
-- parents.announcements_blocked  封閉: this family never gets an announcement.
--
-- Server-only, like the rest of announcements (RLS on, no policies). The new
-- parents column is not granted to the browser roles (migration-family-columns).

begin;

alter table public.announcements
  add column if not exists audience text not null default 'all',
  add column if not exists recipients uuid[] not null default '{}',
  add column if not exists excluded uuid[] not null default '{}',
  add column if not exists kind text not null default 'notice',
  add column if not exists emailed_at timestamptz,
  add column if not exists email_count int;

do $$ begin
  alter table public.announcements add constraint announcements_audience_chk check (audience in ('all', 'some'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.announcements add constraint announcements_kind_chk check (kind in ('notice', 'promo'));
exception when duplicate_object then null; end $$;

alter table public.parents
  add column if not exists announcements_blocked boolean not null default false;

commit;
