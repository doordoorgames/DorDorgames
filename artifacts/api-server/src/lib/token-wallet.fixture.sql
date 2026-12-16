-- Synthetic wallet and room tests. Run only in an isolated database.
BEGIN;
DO $$
DECLARE h uuid:=gen_random_uuid(); g text; r int; k uuid; act text; n int;
BEGIN
INSERT INTO public.hosts(id) VALUES(h);
FOREACH n IN ARRAY ARRAY[5,15,35] LOOP
  k:=gen_random_uuid();
  INSERT INTO public.payments(id,host_id,package_id,amount_fils,minutes,currency,status)
  VALUES(k,h,'tokens-'||n||'-v1',CASE n WHEN 5 THEN 2000 WHEN 15 THEN 5000 ELSE 10000 END,NULL,'KWD','pending');
  BEGIN
    PERFORM public.credit_token_order(k);
    RAISE EXCEPTION 'pending credited' USING ERRCODE='22000';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  UPDATE public.payments SET status='paid', myfatoorah_payment_id=k::text WHERE id=k;
  ASSERT public.credit_token_order(k)=n;
  ASSERT public.credit_token_order(k)=0;
END LOOP;
ASSERT (SELECT balance FROM public.token_wallets WHERE host_id=h)=55;
ASSERT (SELECT count(*) FROM public.token_credits WHERE host_id=h)=3;
UPDATE public.token_wallets SET balance=10 WHERE host_id=h;
FOREACH g IN ARRAY ARRAY['forehead','character','charades'] LOOP
 n:=CASE WHEN g='forehead' THEN 2 WHEN g='charades' THEN 10 ELSE 4 END;
 act:=CASE WHEN g='forehead' THEN 'newWord' WHEN g='charades' THEN 'charadesNext' ELSE 'gtcNextCharacter' END;
 INSERT INTO forehead.rooms(mode,code) VALUES(g,substr(gen_random_uuid()::text,1,5)) RETURNING id INTO r;
 INSERT INTO public.word_token_rooms(room_id,owner_id) VALUES(r,h);
 FOR i IN 0..n LOOP
  k:=gen_random_uuid();
  UPDATE public.word_token_rooms SET ticket=k,expected=i,action=act,expires_at=now()+interval '1 minute' WHERE room_id=r;
  ASSERT public.commit_word_play(r,gen_random_uuid(),act,'{}')='invalid';
  ASSERT public.commit_word_play(r,k,'other','{}')='invalid';
  ASSERT public.commit_word_play(r,k,act,'{}')='accepted';
  ASSERT public.commit_word_play(r,k,act,'{}')='invalid';
 END LOOP;
 ASSERT (SELECT sum(cost) FROM public.token_plays WHERE host_id=h AND game=g)=2;
 ASSERT (SELECT last_state FROM public.word_token_rooms WHERE room_id=r)='{}'::jsonb;
END LOOP;
FOR i IN 0..10 LOOP
 ASSERT public.consume_token_play(h,'tfadhloon',gen_random_uuid(),i,i%10=0)='accepted';
END LOOP;
ASSERT (SELECT balance FROM public.token_wallets WHERE host_id=h)=2;
k:=gen_random_uuid();
ASSERT public.consume_token_play(h,'spy',k,0,false)='confirmation';
ASSERT public.consume_token_play(h,'spy',k,0,true)='accepted';
ASSERT public.consume_token_play(h,'spy',k,0,true)='replay';
ASSERT public.consume_token_play(h,'spy',gen_random_uuid(),0,true)='stale';
ASSERT public.consume_token_play(h,'spy',gen_random_uuid(),1,false)='accepted';
ASSERT public.consume_token_play(h,'spy',gen_random_uuid(),2,false)='confirmation';
BEGIN
 ASSERT public.consume_token_play(h,'spy',gen_random_uuid(),2,true)='accepted';
 RAISE EXCEPTION 'simulate aborted round';
EXCEPTION WHEN raise_exception THEN NULL;
END;
ASSERT (SELECT balance FROM public.token_wallets WHERE host_id=h)=1;
ASSERT public.consume_token_play(h,'spy',gen_random_uuid(),2,true)='accepted';
ASSERT public.consume_token_play(h,'spy',gen_random_uuid(),3,false)='accepted';
ASSERT public.consume_token_play(h,'spy',gen_random_uuid(),4,true)='insufficient';
UPDATE public.hosts SET permanent_test_access=true WHERE id=h;
ASSERT public.consume_token_play(h,'spy',gen_random_uuid(),4,true)='unlimited';
END;
$$;
SELECT 'wallet checks passed' AS result;
ROLLBACK;
