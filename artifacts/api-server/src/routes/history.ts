import { Router, type IRouter } from "express";
import { z } from "zod";
import { requireHostIdentity } from "../lib/auth.js";
import { getSupabaseClient } from "../games/tfadhloon/lib/supabase.js";

const router: IRouter = Router();
const Body = z.object({ game: z.string().regex(/^[a-z:_-]{2,30}$/), keys: z.array(z.string().min(1).max(200)).min(1).max(3000) });

/**
 * The admin never gets the same entry twice, on any phone, until he has had them all.
 * The game sends every entry it could show; the answer is the one to show now.
 */
router.post("/history/pick", requireHostIdentity, async (req, res) => {
  const body = Body.safeParse(req.body);
  if (!body.success) return void res.status(400).json({ error: "INVALID" });
  const { game } = body.data;
  const keys = [...new Set(body.data.keys)];
  const db = getSupabaseClient();
  const account = String(req.hostAccount!.id);
  const { data, error } = await db.rpc("seen_entry_ids", { p_account: account, p_game: game });
  if (error) return void res.status(503).json({ error: "HISTORY_UNAVAILABLE" });
  const seen = new Set<string>(data ?? []);
  let fresh = keys.filter((key) => !seen.has(key));
  if (fresh.length === 0) {
    // Everything has been played once: a new circle starts.
    await db.rpc("reset_seen_entries", { p_account: account, p_game: game, p_keep: [] });
    fresh = keys;
  }
  const key = fresh[Math.floor(Math.random() * fresh.length)]!;
  const marked = await db.rpc("mark_entries_seen", { p_account: account, p_game: game, p_ids: [key] });
  if (marked.error) return void res.status(503).json({ error: "HISTORY_UNAVAILABLE" });
  res.set("Cache-Control", "no-store").json({ key, left: fresh.length - 1 });
});

export default router;
