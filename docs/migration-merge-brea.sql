-- 2026-12-27  Brea is Heritage Oak: one pool, one row
--
-- The owner confirmed that "Brea" and Heritage Oak Private School are the same
-- pool. Everything on file under brea moves to heritage-oak, past lessons
-- included, and the brea row goes. Points, payments and swimmers name no pool.
--
-- Run AFTER the code with DEFAULT_LOCATION_ID = 'heritage-oak' is live, on both
-- projects. manta-dev needs docs/migration-heritage-oak.sql (and
-- docs/migration-pasadena.sql) first. Safe to run again. All or nothing.
--
-- What families see afterwards: heritage-oak keeps its own "open to families"
-- setting. While it is hidden NOBODY can book online, so: save the coaches'
-- hours on the new times first, then open it on Admin > Locations. Opening it
-- also puts it on the public website.

begin;

do $$ begin
  if not exists (select 1 from public.locations where id = 'heritage-oak') then
    raise exception 'heritage-oak is missing: run docs/migration-heritage-oak.sql first';
  end if;
  if not exists (select 1 from public.locations where id = 'pasadena') then
    raise exception 'pasadena is missing: run docs/migration-pasadena.sql first';
  end if;
end $$;

-- The Swim Team's practices on file under brea are the Pasadena ones (Monday
-- and Wednesday 6:00-7:30; owner, 2026-12-27).
update public.coach_availability_zones set location_id = 'pasadena'
 where location_id = 'brea' and zone_type = 'team'
   and weekday in (1, 3) and start_time = '18:00' and end_time = '19:30';

update public.coach_availability_zones set location_id = 'heritage-oak' where location_id = 'brea';
update public.class_sessions           set location_id = 'heritage-oak' where location_id = 'brea';
update public.pool_closures            set location_id = 'heritage-oak' where location_id = 'brea';
update public.announcements            set location_id = 'heritage-oak' where location_id = 'brea';

alter table public.coach_availability_zones alter column location_id set default 'heritage-oak';

-- The lesson's pool, as in docs/migration-locations.sql; only the last
-- resort changes.
create or replace function public.class_session_location() returns trigger
language plpgsql as $$
declare
  has_date boolean;
  loc text;
begin
  if tg_op = 'INSERT' and new.location_id is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.location_id is distinct from old.location_id then
      return new;
    end if;
    if new.coach_id is not distinct from old.coach_id
       and new.session_date is not distinct from old.session_date
       and new.start_time is not distinct from old.start_time then
      return new;
    end if;
  end if;

  select exists (
    select 1 from public.coach_availability_zones
    where coach_id = new.coach_id and kind = 'date' and override_date = new.session_date::date
  ) into has_date;

  select z.location_id into loc
  from public.coach_availability_zones z
  where z.coach_id = new.coach_id
    and z.zone_type <> 'closed'
    and ((has_date and z.kind = 'date' and z.override_date = new.session_date::date)
      or (not has_date and z.kind = 'weekly' and z.weekday = extract(dow from new.session_date::date)::int))
  order by
    case when z.start_time::time <= new.start_time::time and new.start_time::time < z.end_time::time then 0 else 1 end,
    least(abs(extract(epoch from (z.start_time::time - new.start_time::time))),
          abs(extract(epoch from (z.end_time::time - new.start_time::time))))
  limit 1;

  new.location_id := coalesce(loc, 'heritage-oak');
  return new;
end $$;

delete from public.locations where id = 'brea';
update public.locations set sort_order = case id when 'heritage-oak' then 1 when 'monrovia' then 2 when 'pasadena' then 3 else sort_order end;

commit;

select l.id, l.name, l.is_active,
  (select count(*) from public.coach_availability_zones z where z.location_id = l.id) as zones,
  (select count(*) from public.class_sessions s where s.location_id = l.id) as lessons
from public.locations l order by l.sort_order;
