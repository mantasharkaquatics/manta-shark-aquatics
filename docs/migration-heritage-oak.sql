-- 2026-12-23  Third pool: Heritage Oak Private School (Yorba Linda)
--
-- Starts hidden from families; Admin > Locations opens it. Safe to run again:
-- an existing row keeps what the desk saved, and only gets the coordinates if
-- it has none. Run on both projects,
-- AFTER the code with the per-pool "I'm here" check is live: the coordinates
-- turn that button on.
--
-- Address: heritageoak.org. Coordinates: the owner's. No phone on purpose --
-- (714) 524-1350 is the school's office, not ours.

insert into public.locations (id, name, address, map_url, sort_order, is_active, lat, lng, checkin_radius_m)
values (
  'heritage-oak', 'Heritage Oak Private School',
  '16971 Imperial Hwy, Yorba Linda, CA 92886',
  'https://www.google.com/maps/search/?api=1&query=33.902588,-117.836262',
  3, false, 33.902588, -117.836262, 150
)
on conflict (id) do update set
  lat = coalesce(public.locations.lat, excluded.lat),
  lng = coalesce(public.locations.lng, excluded.lng);

select id, name, address, is_active, lat, lng from public.locations order by sort_order;
