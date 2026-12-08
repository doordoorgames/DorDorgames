-- Apply after supabase-room-activation.sql, during the coordinated API/browser cutover.
BEGIN;

ALTER TABLE public.players
  ADD COLUMN IF NOT EXISTS guest_token_hash text,
  ADD COLUMN IF NOT EXISTS guest_token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS voice_peer text,
  ADD COLUMN IF NOT EXISTS voice_expires_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS tfadhloon_guest_token_hash
  ON public.players (guest_token_hash) WHERE guest_token_hash IS NOT NULL;

CREATE OR REPLACE FUNCTION public.tfadhloon_join_room(
  p_code text, p_name text, p_hash text, p_expiry timestamptz
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  room public.games%ROWTYPE;
  capacity integer;
BEGIN
  SELECT * INTO room FROM public.games WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF room.status IS DISTINCT FROM 'lobby' THEN RETURN 'started'; END IF;
  IF EXISTS (SELECT 1 FROM public.players WHERE game_code = p_code AND name = p_name) THEN
    RETURN 'duplicate';
  END IF;
  SELECT CASE WHEN value::text ~ '^[0-9]{1,5}$' THEN value::text::integer END
    INTO capacity FROM public.settings WHERE key = 'max_players';
  IF (SELECT count(*) FROM public.players WHERE game_code = p_code) >= coalesce(capacity, 101) THEN
    RETURN 'full';
  END IF;

  INSERT INTO public.players(game_code, name, is_host, is_ready, guest_token_hash, guest_token_expires_at)
    VALUES (p_code, p_name, false, true, p_hash, p_expiry);
  room := pg_catalog.jsonb_populate_record(room, pg_catalog.jsonb_build_object(
    'player_order', coalesce(pg_catalog.to_jsonb(room.player_order), '[]'::jsonb) || pg_catalog.jsonb_build_array(p_name)
  ));
  UPDATE public.games SET player_order = room.player_order WHERE code = p_code;
  RETURN 'joined';
END;
$$;

CREATE OR REPLACE FUNCTION public.tfadhloon_remove_guest(p_code text, p_name text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  room public.games%ROWTYPE;
BEGIN
  SELECT * INTO STRICT room FROM public.games WHERE code = p_code FOR UPDATE;
  DELETE FROM public.players WHERE game_code = p_code AND name = p_name AND NOT is_host;
  IF NOT FOUND THEN RETURN; END IF;
  room := pg_catalog.jsonb_populate_record(room, pg_catalog.jsonb_build_object(
    'player_order', coalesce(pg_catalog.to_jsonb(room.player_order), '[]'::jsonb) - p_name
  ));
  UPDATE public.games SET player_order = room.player_order WHERE code = p_code;
END;
$$;

DO $$
DECLARE
  room_table text;
  routine regprocedure;
  columns text;
  room_view regclass;
BEGIN
  FOREACH room_table IN ARRAY ARRAY['games', 'players', 'game_rounds', 'tfadhloon_room_claims'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', room_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', room_table);
    SELECT string_agg(quote_ident(column_name), ', ') INTO columns
      FROM information_schema.columns WHERE table_schema = 'public' AND information_schema.columns.table_name = room_table;
    EXECUTE format('REVOKE ALL (%s) ON public.%I FROM PUBLIC, anon, authenticated', columns, room_table);
    EXECUTE format('DROP POLICY IF EXISTS tfadhloon_browser_denied ON public.%I', room_table);
    EXECUTE format('CREATE POLICY tfadhloon_browser_denied ON public.%I AS RESTRICTIVE TO anon, authenticated USING (false) WITH CHECK (false)', room_table);
    IF EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public' AND tablename = room_table) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', room_table);
    END IF;
  END LOOP;

  -- A view can otherwise read room tables using its owner's privileges.
  FOR room_view IN
    WITH RECURSIVE room_relations(oid) AS (
      SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname IN ('games', 'players', 'game_rounds', 'tfadhloon_room_claims')
      UNION
      SELECT r.ev_class FROM room_relations t
        JOIN pg_depend d ON d.refclassid = 'pg_class'::regclass AND d.refobjid = t.oid
        JOIN pg_rewrite r ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid
        JOIN pg_class view_relation ON view_relation.oid = r.ev_class AND view_relation.relkind IN ('v', 'm')
    )
    SELECT c.oid::regclass FROM room_relations t JOIN pg_class c ON c.oid = t.oid WHERE c.relkind IN ('v', 'm')
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE %s FROM PUBLIC, anon, authenticated', room_view);
  END LOOP;

  FOR routine IN
    SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN (
      'tfadhloon_activate_room', 'tfadhloon_join_room', 'tfadhloon_remove_guest',
      'advance_tfadhloon_turn', 'submit_tfadhloon_answer', 'award_tfadhloon_points'
    )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', routine);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', routine);
  END LOOP;
END;
$$;
COMMIT;
