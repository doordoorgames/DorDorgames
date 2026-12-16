BEGIN;
CREATE TABLE IF NOT EXISTS public.word_token_rooms (
  room_id integer PRIMARY KEY REFERENCES forehead.rooms(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES public.hosts(id),
  ticket uuid UNIQUE,
  action text,
  expected integer,
  expires_at timestamptz,
  last_state jsonb
);
ALTER TABLE public.word_token_rooms ENABLE ROW LEVEL SECURITY;
-- Only a host-authenticated request issues a short-lived, single-use action.
-- All state changes below roll back together on failure.
CREATE OR REPLACE FUNCTION public.commit_word_play(
  room_key integer, ticket_key uuid, command text, next_state jsonb
) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  binding public.word_token_rooms%ROWTYPE;
  game text;
  result text;
BEGIN
  SELECT * INTO binding FROM public.word_token_rooms WHERE room_id=room_key FOR UPDATE;
  IF NOT FOUND OR ticket_key IS NULL OR binding.ticket IS DISTINCT FROM ticket_key
    OR binding.action IS DISTINCT FROM command OR binding.expires_at <= clock_timestamp()
    OR next_state IS NULL THEN RETURN 'invalid'; END IF;
  SELECT mode INTO game FROM forehead.rooms WHERE id=room_key FOR UPDATE;
  IF NOT ((game='forehead' AND command IN ('startGame','newWord','nextRound','regenPlayerWord'))
    OR (game='charades' AND command IN ('charadesStart','charadesNext'))
    OR (game='character' AND command IN ('gtcStart','gtcNextCharacter'))) THEN RETURN 'invalid'; END IF;
  result := public.consume_token_play(binding.owner_id,game,ticket_key,binding.expected,true);
  IF result IN ('accepted','unlimited') THEN
    UPDATE public.word_token_rooms SET ticket=NULL, last_state=next_state WHERE room_id=room_key;
    UPDATE forehead.rooms SET status=CASE WHEN game='charades' THEN 'charades_playing' WHEN game='character' THEN 'character_playing'
      ELSE 'word_display' END WHERE id=room_key;
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.commit_word_play(integer,uuid,text,jsonb) FROM PUBLIC;
COMMIT;
