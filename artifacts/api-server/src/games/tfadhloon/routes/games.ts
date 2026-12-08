import { Router, type IRouter, type Request, type Response } from "express";
import { getSupabaseClient } from "../lib/supabase.js";
import { requireActiveHostSession, requireHostIdentity } from "../../../lib/auth.js";
import { activateRoom } from "../lib/activation.js";
import { guestTokenHash, issueGuestCredential, withRoom } from "../lib/room-access.js";

const router: IRouter = Router();

// ─── helpers ────────────────────────────────────────────────────────────────

function generateGameCode(): string {
  return Math.floor(10000 + Math.random() * 90000).toString();
}

function sendError(res: Response, status: number, message: string) {
  res.status(status).json({ error: message });
}

type PlayableQuestion = {
  id: string;
  text: string;
  options: string[];
};

function questionLanguage(gameLanguage: unknown): "arabic" | "english" {
  return gameLanguage === "en" ? "english" : "arabic";
}

async function loadOnePlayableQuestion(
  db: ReturnType<typeof getSupabaseClient>,
  gameLanguage: unknown,
  category: string,
  excludedIds: string[] = [],
): Promise<PlayableQuestion | null> {
  let countQuery = db
    .from("questions")
    .select("id", { count: "exact", head: true })
    .eq("language", questionLanguage(gameLanguage))
    .eq("category", category);
  if (excludedIds.length) countQuery = countQuery.not("id", "in", `(${excludedIds.join(",")})`);

  const { count, error: countError } = await countQuery;
  if (countError) throw new Error(countError.message);
  if (!count) return null;

  const offset = Math.floor(Math.random() * count);
  let questionQuery = db
    .from("questions")
    .select("id, text, options")
    .eq("language", questionLanguage(gameLanguage))
    .eq("category", category);
  if (excludedIds.length) questionQuery = questionQuery.not("id", "in", `(${excludedIds.join(",")})`);

  const { data, error } = await questionQuery.range(offset, offset).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.id || typeof data.text !== "string" || !Array.isArray(data.options) || data.options.length === 0) return null;
  return data as PlayableQuestion;
}

// ─── CREATE GAME ─────────────────────────────────────────────────────────────

router.post("/games", requireHostIdentity, async (req: Request, res: Response) => {
  const { hostName, language, code: clientCode } = req.body as {
    hostName?: string; language?: string; code?: string;
  };
  if (typeof hostName !== "string" || !hostName.trim() ||
      clientCode !== undefined && (typeof clientCode !== "string" || !/^\d{5}$/.test(clientCode.trim()))) {
    sendError(res, 400, "Invalid room details");
    return;
  }
  const code = clientCode?.trim() || generateGameCode();
  const result = await activateRoom(req.hostAccount!.id, {
    code, name: hostName.trim(), language: language === "en" ? "en" : "ar",
  }, async (action, room, token) => {
    const { data, error } = await getSupabaseClient().rpc("tfadhloon_activate_room", {
      p_action: action, p_code: room.code, p_token: token, p_name: room.name, p_language: room.language,
    }).abortSignal(AbortSignal.timeout(5000));
    if (error || typeof data !== "boolean") throw new Error("Tfadhloon room store unavailable");
    return data;
  });
  if (result === "denied") {
    sendError(res, 403, "No hosting time remaining. Please purchase more time.");
  } else if (result === "conflict") {
    sendError(res, 409, "Room code already in use");
  } else {
    res.status(201).json({ code, ...result });
  }
});

// ─── GET GAME ────────────────────────────────────────────────────────────────

router.get("/games/:code/preview", withRoom("public", false, async (req, res) => {
  const { data, error } = await getSupabaseClient().from("games").select("status, game_language")
    .eq("code", req.params.code).maybeSingle();
  if (error) throw new Error("Tfadhloon room store unavailable");
  if (!data) { sendError(res, 404, "Game not found"); return; }
  res.json(data);
}));

// Guests use the scoped player credential. Host reads and submissions use the account session.
function authenticateMember(req: Request, res: Response, next: Parameters<typeof requireHostIdentity>[2]) {
  if (req.get("X-Tfadhloon-Player")) { next(); return; }
  return requireHostIdentity(req, res, next);
}

