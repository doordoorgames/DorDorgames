import { Router, type Request, type RequestHandler, type Response } from "express";
import { pool } from "@workspace/db";
import { requireHostIdentity } from "../../lib/auth.js";
import { randomInt, randomUUID } from "node:crypto";
import { type SpyRoom, applyCommand, cleanName, joinGuest, newGuest, reconcileSyntheticBots, roomActor, roomAvailability, roomSnapshot, settleVotes } from "./room-authority.js";
import { consumeRateLimit } from "../../lib/accounts.js";

const router = Router();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

router.post("/rooms", requireHostIdentity, async (req, res) => {
  const { requestId, nickname, language } = req.body ?? {};
  const clean = cleanName(nickname);
  if (typeof requestId !== "string" || !uuid.test(requestId) || !clean) {
    res.status(400).json({ error: "Invalid room request" });
    return;
  }

  const host = req.hostAccount!;
  if (process.env.TOKEN_PACKS_ENABLED !== "true") return void res.sendStatus(404);
  if (!(await consumeRateLimit("spy-room:"+host.id, 10, 60)).allowed) return void res.sendStatus(429);
  const wallet = await pool.query("SELECT balance, coalesce((SELECT max(play_number) FROM public.token_plays WHERE game='spy' AND host_id=$1),0) AS played FROM public.token_wallets WHERE host_id=$1",[host.id]);
  const row = wallet.rows[0];
  if (!row || (!row.balance && row.played % 2 === 0)) return void res.status(403).json({error:"HOSTING_TIME_REQUIRED"});
  const id = randomUUID(), now = Date.now();
  const room: SpyRoom = {
    activationId:requestId, hostId:id, language:language==="ar"?"ar":"en", status:"waiting",phase:"lobby",
    phaseVersion:0,phaseStartedAt:now,phaseEndsAt:0,round:0,matchId:randomUUID(),
    playersById:{[id]:{nickname:clean,joinedAt:now,lastSeenAt:now,online:true,score:0}},playerOrder:[id]
  };
  await pool.query("DELETE FROM public.spy_token_rooms WHERE updated_at < now()-interval '24 hours'");
  for(let attempt=0;attempt<8;attempt++) {
    const code = String(randomInt(10000)).padStart(5,"0");
    const saved = await pool.query(
      `INSERT INTO public.spy_token_rooms(request_id,code,host_id,player_id,state) VALUES($1,$2,$3,$4,$5)
       ON CONFLICT DO NOTHING RETURNING code,player_id`,[requestId,code,host.id,id,room]);
    const existing = saved.rows[0] ?? (await pool.query("SELECT code,player_id FROM public.spy_token_rooms WHERE request_id=$1 AND host_id=$2", [requestId,host.id])).rows[0];
    if (existing) return void res.status(201).json({code:existing.code,playerId:existing.player_id});
  }
  res.sendStatus(409);
});

type Reply = { status: number; body: unknown };
const reply = (status: number, body: unknown): Reply => ({ status, body });
const failure = (status: number, error: string) => reply(status, { error });
type Operation = "preview" | "join" | "read" | "command";

