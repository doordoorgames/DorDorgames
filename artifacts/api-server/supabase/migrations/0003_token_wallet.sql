BEGIN;
ALTER TABLE public.payments ALTER COLUMN minutes DROP NOT NULL;
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payment_entitlement_kind;
ALTER TABLE public.payments ADD CONSTRAINT payment_entitlement_kind CHECK (
  CASE WHEN package_id IN ('tokens-5-v1','tokens-15-v1','tokens-35-v1')
    THEN minutes IS NULL AND currency = 'KWD' AND amount_fils = CASE package_id
      WHEN 'tokens-5-v1' THEN 2000 WHEN 'tokens-15-v1' THEN 5000 ELSE 10000 END
    ELSE minutes IS NOT NULL AND minutes > 0 END
);
CREATE TABLE IF NOT EXISTS public.token_wallets (
  host_id uuid PRIMARY KEY REFERENCES public.hosts(id),
  balance integer NOT NULL DEFAULT 0 CHECK (balance >= 0)
);
CREATE TABLE IF NOT EXISTS public.token_credits (
  payment_id uuid PRIMARY KEY REFERENCES public.payments(id),
  host_id uuid NOT NULL REFERENCES public.hosts(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.token_plays (
  host_id uuid NOT NULL REFERENCES public.hosts(id),
  game text NOT NULL,
  play_number integer NOT NULL CHECK (play_number > 0),
  event_id uuid NOT NULL UNIQUE,
  cost integer NOT NULL CHECK (cost IN (0,1)),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (host_id, game, play_number)
);
ALTER TABLE public.token_plays DROP CONSTRAINT IF EXISTS token_plays_game_check;
ALTER TABLE public.token_plays ADD CONSTRAINT token_plays_game_check
  CHECK (game IN ('spy','forehead','character','tfadhloon','charades'));
ALTER TABLE public.token_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.token_credits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.token_plays ENABLE ROW LEVEL SECURITY;

-- Call from the trusted game server in the same transaction as the play.
-- The server supplies a stable event ID and the previously displayed play count.
CREATE OR REPLACE FUNCTION public.consume_token_play(
  owner_id uuid, mode text, event_key uuid, expected_count integer, confirmed boolean
) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  previous public.token_plays%ROWTYPE;
  played integer;
  units integer := CASE
    -- Tfadhloon and Charades have no approved token rate.
    WHEN mode = 'character' THEN 4
    WHEN mode IN ('spy','forehead') THEN 2
  END;
  available integer;
  charge integer;
BEGIN
  IF units IS NULL OR event_key IS NULL THEN
    RAISE EXCEPTION 'Invalid play';
  END IF;
  IF EXISTS (SELECT 1 FROM public.hosts WHERE id=owner_id AND permanent_test_access IS TRUE) THEN
    RETURN 'unlimited';
  END IF;
  SELECT balance INTO available FROM public.token_wallets WHERE host_id=owner_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'insufficient'; END IF;
  SELECT * INTO previous FROM public.token_plays WHERE event_id=event_key;
  IF FOUND THEN
    IF previous.host_id <> owner_id OR previous.game <> mode OR
       previous.play_number IS DISTINCT FROM expected_count + 1 THEN
      RAISE EXCEPTION 'Conflicting play';
    END IF;
    RETURN 'replay';
  END IF;
  SELECT coalesce(max(play_number),0) INTO played FROM public.token_plays
    WHERE host_id=owner_id AND game=mode;
  IF played IS DISTINCT FROM expected_count THEN RETURN 'stale'; END IF;
  charge := CASE WHEN played % units = 0 THEN 1 ELSE 0 END;
  IF charge = 1 THEN
    IF available < 1 THEN RETURN 'insufficient'; END IF;
    IF confirmed IS NOT TRUE THEN RETURN 'confirmation'; END IF;
    UPDATE public.token_wallets SET balance=balance-1 WHERE host_id=owner_id;
  END IF;
  INSERT INTO public.token_plays(host_id, game, play_number, event_id, cost)
    VALUES(owner_id, mode, played+1, event_key, charge);
  RETURN 'accepted';
END;
$$;
REVOKE ALL ON FUNCTION public.consume_token_play(uuid,text,uuid,integer,boolean) FROM PUBLIC;
-- Derive credits from a locked order, never from a client-supplied quantity.
CREATE OR REPLACE FUNCTION public.credit_token_order(order_key uuid)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
  p public.payments%ROWTYPE;
  quantity_to_add integer;
BEGIN
  SELECT * INTO STRICT p FROM public.payments WHERE id=order_key FOR UPDATE;
  quantity_to_add:=CASE p.package_id WHEN 'tokens-5-v1' THEN 5
    WHEN 'tokens-15-v1' THEN 15 WHEN 'tokens-35-v1' THEN 35 END;
  IF quantity_to_add IS NULL OR p.minutes IS NOT NULL OR p.currency <> 'KWD' OR p.status <> 'paid'
    OR p.myfatoorah_payment_id IS NULL THEN RAISE EXCEPTION 'Invalid token payment'; END IF;
  INSERT INTO public.token_credits(payment_id,host_id,quantity)
    VALUES(p.id,p.host_id,quantity_to_add) ON CONFLICT(payment_id) DO NOTHING;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO public.token_wallets(host_id,balance) VALUES(p.host_id,quantity_to_add)
    ON CONFLICT(host_id) DO UPDATE SET balance=token_wallets.balance+EXCLUDED.balance;
  RETURN quantity_to_add;
END;
$$;
REVOKE ALL ON FUNCTION public.credit_token_order(uuid) FROM PUBLIC;
COMMIT;
