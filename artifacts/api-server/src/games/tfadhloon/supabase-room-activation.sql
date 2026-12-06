-- Apply to Tfadhloon's Supabase database before deploying the API.
BEGIN;
CREATE TABLE IF NOT EXISTS public.tfadhloon_room_claims (
  code text PRIMARY KEY,
  token uuid NOT NULL,
  cancelled boolean NOT NULL DEFAULT false
);
ALTER TABLE public.tfadhloon_room_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tfadhloon_room_claims FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tfadhloon_room_claims TO service_role;

CREATE OR REPLACE FUNCTION public.tfadhloon_activate_room(
  p_action text, p_code text, p_token uuid, p_name text, p_language text
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  claim public.tfadhloon_room_claims%ROWTYPE;
  inserted integer;
  game_row public.games%ROWTYPE;
BEGIN
  INSERT INTO public.tfadhloon_room_claims(code, token, cancelled)
    VALUES (p_code, p_token, p_action = 'cancel') ON CONFLICT (code) DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;
  SELECT * INTO STRICT claim FROM public.tfadhloon_room_claims WHERE code = p_code FOR UPDATE;
  IF claim.token <> p_token THEN RETURN false; END IF;

  IF p_action = 'cancel' THEN
    IF NOT claim.cancelled THEN
      DELETE FROM public.players WHERE game_code = p_code;
      DELETE FROM public.games WHERE code = p_code;
      UPDATE public.tfadhloon_room_claims SET cancelled = true WHERE code = p_code;
    END IF;
    RETURN true;
  END IF;
  IF p_action <> 'create' OR claim.cancelled THEN RETURN false; END IF;

  IF inserted = 1 THEN
    game_row := pg_catalog.json_populate_record(NULL::public.games,
      pg_catalog.json_build_object('code', p_code, 'host', p_name, 'status', 'lobby',
        'player_order', pg_catalog.json_build_array(p_name), 'game_language', p_language));
    INSERT INTO public.games(code, host, status, player_order, game_language)
      VALUES (game_row.code, game_row.host, game_row.status, game_row.player_order, game_row.game_language)
      ON CONFLICT (code) DO NOTHING;
    IF NOT FOUND THEN
      UPDATE public.tfadhloon_room_claims SET cancelled = true WHERE code = p_code;
      RETURN false;
    END IF;
    INSERT INTO public.players(game_code, name, is_host, is_ready)
      VALUES (p_code, p_name, true, true);
  END IF;

  RETURN EXISTS (SELECT 1 FROM public.games WHERE code = p_code AND status = 'lobby')
     AND EXISTS (SELECT 1 FROM public.players WHERE game_code = p_code AND name = p_name AND is_host AND is_ready);
END;
$$;
REVOKE ALL ON FUNCTION public.tfadhloon_activate_room(text, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tfadhloon_activate_room(text, text, uuid, text, text) TO service_role;
COMMIT;