router.get("/games/:code", authenticateMember, withRoom("member", false, async (req, res, actor) => {
  const { code } = req.params;
  const db = getSupabaseClient();

  const { data, error } = await db
    .from("games")
    .select("*, players(name, is_host, is_ready, points)")
    .eq("code", code)
    .single();

  if (error || !data) {
    sendError(res, 404, "Game not found");
    return;
  }

  const { data: round, error: roundError } = await db
    .from("game_rounds")
    .select("*")
    .eq("game_code", code)
    .maybeSingle();

  if (roundError) {
    sendError(res, 500, roundError.message);
    return;
  }

  res.json({ ...data, viewer: actor, current_round: round ?? null });
}));

// ─── JOIN GAME ───────────────────────────────────────────────────────────────

router.post("/games/:code/join", withRoom("public", true, async (req, res) => {
  const { code } = req.params;
  const playerName: unknown = req.body?.playerName;
  if (typeof playerName !== "string" || !playerName.trim() || playerName.trim().length > 80) {
    sendError(res, 400, "A valid player name is required");
    return;
  }
  const credential = issueGuestCredential();
  const { data, error } = await getSupabaseClient().rpc("tfadhloon_join_room", {
    p_code: code, p_name: playerName.trim(), p_hash: credential.hash, p_expiry: credential.expiresAt,
  });
  if (error) throw new Error("Tfadhloon join unavailable");
  if (data !== "joined") {
    sendError(res, data === "missing" ? 404 : 409, data === "duplicate" ? "Name already taken in this game" : "Room is unavailable for joining");
    return;
  }
  res.json({ joined: true, code, playerSession: credential.token });
}));

// ─── UPDATE GAME SETTINGS (host only) ────────────────────────────────────────

router.patch("/games/:code", requireActiveHostSession, withRoom("host", true, async (req, res) => {
  const { code } = req.params;
  const updates = req.body as Record<string, unknown>;
  if (!updates || typeof updates !== "object" || Array.isArray(updates)) {
    sendError(res, 400, "Invalid settings");
    return;
  }
  const db = getSupabaseClient();

  const allowed = [
    "question_limit", "selected_category", "category_language",
    "game_language",
    "question_distribution_mode",
  ];
  const filtered: Record<string, unknown> = {};
  for (const k of allowed) {
    if (k in updates) filtered[k] = updates[k];
  }

  if (Object.keys(filtered).length === 0) {
    sendError(res, 400, "No valid fields to update");
    return;
  }

  const { data, error } = await db.from("games").update(filtered).eq("code", code)
    .eq("status", "lobby").select("code").maybeSingle();
  if (error) {
    sendError(res, 500, error.message);
    return;
  }
  if (!data) { sendError(res, 409, "Room settings can only be changed in the lobby"); return; }
  res.json({ updated: true });
}));

// ─── START GAME (host only) ──────────────────────────────────────────────────

