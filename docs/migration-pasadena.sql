-- 2026-12-23  Swim Team pool: Boys & Girls Club of Pasadena
--
-- Swim Team practices only, Monday and Wednesday 6:00-7:30 PM (owner). Starts
-- hidden; Admin > Locations opens it. Safe to run again. Run on both projects.
-- No coordinates yet, so check-in there stays with the QR code.

insert into public.locations (id, name, address, sort_order, is_active)
values ('pasadena', 'Boys & Girls Club of Pasadena', '3230 E Del Mar Blvd, Pasadena, CA 91107', 4, false)
on conflict (id) do nothing;

select id, name, address, is_active from public.locations order by sort_order;
