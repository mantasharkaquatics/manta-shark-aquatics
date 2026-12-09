-- ===========================================================================
--  LAUNCH DAY: REMOVE THE TEST FAMILIES  (written 2026-12-09, first version)
--
--  Removes the six test families from the LIVE database
--  (Supabase uobflteojebscsfiortb) and everything that belongs to them:
--  swimmers, lessons, the lesson rows only they were on, points, vouchers,
--  invoices, reports, chat, phones, calendar links, the second guardian and
--  view-only members, and their logins. Nothing else.
--
--  It replaces docs/reset-test-data.sql for launch. That script wipes every
--  family and its table list is from August; it misses point_ledger,
--  make_up_vouchers, fixed_classes, parent_guardians and a dozen newer
--  tables. This one does not keep a list of tables at all: it reads the
--  database's own foreign keys when it runs, so a table added later is
--  covered without editing this file.
--
--  How it decides what to delete
--    * Start: the parents rows whose email is in the list in STEP 2/3.
--    * Then every row that points at something already chosen through a
--      foreign key that deletes or blocks (ON DELETE CASCADE / NO ACTION /
--      RESTRICT), again and again until nothing new turns up.
--    * Columns named parent_id / student_id / student2_id /
--      referrer_parent_id / referred_parent_id that have no foreign key are
--      followed by name.
--    * A lesson row (class_sessions) is removed when every booking on it is
--      a test family's -- otherwise the test lessons would keep holding the
--      coaches' time.
--    * Rows that only point at a test family through ON DELETE SET NULL are
--      kept and the link is cleared (meet results, for example).
--    * SAFETY: if anything chosen belongs to a family NOT in the list (a
--      referral to a real family, say), the real run refuses and the dry run
--      lists it as WARNING.
--
--  ORDER ON LAUNCH DAY
--    0. Supabase -> Database -> Backups: make sure a backup from today exists.
--    1. Stripe, TEST mode: cancel the subscriptions STEP 1 lists (Swim Team)
--       -- "Cancel immediately". Otherwise Stripe keeps sending their monthly
--       test invoices to the site after the families are gone, and every one
--       mails the school an error. Test customers can be deleted too
--       (optional; Stripe test data never charges anyone).
--    2. STEP 1 here (read only). Check the list of families.
--    3. STEP 2: dry run. Deletes for real inside the database and then
--       undoes it, so it proves every foreign key lets go. Read the numbers.
--    4. STEP 3: the real run. Same email list.
--    5. STEP 4: chat photos (Storage), by hand.
--    6. STEP 5: drop the helper function.
--
--  Where to run: Supabase dashboard -> SQL Editor, one step at a time
--  (select the step's text and press Run).
-- ===========================================================================


-- ---------------------------------------------------------------------------
--  STEP 1 -- LOOK. Read only. Every family, oldest first, with the signs of
--  a test account. Commit dec7538 (2026-12-08) says every family on the live
--  site today is a test account; the owner said six.
--  Copy the six emails into STEP 2 and STEP 3.
-- ---------------------------------------------------------------------------

SELECT
  p.email,
  coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')        AS name,
  to_jsonb(p) ->> 'registered_at'                                        AS registered_at,
  (SELECT count(*) FROM public.students s WHERE s.parent_id = p.id)      AS swimmers,
  (SELECT count(*) FROM public.point_ledger l
     WHERE l.parent_id = p.id AND l.stripe_session_id LIKE 'cs_test_%')  AS stripe_test_payments,
  (SELECT count(*) FROM public.point_ledger l
     WHERE l.parent_id = p.id AND l.stripe_session_id LIKE 'cs_live_%')  AS stripe_live_payments,
  (SELECT string_agg(to_jsonb(t) ->> 'stripe_subscription_id', ', ')
     FROM public.team_memberships t
     JOIN public.students s ON s.id = t.student_id
     WHERE s.parent_id = p.id
       AND to_jsonb(t) ->> 'stripe_subscription_id' IS NOT NULL)        AS stripe_subscriptions_cancel_first,
  to_jsonb(p) ->> 'stripe_customer_id'                                   AS stripe_customer,
  p.id                                                                   AS parent_id
FROM public.parents p
ORDER BY to_jsonb(p) ->> 'registered_at' NULLS FIRST, p.email;

-- A family with stripe_live_payments above 0 paid real money: it is NOT a
-- test family, whatever its name says.


-- ---------------------------------------------------------------------------
--  THE HELPER. Run this block once (from CREATE to the closing $fn$;).
--  It only creates a function; it deletes nothing by itself.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._msa_remove_families(p_emails text[], p_apply boolean DEFAULT false)
RETURNS TABLE(step text, table_name text, rows_affected bigint, note text)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
#variable_conflict use_column
DECLARE
  v_report   jsonb := '[]'::jsonb;
  v_emails   text[];
  v_parents  uuid[];
  v_students uuid[];
  v_auth     uuid[];
  v_missing  text;
  n          bigint;
  added      bigint;
  r          record;
  fk         record;
  v_sql      text;
  v_cond     text;
  v_warn     bigint := 0;
  todo       regclass[];
  stuck      regclass[];
  t          regclass;
  moved      boolean;
  nulled     boolean := false;
  pass       int := 0;
  last_err   text := '';
BEGIN
  v_emails := ARRAY(SELECT DISTINCT lower(trim(e)) FROM unnest(p_emails) e WHERE trim(e) <> '');
  IF coalesce(array_length(v_emails, 1), 0) = 0 THEN
    RAISE EXCEPTION 'No emails given.';
  END IF;

  BEGIN  -- everything below is one sub-transaction; the dry run undoes it

    -- The primary key of a table, as a jsonb expression over alias a.
    CREATE TEMP TABLE IF NOT EXISTS _msa_pk(tbl regclass PRIMARY KEY, expr_c text, expr_r text, expr_x text) ON COMMIT DROP;
    CREATE TEMP TABLE IF NOT EXISTS _msa_doom(tbl regclass NOT NULL, pk jsonb NOT NULL, PRIMARY KEY (tbl, pk)) ON COMMIT DROP;
    TRUNCATE _msa_pk, _msa_doom;

    INSERT INTO _msa_pk
    SELECT i.indrelid::regclass,
           'jsonb_build_object(' || string_agg(format('%L, c.%I', a.attname, a.attname), ', ' ORDER BY k.ord) || ')',
           'jsonb_build_object(' || string_agg(format('%L, r.%I', a.attname, a.attname), ', ' ORDER BY k.ord) || ')',
           'jsonb_build_object(' || string_agg(format('%L, x.%I', a.attname, a.attname), ', ' ORDER BY k.ord) || ')'
    FROM pg_index i
    JOIN pg_class cl ON cl.oid = i.indrelid AND cl.relnamespace = 'public'::regnamespace
    CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
    WHERE i.indisprimary
    GROUP BY i.indrelid;

    -- 1. The families.
    SELECT array_agg(id) INTO v_parents FROM parents WHERE lower(email) = ANY (v_emails);
    SELECT string_agg(e, ', ') INTO v_missing
      FROM unnest(v_emails) e WHERE NOT EXISTS (SELECT 1 FROM parents WHERE lower(email) = e);
    IF v_missing IS NOT NULL THEN
      RAISE EXCEPTION 'No family with these emails: %. Nothing was deleted.', v_missing;
    END IF;
    IF array_length(v_parents, 1) <> array_length(v_emails, 1) THEN
      RAISE EXCEPTION 'The % emails matched % families (two families share an email?). Nothing was deleted.',
        array_length(v_emails, 1), array_length(v_parents, 1);
    END IF;
    IF (SELECT expr_c FROM _msa_pk WHERE tbl = 'parents'::regclass) <> 'jsonb_build_object(''id'', c.id)'
       OR (SELECT expr_c FROM _msa_pk WHERE tbl = 'students'::regclass) <> 'jsonb_build_object(''id'', c.id)' THEN
      RAISE EXCEPTION 'parents / students no longer keyed by id; this script needs a look. Nothing was deleted.';
    END IF;

    INSERT INTO _msa_doom SELECT 'parents'::regclass, jsonb_build_object('id', id) FROM unnest(v_parents) id;

    -- 2. Follow everything that belongs to them, until nothing new turns up.
    LOOP
      added := 0;

      -- 2a. Foreign keys that delete or block.
      FOR fk IN
        SELECT c.conrelid::regclass AS child, c.confrelid::regclass AS ref, c.conkey, c.confkey
        FROM pg_constraint c
        WHERE c.contype = 'f'
          AND c.connamespace = 'public'::regnamespace
          AND c.confrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace)
          AND c.confdeltype IN ('a', 'r', 'c')
          AND EXISTS (SELECT 1 FROM _msa_doom d WHERE d.tbl = c.confrelid::regclass)
      LOOP
        IF NOT EXISTS (SELECT 1 FROM _msa_pk WHERE tbl = fk.child) THEN
          RAISE EXCEPTION 'Table % has no primary key; this script needs a look. Nothing was deleted.', fk.child;
        END IF;
        SELECT string_agg(format('c.%I = r.%I', ca.attname, ra.attname), ' AND ')
          INTO v_cond
          FROM unnest(fk.conkey, fk.confkey) AS k(ck, rk)
          JOIN pg_attribute ca ON ca.attrelid = fk.child AND ca.attnum = k.ck
          JOIN pg_attribute ra ON ra.attrelid = fk.ref   AND ra.attnum = k.rk;
        v_sql := format(
          'INSERT INTO _msa_doom SELECT DISTINCT %L::regclass, %s FROM %s c JOIN %s r ON %s
             WHERE %s IN (SELECT pk FROM _msa_doom WHERE tbl = %L::regclass) ON CONFLICT DO NOTHING',
          fk.child, (SELECT expr_c FROM _msa_pk WHERE tbl = fk.child), fk.child, fk.ref, v_cond,
          (SELECT expr_r FROM _msa_pk WHERE tbl = fk.ref), fk.ref);
        EXECUTE v_sql;
        GET DIAGNOSTICS n = ROW_COUNT;
        added := added + n;
      END LOOP;

      -- 2b. Family columns with no foreign key, followed by name.
      v_parents  := ARRAY(SELECT (pk ->> 'id')::uuid FROM _msa_doom WHERE tbl = 'parents'::regclass);
      v_students := ARRAY(SELECT (pk ->> 'id')::uuid FROM _msa_doom WHERE tbl = 'students'::regclass);
      FOR r IN
        SELECT col.table_name AS tname, col.column_name AS cname
        FROM information_schema.columns col
        WHERE col.table_schema = 'public'
          AND col.data_type = 'uuid'
          AND col.column_name IN ('parent_id', 'student_id', 'student2_id', 'referrer_parent_id', 'referred_parent_id')
          AND col.table_name NOT IN ('parents', 'students')
          AND EXISTS (SELECT 1 FROM _msa_pk WHERE tbl = format('public.%I', col.table_name)::regclass)
          AND NOT EXISTS (
            SELECT 1 FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
            WHERE c.contype = 'f' AND c.conrelid = format('public.%I', col.table_name)::regclass
              AND a.attname = col.column_name)
      LOOP
        v_sql := format(
          'INSERT INTO _msa_doom SELECT %L::regclass, %s FROM public.%I c WHERE c.%I = ANY ($1) ON CONFLICT DO NOTHING',
          format('public.%I', r.tname),
          (SELECT expr_c FROM _msa_pk WHERE tbl = format('public.%I', r.tname)::regclass),
          r.tname, r.cname);
        EXECUTE v_sql USING CASE WHEN r.cname LIKE '%parent_id' THEN v_parents ELSE v_students END;
        GET DIAGNOSTICS n = ROW_COUNT;
        added := added + n;
      END LOOP;

      -- 2c. Lesson rows no one else is booked on.
      IF to_regclass('public.class_sessions') IS NOT NULL AND EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'bookings' AND column_name = 'class_session_id') THEN
        INSERT INTO _msa_doom
        SELECT DISTINCT 'class_sessions'::regclass, jsonb_build_object('id', s.id)
        FROM class_sessions s
        JOIN bookings b ON b.class_session_id = s.id
        WHERE jsonb_build_object('id', b.id) IN (SELECT pk FROM _msa_doom WHERE tbl = 'bookings'::regclass)
          AND NOT EXISTS (
            SELECT 1 FROM bookings b2
            WHERE b2.class_session_id = s.id
              AND jsonb_build_object('id', b2.id) NOT IN (SELECT pk FROM _msa_doom WHERE tbl = 'bookings'::regclass))
        ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS n = ROW_COUNT;
        added := added + n;
      END IF;

      EXIT WHEN added = 0;
    END LOOP;

    -- 3. Report what was found, table by table.
    FOR r IN SELECT tbl::text AS tname, count(*) AS c FROM _msa_doom GROUP BY tbl ORDER BY tbl::text LOOP
      v_report := v_report || jsonb_build_object('step', '1 delete', 'table_name', r.tname, 'rows_affected', r.c, 'note', null);
    END LOOP;

    -- Rows that stay but lose their link (ON DELETE SET NULL / SET DEFAULT).
    FOR fk IN
      SELECT c.conrelid::regclass AS child, c.confrelid::regclass AS ref, c.conkey, c.confkey
      FROM pg_constraint c
      WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
        AND c.confdeltype IN ('n', 'd')
        AND EXISTS (SELECT 1 FROM _msa_doom d WHERE d.tbl = c.confrelid::regclass)
        AND EXISTS (SELECT 1 FROM _msa_pk WHERE tbl = c.conrelid::regclass)
    LOOP
      SELECT string_agg(format('c.%I = r.%I', ca.attname, ra.attname), ' AND ')
        INTO v_cond
        FROM unnest(fk.conkey, fk.confkey) AS k(ck, rk)
        JOIN pg_attribute ca ON ca.attrelid = fk.child AND ca.attnum = k.ck
        JOIN pg_attribute ra ON ra.attrelid = fk.ref   AND ra.attnum = k.rk;
      EXECUTE format(
        'SELECT count(*) FROM %s c JOIN %s r ON %s
           WHERE %s IN (SELECT pk FROM _msa_doom WHERE tbl = %L::regclass)
             AND %s NOT IN (SELECT pk FROM _msa_doom WHERE tbl = %L::regclass)',
        fk.child, fk.ref, v_cond,
        (SELECT expr_r FROM _msa_pk WHERE tbl = fk.ref), fk.ref,
        (SELECT expr_c FROM _msa_pk WHERE tbl = fk.child), fk.child) INTO n;
      IF n > 0 THEN
        v_report := v_report || jsonb_build_object('step', '2 kept, link cleared', 'table_name', fk.child::text,
          'rows_affected', n, 'note', 'points at ' || fk.ref::text);
      END IF;
    END LOOP;

    -- 4. SAFETY: nothing chosen may belong to a family outside the list.
    FOR r IN
      SELECT col.table_name AS tname, col.column_name AS cname
      FROM information_schema.columns col
      WHERE col.table_schema = 'public' AND col.data_type = 'uuid'
        AND col.column_name IN ('parent_id', 'student_id', 'student2_id', 'referrer_parent_id', 'referred_parent_id')
        AND EXISTS (SELECT 1 FROM _msa_doom d WHERE d.tbl = format('public.%I', col.table_name)::regclass)
    LOOP
      EXECUTE format(
        'SELECT count(*) FROM public.%I x
           WHERE %s IN (SELECT pk FROM _msa_doom WHERE tbl = %L::regclass)
             AND x.%I IS NOT NULL AND NOT (x.%I = ANY ($1))',
        r.tname, (SELECT expr_x FROM _msa_pk WHERE tbl = format('public.%I', r.tname)::regclass),
        format('public.%I', r.tname), r.cname, r.cname)
      INTO n
      USING CASE WHEN r.cname LIKE '%parent_id' THEN v_parents ELSE v_students END;
      IF n > 0 THEN
        v_warn := v_warn + n;
        v_report := v_report || jsonb_build_object('step', '0 WARNING', 'table_name', r.tname, 'rows_affected', n,
          'note', r.cname || ' is a family NOT in the list -- look before running for real');
      END IF;
    END LOOP;
    IF p_apply AND v_warn > 0 THEN
      RAISE EXCEPTION '% row(s) would touch a family not in the list. Run the dry run (STEP 2) and read the WARNING lines. Nothing was deleted.', v_warn;
    END IF;

    -- 5. The logins: the main accounts and every guardian / view-only member.
    v_auth := ARRAY(
      SELECT (to_jsonb(p) ->> 'auth_user_id')::uuid FROM parents p WHERE p.id = ANY (v_parents)
      UNION
      SELECT (to_jsonb(g) ->> 'auth_user_id')::uuid FROM parent_guardians g
        WHERE jsonb_build_object('id', g.id) IN (SELECT pk FROM _msa_doom WHERE tbl = 'parent_guardians'::regclass));
    v_auth := array_remove(v_auth, NULL);
    IF EXISTS (SELECT 1 FROM coaches WHERE auth_user_id = ANY (v_auth))
       OR EXISTS (SELECT 1 FROM admins WHERE auth_user_id = ANY (v_auth)) THEN
      RAISE EXCEPTION 'A test family''s login is also a coach or admin login. Stop and look. Nothing was deleted.';
    END IF;

    -- 6. Delete. Retries whatever a foreign key still blocks; if a loop of
    --    links blocks everything, clears the optional links of the rows
    --    being deleted once and tries again.
    todo := ARRAY(SELECT DISTINCT tbl FROM _msa_doom);
    LOOP
      pass := pass + 1;
      moved := false;
      stuck := '{}';
      FOREACH t IN ARRAY todo LOOP
        BEGIN
          EXECUTE format('DELETE FROM %s x WHERE %s IN (SELECT pk FROM _msa_doom WHERE tbl = %L::regclass)',
                         t, (SELECT expr_x FROM _msa_pk WHERE tbl = t), t);
          moved := true;
        EXCEPTION WHEN foreign_key_violation THEN
          stuck := stuck || t;
          last_err := SQLERRM;
        END;
      END LOOP;
      todo := stuck;
      EXIT WHEN coalesce(array_length(todo, 1), 0) = 0;
      IF NOT moved THEN
        IF nulled THEN
          RAISE EXCEPTION 'Cannot get past: %. Last error: %. Nothing was deleted.', todo::text, last_err;
        END IF;
        nulled := true;
        FOR r IN
          SELECT c.conrelid::regclass AS tbl, a.attname AS col
          FROM pg_constraint c
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
          WHERE c.contype = 'f' AND NOT a.attnotnull AND c.conrelid = ANY (todo)
        LOOP
          EXECUTE format('UPDATE %s x SET %I = NULL WHERE x.%I IS NOT NULL AND %s IN (SELECT pk FROM _msa_doom WHERE tbl = %L::regclass)',
                         r.tbl, r.col, r.col, (SELECT expr_x FROM _msa_pk WHERE tbl = r.tbl), r.tbl);
        END LOOP;
      END IF;
      IF pass > 30 THEN
        RAISE EXCEPTION 'Still going after 30 passes; stopping. Left: %. Nothing was deleted.', todo::text;
      END IF;
    END LOOP;

    -- 7. Check: none of the chosen rows is left.
    FOR t IN SELECT DISTINCT tbl FROM _msa_doom LOOP
      EXECUTE format('SELECT count(*) FROM %s x WHERE %s IN (SELECT pk FROM _msa_doom WHERE tbl = %L::regclass)',
                     t, (SELECT expr_x FROM _msa_pk WHERE tbl = t), t) INTO n;
      IF n > 0 THEN
        RAISE EXCEPTION '% row(s) still in % after the delete. Nothing was deleted.', n, t;
      END IF;
    END LOOP;

    -- 8. The logins. Their phones, inbox marks and push settings go with them.
    BEGIN
      DELETE FROM auth.users WHERE id = ANY (v_auth);
      GET DIAGNOSTICS n = ROW_COUNT;
      v_report := v_report || jsonb_build_object('step', '3 logins', 'table_name', 'auth.users', 'rows_affected', n, 'note', null);
    EXCEPTION WHEN insufficient_privilege OR foreign_key_violation THEN
      v_report := v_report || jsonb_build_object('step', '3 logins', 'table_name', 'auth.users',
        'rows_affected', coalesce(array_length(v_auth, 1), 0),
        'note', 'NOT deleted (' || SQLERRM || '): delete them in Authentication -> Users: ' || array_to_string(v_auth, ', '));
    END;

    -- 9. Chat photos are files in Storage; SQL may not delete them.
    IF to_regclass('storage.objects') IS NOT NULL THEN
      SELECT count(*) INTO n FROM storage.objects
        WHERE bucket_id = 'chat-photos' AND split_part(name, '/', 1) = ANY (v_parents::text[]);
      v_report := v_report || jsonb_build_object('step', '4 by hand', 'table_name', 'storage chat-photos',
        'rows_affected', n, 'note', CASE WHEN n > 0 THEN 'delete the folders named after these families (STEP 4)' END);
    END IF;

    IF NOT p_apply THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'MSA_DRY_RUN';
    END IF;

  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'MSA_DRY_RUN' THEN RAISE; END IF;
    v_report := v_report || jsonb_build_object('step', '9 DRY RUN', 'table_name', '-', 'rows_affected', 0,
      'note', 'Everything above was deleted and then undone. Nothing changed.');
  END;

  RETURN QUERY
    SELECT x.step, x.table_name, x.rows_affected, x.note
    FROM jsonb_to_recordset(v_report) AS x(step text, table_name text, rows_affected bigint, note text)
    ORDER BY x.step, x.table_name;