router.post("/games/:code/start", requireActiveHostSession, withRoom("host", true, async (req, res) => {
  const { code } = req.params;
  const db = getSupabaseClient();

  let gameResult = await db.from("games")
    .select("selected_category, game_language, question_limit, status, question_distribution_mode")
    .eq("code", code)
    .single();

  // Keep room creation/gameplay available while an older database deployment is
  // catching up. Once the migration exists, the real room setting is used.
  if (gameResult.error && /question_distribution_mode|schema cache/i.test(gameResult.error.message)) {
    const legacyResult = await db.from("games")
      .select("selected_category, game_language, question_limit, status")
      .eq("code", code)
      .single();
    gameResult = {
      ...legacyResult,
      data: legacyResult.data ? { ...legacyResult.data, question_distribution_mode: "same" } : null,
    } as typeof gameResult;
  }

  const [{ data: game, error: gameError }, { data: players, error: playerError }] =
    await Promise.all([
      Promise.resolve(gameResult),
      db.from("players")
        .select("name, is_host")
        .eq("game_code", code),
    ]);

  if (gameError || !game) {
    sendError(res, 404, "Game not found");
    return;
  }
  if (playerError || !players) {
    sendError(res, 500, "Could not fetch players");
    return;
  }
  if (game.status !== "lobby") {
    sendError(res, 409, "Game already started");
    return;
  }
  if (players.length < 2) {
    sendError(res, 400, "At least 2 players required");
    return;
  }
  if (!game.selected_category) {
    sendError(res, 400, "A category must be selected before starting");
    return;
  }
  let question: PlayableQuestion | null;
  try {
    question = await loadOnePlayableQuestion(
      db,
      game.game_language,
      game.selected_category,
    );
  } catch (error) {
    sendError(res, 500, error instanceof Error ? error.message : "Could not load the first question");
    return;
  }
  if (!question) {
    sendError(res, 400, "No playable questions found for the selected category");
    return;
  }

  const host = players.find((player) => player.is_host)?.name;
  if (!host) {
    sendError(res, 500, "Host player not found");
    return;
  }
  const playerOrder = [
    host,
    ...players.filter((player) => !player.is_host).map((player) => player.name),
  ];
  const { error: roundError } = await db.from("game_rounds").upsert({
    game_code: code,
    round_number: 1,
    action_number: 1,
    question: question.text,
    question_id: question.id,
    options: question.options,
    selected_player: playerOrder[0],
    selected_answers: {},
    notifications: {},
    points_awarded: false,
  }, { onConflict: "game_code" });

  if (roundError) {
    sendError(res, 500, roundError.message);
    return;
  }

  const { error: updateError } = await db.from("games").update({
    status: "playing",
    player_order: playerOrder,
    round_target_players: playerOrder,
    round_count: 1,
    action_number: 1,
    total_question_count: 1,
    used_question_ids: [question.id],
    served_question_ids: game.question_distribution_mode === "same"
      ? Object.fromEntries(playerOrder.map((name) => [name, [question.id]]))
      : { [playerOrder[0]!]: [question.id] },
    game_start_time: Date.now(),
  }).eq("code", code);

  if (updateError) {
    sendError(res, 500, updateError.message);
    return;
  }

  const { error: pointsError } = await db
    .from("players")
    .update({ points: 0, is_ready: true })
    .eq("game_code", code);

  if (pointsError) {
    sendError(res, 500, pointsError.message);
    return;
  }
  res.json({
    started: true,
    status: "playing",
    currentRound: {
      round_number: 1,
      action_number: 1,
      question: question.text,
      question_id: question.id,
      options: question.options,
      selected_player: playerOrder[0],
    },
  });
}));

router.get("/games/:code/round", authenticateMember, withRoom("member", false, async (req, res) => {
  const { code } = req.params;
  const db = getSupabaseClient();
  const { data, error } = await db
    .from("game_rounds")
    .select("*")
    .eq("game_code", code)
    .single();

  if (error || !data) {
    sendError(res, 404, "Round not found");
    return;
  }
  res.json(data);
}));

router.post("/games/:code/next", requireHostIdentity, withRoom("host", true, async (req, res) => {
  const { code } = req.params;
  const db = getSupabaseClient();
  const { data, error } = await db.rpc("advance_tfadhloon_turn", { p_game_code: code });
  if (error) {
    const status = /not active|not complete|already advanced/i.test(error.message) ? 409 : 500;
    sendError(res, status, error.message);
    return;
  }
  res.json(data);
}));

// ─── SUBMIT ANSWER ────────────────────────────────────────────────────────────

router.post("/games/:code/submit", authenticateMember, withRoom("member", true, async (req, res, actor) => {
  const { code } = req.params;
  const { answer, roundNumber, actionNumber, questionId } = req.body as {
    answer?: string; roundNumber?: number; actionNumber?: number; questionId?: string;
  };

  if (typeof answer !== "string" || !Number.isSafeInteger(roundNumber) || !Number.isSafeInteger(actionNumber) || typeof questionId !== "string" || !questionId) {
    sendError(res, 400, "A valid answer, roundNumber, actionNumber, and questionId are required");
    return;
  }

  const db = getSupabaseClient();

  const { data, error } = await db.rpc("submit_tfadhloon_answer", {
    p_game_code: code,
    p_player_name: actor!.name,
    p_answer: answer,
    p_round_number: roundNumber,
    p_action_number: actionNumber,
    p_question_id: questionId,
  });
  if (error) {
    sendError(res, /stale|already submitted|wait for/i.test(error.message) ? 409 : 500, error.message);
    return;
  }
  res.json(data);
}));

// ─── AWARD POINTS (host triggers after all submit) ────────────────────────────

router.post("/games/:code/award-points", requireHostIdentity, withRoom("host", true, async (req, res) => {
  const { code } = req.params;
  const db = getSupabaseClient();
  const { data, error } = await db.rpc("award_tfadhloon_points", { p_game_code: code });
  if (error) {
    sendError(res, /not all players/i.test(error.message) ? 409 : 500, error.message);
    return;
  }
  res.json(data);
}));

