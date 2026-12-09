-- Coach read rights follow is_active (review 2026-12-09).
--
-- The browser policies that let a coach read every swimmer, every skill
-- score, the bookings of their own lessons, their own notes and the lesson
-- recordings only asked "is this login a coach?", not "is this coach still
-- active?". The API routes (requireCoach) and the /coach pages already turn
-- away a coach marked inactive, but a departed coach whose session was still
-- alive could read those tables straight from the database with the public
-- key. Same rules as before, plus `is_active`, and auth.uid() wrapped in a
-- select so Postgres works it out once per query instead of once per row.
--
-- Changes nothing for an active coach. Run on BOTH projects (live and
-- manta-dev). Safe to run twice.

begin;

drop policy if exists coaches_read_students on public.students;
create policy coaches_read_students on public.students for select to authenticated
  using (exists (select 1 from public.coaches c
                 where c.auth_user_id = (select auth.uid()) and c.is_active));

drop policy if exists coaches_read_skill_progress on public.student_skill_progress;
create policy coaches_read_skill_progress on public.student_skill_progress for select to authenticated
  using (exists (select 1 from public.coaches c
                 where c.auth_user_id = (select auth.uid()) and c.is_active));

drop policy if exists coaches_write_skill_progress on public.student_skill_progress;
create policy coaches_write_skill_progress on public.student_skill_progress for all to authenticated
  using (exists (select 1 from public.coaches c
                 where c.auth_user_id = (select auth.uid()) and c.is_active))
  with check (exists (select 1 from public.coaches c
                 where c.auth_user_id = (select auth.uid()) and c.is_active));

drop policy if exists coaches_read_bookings on public.bookings;
create policy coaches_read_bookings on public.bookings for select to authenticated
  using (exists (select 1 from public.class_sessions cs
                 join public.coaches c on c.id = cs.coach_id
                 where cs.id = bookings.class_session_id
                   and c.auth_user_id = (select auth.uid()) and c.is_active));

drop policy if exists coaches_read_own_notes on public.lesson_notes;
create policy coaches_read_own_notes on public.lesson_notes for select to authenticated
  using (coach_id in (select c.id from public.coaches c
                      where c.auth_user_id = (select auth.uid()) and c.is_active));

drop policy if exists coaches_insert_own_notes on public.lesson_notes;
create policy coaches_insert_own_notes on public.lesson_notes for insert to authenticated
  with check (coach_id in (select c.id from public.coaches c
                           where c.auth_user_id = (select auth.uid()) and c.is_active));

drop policy if exists coaches_manage_own_time_off on public.coach_time_off;
create policy coaches_manage_own_time_off on public.coach_time_off for all to authenticated
  using (coach_id = (select c.id from public.coaches c
                     where c.auth_user_id = (select auth.uid()) and c.is_active))
  with check (coach_id = (select c.id from public.coaches c
                          where c.auth_user_id = (select auth.uid()) and c.is_active));

drop policy if exists coaches_upload_audio on storage.objects;
create policy coaches_upload_audio on storage.objects for insert to authenticated
  with check (bucket_id = 'lesson-audio' and exists (
    select 1 from public.coaches c where c.auth_user_id = (select auth.uid()) and c.is_active));

drop policy if exists staff_read_audio on storage.objects;
create policy staff_read_audio on storage.objects for select to authenticated
  using (bucket_id = 'lesson-audio' and (
    exists (select 1 from public.coaches c where c.auth_user_id = (select auth.uid()) and c.is_active)
    or exists (select 1 from public.admins a where a.auth_user_id = (select auth.uid()))));

-- The recordings bucket had no size or type limit: a coach's recorder sends
-- short audio clips (iPad: audio/mp4, Chrome: audio/webm;codecs=opus), so
-- any audio type, 25 MB at most.
update storage.buckets
   set file_size_limit = 26214400,
       allowed_mime_types = array['audio/*']
 where id = 'lesson-audio';

-- Two identical indexes on meet_swimmers(student_id); one is enough.
drop index if exists public.meet_swimmers_student_idx;

commit;
