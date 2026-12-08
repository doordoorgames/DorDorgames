import { getSupabaseClient } from "../lib/supabase.js";
import { Router, type IRouter } from "express";
import healthRouter from "./health.js";
import configRouter  from "./config.js";
import gamesRouter   from "./games.js";
import adminRouter   from "./admin.js";

const router: IRouter = Router();

router.get("/public/lobby", async (_req, res) => {
  const db = getSupabaseClient();
  const [ads, setting] = await Promise.all([
    db.from("ads").select("content, image_url, url, status").eq("type", "banner").eq("status", "active").limit(32),
    db.from("settings").select("value").eq("key", "max_players").maybeSingle(),
  ]);
  if (ads.error || setting.error) { res.status(503).json({ error: "Lobby information unavailable" }); return; }
  res.set("Cache-Control", "public, max-age=30").json({
    ads: ads.data, max_players: setting.data?.value ?? "101",
  });
});

router.use(healthRouter);
router.use(configRouter);
router.use(gamesRouter);
router.use("/admin", adminRouter);

export default router;