function roomRequest(operation: Operation): RequestHandler {
  return async (req: Request, res: Response) => {
    const { code } = req.params;
    if (process.env.TOKEN_PACKS_ENABLED !== "true") return void res.sendStatus(404);
    if (typeof code !== "string" || !/^0\d{4}$/.test(code)) {
      res.status(400).json({ error: "INVALID" });
      return;
    }
    const guestToken = req.get("X-Spy-Player");
    const nickname = cleanName(req.body?.nickname);
    const guest = operation === "join" ? newGuest() : null;
    const command = req.body?.command;
    if ((operation === "join" && !nickname) || (operation === "command" && typeof command !== "string")) {
      res.status(400).json({ error: operation === "join" ? "NAME_REQUIRED" : "INVALID" });
      return;
    }
    const db = await pool.connect();
    try {
    await db.query("BEGIN");
    const {rows:[activation]} = await db.query("SELECT * FROM public.spy_token_rooms WHERE code=$1 FOR UPDATE",[code]);
    const room: SpyRoom = activation?.state;
    const decide = async (): Promise<{response:Reply;write?:boolean}> => {
      if (!room) return {response:failure(404,"MISSING")};
      const now = Date.now();
      const syntheticBotsAllowed = false;
      const retiredBots = reconcileSyntheticBots(room, syntheticBotsAllowed, now);
      if (operation === "preview") {
        const reason = roomAvailability(room);
        return { response: reply(200, { ok: !reason, reason: reason?.toLowerCase() }) };
      }
      if (operation === "join" && guest) {
        const existing = roomActor(room, activation, undefined, guestToken, now);
        if (existing) {
          const player = room.playersById[existing.id];
          if (nickname.toLocaleLowerCase() !== player.nickname.toLocaleLowerCase()) return { response: failure(409, "NAME_TAKEN") };
          applyCommand(room, existing, "presence", null, now, { activeHost: false });
          return { response: reply(200, { code, playerId: existing.id, nickname: player.nickname }), write: true };
        }
        if (guestToken) return { response: failure(403, "ROOM_MEMBERSHIP_REQUIRED") };
        const error = joinGuest(room, nickname, guest, now);
        if (error) return { response: failure(409, error) };
        return { response: reply(201, { code, playerId: guest.id, nickname, playerSession: guest.token }), write: true };
      }
      const actor = roomActor(room, activation, req.hostAccount?.id, guestToken, now);
      if (!actor) return { response: failure(403, "ROOM_MEMBERSHIP_REQUIRED") };
      if (operation === "read") {
        // An elapsed phase is reconciled as part of the normal authenticated snapshot.
        // The locked room row serializes phase transitions.
        const advanced = room.phaseEndsAt && now >= room.phaseEndsAt &&
          applyCommand(room, actor, "advance", null, now, { activeHost: false }) === null;
        const settled = settleVotes(room, now);
        return { response: reply(200, roomSnapshot(room, actor, now, syntheticBotsAllowed)), write: retiredBots || !!advanced || settled };
      }
      if (command === "advance") return { response: reply(200, { ok: true }), write: retiredBots };
      let words: [string,string] | undefined;
      if (command === "start") {
        if (!actor.owner || room.hostId !== actor.id) return {response:failure(403,"FORBIDDEN")};
        const pair = req.body?.value?.words;
        if (!Array.isArray(pair) || pair.length!==2 || !pair.every(w=>typeof w==="string" && w.trim() && w.length<=200)) return {response:failure(400,"INVALID")};
        words = [pair[0],pair[1]];
      }
      const error = applyCommand(room, actor, command, req.body?.value, now, {
        activeHost: actor.owner, words, syntheticBotsAllowed,
      });
      if (error === "UNCHANGED") return { response: reply(200, { ok: true }), write: retiredBots };
      if (error) return { response: failure(error === "FORBIDDEN" || error === "HOSTING_TIME_REQUIRED" ? 403 : 409, error), write: retiredBots };
      if (command === "start") {
        const {eventId,expected} = req.body.value;
        if (typeof eventId !== "string" || !uuid.test(eventId)) return {response:failure(400,"INVALID")};
        const owner = activation.host_id;
        const count = (await db.query("SELECT coalesce(max(play_number),0) AS n FROM public.token_plays WHERE host_id=$1 AND game='spy'",[owner])).rows[0].n;
        if (expected !== undefined && expected !== count) return {response:failure(409,"STALE")};
        const confirmed = expected === count;
        const debit = await db.query("SELECT public.consume_token_play($1,'spy',$2,$3,$4) AS result",[owner,eventId,count,confirmed]);
        switch (debit.rows[0].result) {
          case "confirmation": return {response:reply(200,{confirm:count})};
          case "insufficient": return {response:failure(402,"NO_TOKENS")};
          case "accepted": case "unlimited": break;
          default: return {response:failure(409,"STALE")};
        }
      }
      return { response: reply(200, { ok: true }), write: true };
    };
    const {response,write} = await decide();
    if (write) await db.query("UPDATE public.spy_token_rooms SET state=$1,updated_at=now() WHERE code=$2",[room,code]);
    await db.query("COMMIT");
    res.set("Cache-Control", "no-store").status(response.status).json(response.body);
    } catch(error) {
      await db.query("ROLLBACK");
      throw error;
    } finally { db.release(); }
  };
}

const authenticateMember: RequestHandler = (req, res, next) => {
  if (req.get("X-Spy-Player")) return next();
  return requireHostIdentity(req, res, next);
};

router.get("/rooms/:code/preview", roomRequest("preview"));
router.post("/rooms/:code/join", roomRequest("join"));
router.get("/rooms/:code", authenticateMember, roomRequest("read"));
router.post("/rooms/:code/commands", authenticateMember, roomRequest("command"));

export default router;
