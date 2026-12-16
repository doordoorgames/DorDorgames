BEGIN;
CREATE TABLE IF NOT EXISTS public.tfadhloon_token_rooms (
 code text PRIMARY KEY, owner_id uuid NOT NULL REFERENCES public.hosts(id),
 paid_step text, busy_until timestamptz, lease uuid
);
ALTER TABLE public.tfadhloon_token_rooms ENABLE ROW LEVEL SECURITY;
COMMIT;
