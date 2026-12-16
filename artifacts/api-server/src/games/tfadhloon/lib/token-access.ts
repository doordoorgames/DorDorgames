import type { RequestHandler, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { hasActiveSession } from "../../../lib/host-access.js";
import { getSupabaseClient } from "./supabase.js";

// Only the creator may control a metered game. Do not hold a connection during Supabase calls.
export const checkRoom: RequestHandler = async (req,res,next) => {
  const account = req.hostAccount!;
  if (process.env.TOKEN_PACKS_ENABLED === "true") {
    const {rows:[binding]} = await pool.query("SELECT owner_id FROM public.tfadhloon_token_rooms WHERE code=$1",[req.params.code]);
    if (binding) {
      if (binding.owner_id !== account.id) return void res.sendStatus(403);
      res.locals.metered = true;
      return next();
    }
  }
  if (!hasActiveSession(account) && (req.method === "PATCH" || req.path.endsWith("/start"))) {
    return void res.status(403).json({error:"Hosting access required"});
  }
  next();
};

export async function reserveQuestion(req: Request,res: Response, start: boolean) {
  if (!res.locals.metered) return true;
  const code=req.params.code, owner=req.hostAccount!.id, lease=randomUUID();
  const lock=await pool.query(`UPDATE public.tfadhloon_token_rooms SET lease=$3,busy_until=now()+interval '60 seconds'
    WHERE code=$1 AND owner_id=$2 AND (busy_until IS NULL OR busy_until<now()) RETURNING paid_step`,[code,owner,lease]);
  if (!lock.rowCount) {res.sendStatus(409);return false;}
  const unlock=()=>{void pool.query("UPDATE public.tfadhloon_token_rooms SET busy_until=NULL,lease=NULL WHERE code=$1 AND lease=$2",[code,lease]).catch(()=>{});};
  res.once("finish",unlock);
  const db=getSupabaseClient();
  const {data:game,error}=await db.from("games").select("status,question_limit,player_order,question_distribution_mode").eq("code",code).single();
  if(error || game?.status!==(start?"lobby":"playing")) {res.sendStatus(409);return false;}
  let step="start";
  if (!start) {
    const {data:r,error:e}=await db.from("game_rounds").select("round_number,action_number,points_awarded").eq("game_code",code).single();
    if(e || !r?.points_awarded || !game.player_order?.length) {res.sendStatus(409);return false;}
    const last=r.action_number>=game.player_order.length;
    if(last && r.round_number>=game.question_limit) return true;
    if(!last && game.question_distribution_mode==="same") return true;
    step=r.round_number+"."+r.action_number;
  }
  // A failed or interrupted remote transition retains its paid permit for retry.
  if(lock.rows[0].paid_step===step) return true;
  const {rows:[{played}]}=await pool.query("SELECT coalesce(max(play_number),0)::int AS played FROM public.token_plays WHERE host_id=$1 AND game='tfadhloon'",[owner]);
  const confirm=req.body?.confirmQuestion;
  if(played%10===0 && confirm!==code+":"+step+":"+played) {
    res.status(402).json({confirmQuestion:code+":"+step+":"+played,error:"Confirm 1 token for 10 questions"});return false;
  }
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    const bound=await client.query("UPDATE public.tfadhloon_token_rooms SET paid_step=$3 WHERE code=$1 AND lease=$2 RETURNING code",[code,lease,step]);
    if(!bound.rowCount) {await client.query("ROLLBACK");res.sendStatus(409);return false;}
    const {rows:[{result}]}=await client.query("SELECT public.consume_token_play($1,'tfadhloon',$2,$3,$4) AS result",[owner,lease,played,played%10===0]);
    if(result!=="accepted" && result!=="unlimited"){
      await client.query("ROLLBACK");
      res.status(result==="insufficient"?402:409).json({error:result==="insufficient"?"No tokens left":"Please retry"});return false;
    }
    await client.query("COMMIT");
    return true;
  } catch(e){await client.query("ROLLBACK");throw e;} finally{client.release();}
}