// ─── END GAME ────────────────────────────────────────────────────────────────

router.post("/games/:code/end", requireHostIdentity, withRoom("host", true, async (req, res) => {
  const { code } = req.params;
  const db = getSupabaseClient();

  const { data: players, error: pErr } = await db
    .from("players")
    .select("name, points")
    .eq("game_code", code);

  if (pErr || !players) {
    sendError(res, 500, "Could not fetch players");
    return;
  }

  let maxScore = -1;
  const winners: string[] = [];
  const finalScores: Record<string, number> = {};

  for (const p of players) {
    finalScores[p.name] = p.points;
    if (p.points > maxScore) { maxScore = p.points; winners.length = 0; winners.push(p.name); }
    else if (p.points === maxScore) winners.push(p.name);
  }

  const winner = winners.length === 1 ? winners[0] : `Tie: ${winners.join(", ")}`;

  const { error } = await db.from("games").update({ status: "ended", winner, final_scores: finalScores }).eq("code", code);
  if (error) throw new Error("Tfadhloon end unavailable");
  res.json({ ended: true, winner, finalScores });
}));

// ─── REMOVE PLAYER (host only) ───────────────────────────────────────────────

router.delete("/games/:code/players/:playerName", requireHostIdentity, withRoom("host", true, async (req, res) => {
  const { code, playerName } = req.params;
  const db = getSupabaseClient();

  const { error } = await db.rpc("tfadhloon_remove_guest", { p_code: code, p_name: playerName });
  if (error) throw new Error("Tfadhloon removal unavailable");

  res.json({ removed: true });
}));

router.delete("/games/:code/membership", authenticateMember, withRoom("member", true, async (req, res, actor) => {
  if (actor!.isHost) { sendError(res, 403, "Host membership cannot be removed"); return; }
  const { error } = await getSupabaseClient().rpc("tfadhloon_remove_guest", {
    p_code: req.params.code, p_name: actor!.name,
  });
  if (error) throw new Error("Tfadhloon departure unavailable");
  res.json({ removed: true });
}));

// ─── SUBMIT SUGGESTED QUESTIONS ───────────────────────────────────────────────

router.post("/games/:code/suggest", authenticateMember, withRoom("member", true, async (req, res, actor) => {
  const { code } = req.params;
  const { categoryName, questions, language } = req.body as {
    categoryName?: string; questions?: unknown[]; suggestedBy?: string; language?: string;
  };

  if (!categoryName || !questions?.length) {
    sendError(res, 400, "categoryName and questions are required");
    return;
  }

  const db = getSupabaseClient();
  const { error } = await db.from("suggested_questions").insert({
    category_name: categoryName,
    questions,
    suggested_by: actor!.name,
    game_code: code,
    language: language ?? "ar",
    status: "pending",
  });

  if (error) { sendError(res, 500, error.message); return; }

  res.status(201).json({ submitted: true });
}));

// Peer discovery is private room state, just like the game snapshot.
router.post("/games/:code/presence", authenticateMember, withRoom("member", false, async (req, res, actor) => {
  const { code } = req.params;
  const peerId = req.body?.peerId;
  if (typeof peerId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(peerId)) {
    sendError(res, 400, "Invalid voice peer");
    return;
  }
  const db = getSupabaseClient();
  let update = db.from("players").update({
    voice_peer: peerId, voice_expires_at: new Date(Date.now() + 15000).toISOString(),
  }).eq("game_code", code).eq("name", actor!.name).eq("is_host", actor!.isHost);
  if (!actor!.isHost) update = update.eq("guest_token_hash", guestTokenHash(req.get("X-Tfadhloon-Player") ?? ""))
    .gt("guest_token_expires_at", new Date().toISOString());
  const { data: player, error } = await update.select("name").maybeSingle();
  if (error) throw new Error("Tfadhloon presence unavailable");
  if (!player) { sendError(res, 403, "Active room membership required"); return; }
  const { data, error: readError } = await db.from("players").select("voice_peer")
    .eq("game_code", code).gt("voice_expires_at", new Date().toISOString());
  if (readError) throw new Error("Tfadhloon presence unavailable");
  res.json({ peers: data.map(player => player.voice_peer) });
}));

export default router;

