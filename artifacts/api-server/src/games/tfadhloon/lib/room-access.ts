import { createHash, randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { pool } from "@workspace/db";
import { getSupabaseClient } from "./supabase.js";

const roomCodePattern = /^\d{5}$/;
export const guestLifetimeMs = 12 * 60 * 60 * 1000;

export function guestTokenHash(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return createHash("sha256").update(token).digest("hex");
}

export function issueGuestCredential() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: guestTokenHash(token)!, expiresAt: new Date(Date.now() + guestLifetimeMs).toISOString() };
}

export type RoomActor = { name: string; isHost: boolean };
type Access = "host" | "member" | "public";
type Activation = { host_id: string; name: string };
// Leave connection capacity for account and payment traffic even when Supabase slows.
let activeWrites = 0;
const connect = async () => pool.connect();
const maxWrites = Math.max(1, Math.floor((pool.options?.max ?? 10) / 3));
type Handler = (req: Request, res: Response, actor: RoomActor | null) => Promise<void>;

export function withRoom(access: Access, mutate: boolean, handler: Handler) {
  return async (req: Request, res: Response) => {
    const { code } = req.params;
    if (typeof code !== "string" || !roomCodePattern.test(code)) {
      res.status(400).json({ error: "Invalid room code" });
      return;
    }
    if (mutate && activeWrites >= maxWrites) {
      res.set("Retry-After", "1").status(503).json({ error: "Room service busy" });
      return;
    }
    if (mutate) activeWrites++;
    let client: Awaited<ReturnType<typeof connect>> | null = null;
    let discard = false;
    try {
      client = mutate ? await connect() : null;
      if (client) {
        await client.query("BEGIN");
        await client.query("SET LOCAL lock_timeout = '3s'");
      }
      const result = await (client ?? pool).query<Activation>(
        "SELECT host_id, name FROM public.tfadhloon_room_activations WHERE code = $1 AND state = 'complete'" +
          (client ? " FOR UPDATE" : ""),
        [code],
      );
      const room = result.rows[0];
      res.set("Cache-Control", "no-store");
      if (!room) {
        res.status(404).json({ error: "Game not found" });
        return;
      }

      let actor: RoomActor | null = null;
      if (req.hostAccount?.id === room.host_id) {
        actor = { name: room.name, isHost: true };
      } else if (access === "host") {
        res.status(403).json({ error: "Room owner required" });
        return;
      } else if (access === "member") {
        const token = req.get("X-Tfadhloon-Player");
        const hash = token && guestTokenHash(token);
        if (hash) {
          const { data, error } = await getSupabaseClient().from("players").select("name")
            .eq("game_code", code).eq("guest_token_hash", hash).eq("is_host", false)
            .gt("guest_token_expires_at", new Date().toISOString()).maybeSingle();
          if (error) throw new Error("Tfadhloon membership unavailable");
          if (data) actor = { name: data.name, isHost: false };
        }
        if (!actor) {
          res.status(token ? 403 : 401).json({ error: "Active room membership required" });
          return;
        }
      }

      await handler(req, res, actor);
    } finally {
      // The central row is a serialization lock. Gameplay writes are in Supabase.
      try {
        if (client) await client.query("ROLLBACK");
      } catch {
        discard = true;
      } finally {
        if (mutate) activeWrites--;
        client?.release(discard);
      }
    }
  };
}
