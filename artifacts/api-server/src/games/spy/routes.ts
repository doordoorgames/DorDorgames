import { Router, type Request, type RequestHandler, type Response } from "express";
import { pool } from "@workspace/db";
import { requireHostIdentity } from "../../lib/auth.js";
import { hasActiveSession } from "../../lib/host-access.js";
import { activateSpyRoom } from "./activation.js";
import { configuredSpyRoomStore, withFirebaseRoom } from "./firebase-rooms.js";
import { applyCommand, cleanName, joinGuest, newGuest, reconcileSyntheticBots, roomActor, roomAvailability, roomSnapshot } from "./room-authority.js";
import { chooseSpyWords } from "./words.js";

const router = Router();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

router.post("/rooms", requireHostIdentity, async (req, res) => {
  const { requestId, nickname, language } = req.body ?? {};
  const clean = cleanName(nickname);
  if (typeof requestId !== "string" || !uuid.test(requestId) || !clean) {
    res.status(400).json({ error: "Invalid room request" });
    return;
  }
  const result = await activateSpyRoom(req.hostAccount!.id, requestId, clean, language === "en" ? "en" : "ar", configuredSpyRoomStore());
  res.set("Cache-Control", "no-store");
  if (result === "denied") res.status(403).json({ error: "HOSTING_TIME_REQUIRED" });
  else if (typeof result === "string") res.status(409).json({ error: "ROOM_CONFLICT" });
  else res.status(201).json(result);
});

type Activation = { request_id: string; host_id: string; player_id: string; spy_test_bots_allowed: boolean };
type Reply = { status: number; body: unknown };
const reply = (status: number, body: unknown): Reply => ({ status, body });
const failure = (status: number, error: string) => reply(status, { error });
type Operation = "preview" | "join" | "read" | "command";

function roomRequest(operation: Operation): RequestHandler {
  return async (req: Request, res: Response) => {
    const { code } = req.params;
    if (typeof code !== "string" || !/^\d{5}$/.test(code)) {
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
    const result = await withFirebaseRoom<Reply>(code, async room => {
      if (!room || typeof room.activationId !== "string" || !uuid.test(room.activationId) || room.status === "activation-cancelled") {
        return { response: failure(404, "MISSING") };
      }
      const { rows: [activation] } = await pool.query<Activation>(
        `SELECT a.request_id, a.host_id, a.player_id, h.spy_test_bots_allowed
           FROM public.spy_room_activations a JOIN public.hosts h ON h.id = a.host_id
           WHERE a.request_id = $1 AND a.code = $2 AND a.state = 'complete'`,
        [room.activationId, code],
      );
      if (!activation) return { response: failure(404, "MISSING") };
      const now = Date.now();
      const syntheticBotsAllowed = activation.spy_test_bots_allowed === true;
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
        // The room ETag makes concurrent reads commit the same transition only once.
        const advanced = room.phaseEndsAt && now >= room.phaseEndsAt &&
          applyCommand(room, actor, "advance", null, now, { activeHost: false }) === null;
        return { response: reply(200, roomSnapshot(room, actor, now, syntheticBotsAllowed)), write: retiredBots || !!advanced };
      }
      if (command === "advance") return { response: reply(200, { ok: true }), write: retiredBots };
      const words = command === "start" && actor.owner && room.hostId === actor.id
        ? await chooseSpyWords(room.language, room.roundState?.word) : undefined;
      const error = applyCommand(room, actor, command, req.body?.value, now, {
        activeHost: !!req.hostAccount && hasActiveSession(req.hostAccount, now), words, syntheticBotsAllowed,
      });
      if (error === "UNCHANGED") return { response: reply(200, { ok: true }), write: retiredBots };
      if (error) return { response: failure(error === "FORBIDDEN" || error === "HOSTING_TIME_REQUIRED" ? 403 : 409, error), write: retiredBots };
      return { response: reply(200, { ok: true }), write: true };
    });
    res.set("Cache-Control", "no-store");
    res.status(result.status).json(result.body);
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
