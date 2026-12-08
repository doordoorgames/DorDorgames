-- Run after both migrations on a disposable database with synthetic Tfadhloon schema/data.
BEGIN;
DO $$
DECLARE
  browser_role text;
  room_table regclass;
  room_rpc regprocedure;
BEGIN
  IF current_database() <> 'dordor_game02_test' THEN
    RAISE EXCEPTION 'Use the isolated dordor_game02_test database';
  END IF;
  FOREACH browser_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH room_table IN ARRAY ARRAY[
      'public.games'::regclass, 'public.players'::regclass,
      'public.game_rounds'::regclass, 'public.tfadhloon_room_claims'::regclass
    ] LOOP
      IF has_table_privilege(browser_role, room_table, 'SELECT,INSERT,UPDATE,DELETE')
         OR has_any_column_privilege(browser_role, room_table, 'SELECT,INSERT,UPDATE') THEN
        RAISE EXCEPTION '% retains room permissions on %', browser_role, room_table;
      END IF;
    END LOOP;
    FOR room_rpc IN
      SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname IN (
        'tfadhloon_activate_room', 'tfadhloon_join_room', 'tfadhloon_remove_guest',
        'advance_tfadhloon_turn', 'submit_tfadhloon_answer', 'award_tfadhloon_points'
      )
    LOOP
      IF has_function_privilege(browser_role, room_rpc, 'EXECUTE')
         OR NOT has_function_privilege('service_role', room_rpc, 'EXECUTE') THEN
        RAISE EXCEPTION 'Invalid execution privileges for %', room_rpc;
      END IF;
    END LOOP;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public' AND tablename IN ('games', 'players', 'game_rounds', 'tfadhloon_room_claims')) THEN
    RAISE EXCEPTION 'Private room data is still in the browser Realtime publication';
  END IF;
  IF NOT public.tfadhloon_activate_room('create', '98765', 'b2e132c8-d0ea-4f1f-a703-111111111111', 'Fixture Owner', 'en') THEN
    RAISE EXCEPTION 'Synthetic room activation failed';
  END IF;
  IF public.tfadhloon_join_room('98765', 'Fixture Guest', repeat('a', 64), now() + interval '1 hour') <> 'joined'
     OR public.tfadhloon_join_room('98765', 'Fixture Guest', repeat('b', 64), now() + interval '1 hour') <> 'duplicate' THEN
    RAISE EXCEPTION 'Guest join or duplicate handling failed';
  END IF;
  PERFORM public.tfadhloon_remove_guest('98765', 'Fixture Owner');
  IF NOT EXISTS (SELECT 1 FROM public.players WHERE game_code = '98765' AND is_host) THEN
    RAISE EXCEPTION 'Guest removal removed the host';
  END IF;
  PERFORM public.tfadhloon_remove_guest('98765', 'Fixture Guest');
  IF EXISTS (SELECT 1 FROM public.players WHERE game_code = '98765' AND guest_token_hash = repeat('a', 64)) THEN
    RAISE EXCEPTION 'Removed player is still able to resolve a room credential';
  END IF;
END;
$$;
ROLLBACK;
