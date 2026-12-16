BEGIN;
CREATE TABLE IF NOT EXISTS public.spy_token_rooms (
  request_id uuid PRIMARY KEY,
  code text UNIQUE NOT NULL CHECK (code ~ '^0[0-9]{4}$'),
  host_id uuid NOT NULL REFERENCES public.hosts(id),
  player_id text NOT NULL,
  state jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.spy_token_rooms ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS spy_token_cleanup ON public.spy_token_rooms(updated_at);
COMMIT;
