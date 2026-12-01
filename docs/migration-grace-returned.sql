-- A late-cancel pass given back (owner, 2026-12-01, 20-role test 決定 13).
-- A family that late-cancelled in the app and sent a doctor's note the next
-- day: the desk voids the voucher with "因病（有醫生證明），還回這個月的晚取消機會"
-- ticked, and the month's pass is theirs again. Run on BOTH projects (live
-- uobflteojebscsfiortb and manta-dev). Safe to run twice.
begin;

alter table public.make_up_vouchers
  add column if not exists grace_returned boolean not null default false;

-- One pass a month per swimmer, not counting one given back.
drop index if exists public.make_up_vouchers_one_grace_a_month;
create unique index if not exists make_up_vouchers_one_grace_a_month
  on public.make_up_vouchers (student_id, grace_month)
  where grace_month is not null and not grace_returned;

commit;
