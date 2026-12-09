-- 2026-12-09  登入的家長讀不到教練的 PIN、Email 和電話
--
-- The policy "Anyone can read coaches" lets every signed-in account read
-- every coaches row, and the table grant gave a login every column --
-- pin_hash included. pin_hash is a plain sha256 of an 8-digit PIN, so a
-- family account could read it through the publishable key and work the
-- PIN out in seconds, then sign in on /coach as that coach (every swimmer,
-- health notes, the coach's tools). email and phone went the same way.
--
-- The browser only ever reads a coach's id, name, is_active and its own row
-- by auth_user_id (login, dashboard, coach portal). Those columns -- and the
-- few the coach portal shows -- stay readable; everything else is read by
-- the server with the service role, as before.
--
-- An allow-list, so a column added to coaches later starts private.
--
-- Run on BOTH projects (live and manta-dev). Safe to run more than once.
-- After running it on live, give the coaches new PINs (Admin > Coaches):
-- the old hashes were readable until now.

revoke select on public.coaches from anon, authenticated;
grant select (id, first_name, last_name, is_active, auth_user_id, bio,
              profile_photo_url, ui_language, default_note_language,
              created_at, updated_at)
  on public.coaches to anon, authenticated;