END
$fn$;

-- Only the owner (SQL Editor) may run it.
REVOKE ALL ON FUNCTION public._msa_remove_families(text[], boolean) FROM PUBLIC, anon, authenticated;


-- ---------------------------------------------------------------------------
--  STEP 2 -- DRY RUN. Put the six emails in (from STEP 1). Changes nothing.
--  Read every line:
--    "0 WARNING"            -> something belongs to a family NOT in the list.
--                              STEP 3 will refuse until it is gone.
--    "1 delete"             -> what goes, table by table.
--    "2 kept, link cleared" -> rows that stay with the test family's link
--                              blanked (e.g. meet results).
--    "3 logins"             -> the logins that go.
--    "4 by hand"            -> chat photos left for STEP 4.
-- ---------------------------------------------------------------------------

SELECT * FROM public._msa_remove_families(ARRAY[
  'test-family-1@example.com',   -- <<< REPLACE with the six emails from STEP 1
  'test-family-2@example.com',
  'test-family-3@example.com',
  'test-family-4@example.com',
  'test-family-5@example.com',
  'test-family-6@example.com'
], false);


-- ---------------------------------------------------------------------------
--  STEP 3 -- THE REAL RUN. The same six emails. NOT REVERSIBLE (only the
--  backup from step 0 brings them back). Stripe test subscriptions must be
--  cancelled first.
-- ---------------------------------------------------------------------------

-- SELECT * FROM public._msa_remove_families(ARRAY[
--   'test-family-1@example.com',
--   'test-family-2@example.com',
--   'test-family-3@example.com',
--   'test-family-4@example.com',
--   'test-family-5@example.com',
--   'test-family-6@example.com'
-- ], true);

-- Afterwards, STEP 1 again should list only real families (or none).


-- ---------------------------------------------------------------------------
--  STEP 4 -- CHAT PHOTOS, by hand. Supabase does not let SQL delete files.
--  Storage -> chat-photos: delete each folder whose name is a parent_id from
--  STEP 1. To see the folders still there afterwards:
-- ---------------------------------------------------------------------------

-- SELECT DISTINCT split_part(name, '/', 1) AS family_folder
-- FROM storage.objects o
-- WHERE bucket_id = 'chat-photos'
--   AND NOT EXISTS (SELECT 1 FROM public.parents p WHERE p.id::text = split_part(o.name, '/', 1));


-- ---------------------------------------------------------------------------
--  STEP 5 -- Remove the helper.
-- ---------------------------------------------------------------------------

-- DROP FUNCTION public._msa_remove_families(text[], boolean);
