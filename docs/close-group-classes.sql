-- 1-on-4 closed for the first launch (owner, 2026-12-07): the coaches' 1-on-4
-- ("group") blocks of hours are deleted, so that time is simply not offered.
-- The code switch is GROUP_CLASSES_OPEN in lib/points.ts.
-- Run once on production. Lessons already taught, and their records, are
-- untouched; no family had a 1-on-4 booked ahead when this was written.
-- To reopen 1-on-4 later: paint group blocks again in Admin > Zones and set
-- GROUP_CLASSES_OPEN back to true.

begin;

delete from coach_availability_zones where zone_type = 'group';

-- What is left: private and team blocks only.
select zone_type, count(*) from coach_availability_zones group by 1 order by 1;

commit;
