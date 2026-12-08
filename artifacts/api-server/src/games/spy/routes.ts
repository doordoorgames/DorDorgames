import { Router } from "express";
import { requireHostIdentity } from "../../lib/auth.js";
import { activateSpyRoom } from "./activation.js";
import { configuredSpyRoomStore } from "./firebase-rooms.js";

const router = Router();

router.post("/rooms", requireHostIdentity, async (req, res) => {
  const { requestId, nickname, language } = req.body ?? {};
  const clean = typeof nickname === "string" ? nickname.trim().replace(/\s+/g, " ").slice(0, 24) : "";
  if (typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId) || !clean) {
    res.status(400).json({ error: "Invalid room request" });
    return;
  }
  const result = await activateSpyRoom(req.hostAccount!.id, requestId, clean, language === "en" ? "en" : "ar", configuredSpyRoomStore());
  if (result === "denied") {
    res.status(403).json({ error: "HOSTING_TIME_REQUIRED" });
  } else if (typeof result === "string") {
    res.status(409).json({ error: "ROOM_CONFLICT" });
  } else {
    res.status(201).json(result);
  }
});

export default router;
