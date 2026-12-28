import { createHash, randomBytes, randomUUID } from "node:crypto";

export const graceMs = 20_000;
/** A phone that went dark keeps its right to vote this long before the others stop waiting. */
const voteWaitMs = 60_000;
/** The same ten minutes as every other Spy room; the admin can end a phase earlier. */
const phaseMs = 600_000;
type Player = {
  nickname: string; score: number; joinedAt: number; lastSeenAt: number;
  online: boolean; left?: boolean; removed?: boolean; isTestBot?: boolean;
  disconnectedAt?: number; waitingForNextRound?: boolean; guestHash?: string; guestExpires?: number;
};
type Round = { roundId: string; word: string; spyWord: string; spies: Record<string, boolean>; order: string[]; startedAt: number };
export type SpyRoom = {
  activationId: string; status: string; phase: string; phaseVersion: number; phaseStartedAt: number; phaseEndsAt: number;
  hostId: string; language: string; playersById: Record<string, Player>; playerOrder: string[];
  nicknameClaims?: Record<string, string>; round: number; roundId?: string; roundState?: Round;
  questions?: { order: string[]; at: number; turn: number };
  votes?: Record<string, { target: string; submittedAt: number }>;
  spyGuesses?: Record<string, { guess: string; correct: boolean; submittedAt: number }>;
  result?: object | null; resultVersion?: number; syntheticBotsAuthorized?: true;
  testMode?: boolean; testModeType?: string; testControllerId?: string; matchId?: string;
};
export type Actor = { id: string; owner: boolean };
type Activation = { request_id: string; host_id: string; player_id: string };

export const cleanName = (value: unknown) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 24) : "";
export const hashGuest = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token)
  ? createHash("sha256").update(token).digest("hex") : null;
const members = (room: SpyRoom) => Object.entries(room.playersById).filter(([, p]) => !p.left && !p.removed);
const online = (p: Player, now: number) => p.isTestBot || now - p.lastSeenAt < graceMs;
const eligible = (room: SpyRoom, now: number) => members(room).filter(([id, p]) =>
  (!room.roundState || room.roundState.order.includes(id)) && online(p, now));
/** Everybody dealt into this round who is still in the room, whatever their connection does. */
const seated = (room: SpyRoom) => members(room).filter(([id]) => room.roundState?.order.includes(id));
const awaited = (room: SpyRoom, now: number) => seated(room).filter(([id, p]) =>
  !room.votes?.[id] && (p.isTestBot || now - p.lastSeenAt < voteWaitMs));
const allVoted = (room: SpyRoom, now: number) => room.phase === "voting" &&
  Object.keys(room.votes ?? {}).length > 0 && awaited(room, now).length === 0;
const lobby = (room: SpyRoom) => ["waiting", "lobby"].includes(room.status) && ["lobby", "setup"].includes(room.phase);
export const roomAvailability = (room: SpyRoom) => !lobby(room) ? "STARTED" : members(room).length >= 20 ? "FULL" : null;

export function roomActor(room: SpyRoom, activation: Activation, accountId: string | undefined, credential: string | undefined, now: number): Actor | null {
  if (room.activationId !== activation.request_id || room.status === "activation-cancelled") return null;
  if (accountId === activation.host_id && room.playersById[activation.player_id]) return { id: activation.player_id, owner: true };
  const hash = credential && hashGuest(credential);
  if (!hash) return null;
  const member = members(room).find(([id, player]) => id !== activation.player_id && !player.isTestBot &&
    player.guestHash === hash && (player.guestExpires ?? 0) > now);
  return member ? { id: member[0], owner: false } : null;
}

export function newGuest() {
  const token = randomBytes(32).toString("base64url");
  return { id: "p_" + randomUUID().replace(/-/g, ""), token };
}

export function joinGuest(room: SpyRoom, name: string, guest: ReturnType<typeof newGuest>, now: number) {
  const unavailable = roomAvailability(room);
  if (unavailable) return unavailable;
  if (members(room).some(([, p]) => p.nickname.toLocaleLowerCase() === name.toLocaleLowerCase())) return "NAME_TAKEN";
  room.playersById[guest.id] = {
    nickname: name, joinedAt: now, lastSeenAt: now, online: true, score: 0,
    guestHash: hashGuest(guest.token)!, guestExpires: now + 12 * 60 * 60 * 1000,
  };
  room.playerOrder = [...room.playerOrder, guest.id];
  return null;
}

export function roomSnapshot(room: SpyRoom, actor: Actor, now: number, syntheticBotsAllowed = false) {
  const playersById = Object.fromEntries(Object.entries(room.playersById).map(([id, p]) => [id, {
    nickname: p.nickname, score: p.score, joinedAt: p.joinedAt, online: online(p, now) && !p.left && !p.removed,
    left: p.left, removed: p.removed, waitingForNextRound: p.waitingForNextRound,
  }]));
  const round = room.roundState;
  const final = room.phase === "results" || room.phase === "ended";
  const seated = round?.order.includes(actor.id);
  const spy = seated && round?.spies[actor.id];
  return {
    serverTime: now, identity: { playerId: actor.id, nickname: room.playersById[actor.id].nickname },
    hostId: room.hostId, status: room.status, phase: room.phase, language: room.language, playersById,
    playerOrder: room.playerOrder, round: room.round, roundId: room.roundId,
    phaseVersion: room.phaseVersion, phaseEndsAt: room.phaseEndsAt, phaseStartedAt: room.phaseStartedAt,
    ...(actor.owner && actor.id === room.hostId && syntheticBotsAllowed && room.syntheticBotsAuthorized === true
      ? { canDriveSyntheticBots: true } : {}),
    roundState: round && {
      roundId: round.roundId, order: round.order,
      spies: final ? round.spies : spy ? { [actor.id]: true } : {},
      word: final || (seated && !spy) ? round.word : undefined,
      spyWord: final || spy ? round.spyWord : undefined,
    },
    questions: room.questions,
    votes: Object.fromEntries(Object.keys(room.votes ?? {}).map(id => [id, true])),
    spyGuesses: room.spyGuesses?.[actor.id] ? { [actor.id]: true } : {},
    result: final ? room.result : undefined,
  };
}

function phase(room: SpyRoom, next: string, duration: number, now: number) {
  Object.assign(room, { phase: next, phaseStartedAt: now, phaseEndsAt: duration ? now + duration : 0, phaseVersion: Number(room.phaseVersion || 0) + 1 });
}

// Ignore legacy nickname-derived state. Revocation also retires bots in existing rooms.
export function reconcileSyntheticBots(room: SpyRoom, syntheticBotsAllowed: boolean, now: number): boolean {
  if (syntheticBotsAllowed && room.syntheticBotsAuthorized === true) return false;

  const bots = new Set(Object.entries(room.playersById).filter(([, player]) => player.isTestBot).map(([id]) => id));
  const hadMode = room.syntheticBotsAuthorized !== undefined || room.testMode !== undefined ||
    room.testModeType !== undefined || room.testControllerId !== undefined;
  if (!hadMode && !bots.size) return false;

  delete room.syntheticBotsAuthorized;
  delete room.testMode;
  delete room.testModeType;
  delete room.testControllerId;
  for (const id of bots) delete room.playersById[id];
  room.playerOrder = room.playerOrder.filter(id => !bots.has(id));
  for (const [key, id] of Object.entries(room.nicknameClaims ?? {})) {
    if (bots.has(id)) delete room.nicknameClaims?.[key];
  }
  if (room.roundState?.order.some(id => bots.has(id)) ||
      (hadMode && ["discussion", "voting"].includes(room.phase))) {
    // Retire an affected round without awarding points or altering human balances.
    room.status = "waiting";
    room.round = 0;
    delete room.roundId;
    delete room.roundState;
    delete room.votes;
    delete room.spyGuesses;
    delete room.result;
    phase(room, "lobby", 0, now);
  }
  return true;
}

function resolve(room: SpyRoom, reason: string, now: number) {
  if (!room.roundState) return;
  const voters = seated(room).map(([id]) => id);
  const counts: Record<string, number> = {};
  for (const id of voters) {
    const target = room.votes?.[id]?.target;
    if (target) counts[target] = (counts[target] ?? 0) + 1;
  }
  const max = Math.max(0, ...Object.values(counts));
  const tied = Object.keys(counts).filter(id => counts[id] === max && max > 0);
  const guessed = Object.values(room.spyGuesses ?? {}).some(guess => guess.correct);
  let eliminated = null;
  let outcome;
  if (guessed) outcome = "spy-guessed-word";
  else if (reason === "timeout" && awaited(room, now).length) outcome = "voting-timeout";
  else if (tied.length !== 1) outcome = "tie-no-elimination";
  else {
    eliminated = tied[0];
    outcome = room.roundState.spies[eliminated] ? "spies-caught" : "innocent-eliminated";
  }
  const spies = Object.keys(room.roundState.spies);
  const spyWin = outcome !== "spies-caught";
  for (const id of spyWin ? spies : voters.filter(id => !spies.includes(id))) {
    if (room.playersById[id]) room.playersById[id].score += spyWin ? 3 : 2;
  }
  room.result = { roundId: room.roundId, resolvedAt: now, reason, outcome, spyWin, eliminated, tied,
    voteCounts: counts, voteSubmittedIds: Object.keys(room.votes ?? {}), spies,
    word: room.roundState.word, spyWord: room.roundState.spyWord };
  phase(room, "results", 0, now);
}

/** Who asks whom: a circle. Each player asks the next and the last asks the first, so everybody asks once and is asked once. */
export function questionPair(room: SpyRoom) {
  const here = new Set(members(room).map(([id]) => id));
  const order = (room.questions?.order ?? []).filter(id => here.has(id));
  if (!room.questions || order.length < 2) return null;
  const at = room.questions.at % order.length;
  return { asker: order[at], asked: order[(at + 1) % order.length], turn: room.questions.turn };
}
function dropFromQuestions(room: SpyRoom, id: string) {
  const q = room.questions, seat = q?.order.indexOf(id) ?? -1;
  if (!q || seat === -1) return;
  q.order = q.order.filter(other => other !== id);
  if (seat < q.at) q.at--;
  if (q.at >= q.order.length) q.at = 0;
  q.turn++;
}

/** The round never waits for somebody who was removed. */
function afterRemoval(room: SpyRoom, now: number) {
  if (!room.roundState || !["discussion", "voting"].includes(room.phase)) return;
  const spies = Object.keys(room.roundState.spies);
  const here = new Set(members(room).map(([id]) => id));
  if (spies.length && !spies.some(id => here.has(id))) {
    room.result = { roundId: room.roundId, resolvedAt: now, reason: "removed", outcome: "spy-removed", spyWin: false,
      eliminated: null, tied: [], voteCounts: {}, voteSubmittedIds: [], spies,
      word: room.roundState.word, spyWord: room.roundState.spyWord };
    phase(room, "results", 0, now);
    return;
  }
  settleVotes(room, now);
}

/** Everyone still here has voted: show the result without waiting for the clock. */
export function settleVotes(room: SpyRoom, now: number) {
  if (!allVoted(room, now)) return false;
  resolve(room, "complete", now);
  return true;
}

function recordVote(room: SpyRoom, id: string, target: string, now: number) {
  if (room.votes?.[id]) return true;
  const seats = seated(room).map(([key]) => key);
  if (room.phase !== "voting" || id === target || !seats.includes(id) || !seats.includes(target)) return false;
  (room.votes ??= {})[id] = { target, submittedAt: now };
  settleVotes(room, now);
  return true;
}

/** The same word however it is typed: no "the", hamza or ta marbuta traps. */
export const plainWord = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g,"").toLocaleLowerCase().replace(/[\u0622\u0623\u0625\u0671]/g,"\u0627").replace(/\u0649/g,"\u064a").replace(/\u0629/g,"\u0647").replace(/\s+/g," ").trim().split(" ").map(w=>w.length>4?w.replace(/^\u0627\u0644/,""):w).join(" ").replace(/^the /,"");

function shuffled(ids: string[]) {
  const copy = [...ids];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function applyCommand(room: SpyRoom, actor: Actor, command: string, value: unknown, now: number,
  options: { activeHost: boolean; words?: [string, string]; syntheticBotsAllowed?: boolean }) {
  const { id, owner } = actor;
  const player = room.playersById[id];
  const syntheticBotsEnabled = options.syntheticBotsAllowed === true && room.syntheticBotsAuthorized === true;
  if (["start", "end", "endPhase", "reset", "remove", "bots"].includes(command) && (!owner || room.hostId !== id)) return "FORBIDDEN";
  if (command !== "leave") { player.lastSeenAt = now; player.online = true; }
  if (command === "presence") {
    player.left = false;
  } else if (command === "leave") {
    player.online = false; player.left = true; delete player.guestHash; delete player.guestExpires;
  } else if (command === "remove") {
    if (typeof value !== "string" || value === id || !Object.hasOwn(room.playersById, value)) return "INVALID";
    const target = room.playersById[value];
    target.removed = true; target.online = false; delete target.guestHash; delete target.guestExpires;
    room.playerOrder = room.playerOrder.filter(key => key !== value);
    for (const [voter, vote] of Object.entries(room.votes ?? {})) {
      if (voter === value || vote.target === value) delete room.votes![voter];
    }
    dropFromQuestions(room, value);
    afterRemoval(room, now);
  } else if (command === "start") {
    const continuing = room.status === "playing" && room.round > 0;
    if (!continuing && !options.activeHost) return "HOSTING_TIME_REQUIRED";
    if (!["lobby", "setup", "results", "ended"].includes(room.phase) || !options.words) return "ROUND_START_FAILED";
    const ids = members(room).filter(([, p]) => online(p, now)).map(([key]) => key);
    if (ids.length < 3) return "ROUND_START_FAILED";
    const count = ids.length >= 17 ? (Math.random() < .5 ? 3 : 4) : ids.length >= 13 ? 3 :
      ids.length >= 9 ? 2 : ids.length >= 6 && Math.random() >= .5 ? 2 : 1;
    const order = shuffled(ids);
    let spies = shuffled(ids).slice(0, count);
    const previous = Object.keys(room.roundState?.spies ?? {});
    for (let i = 0; i < 8 && spies.length === previous.length && spies.every(key => previous.includes(key)); i++) {
      spies = shuffled(ids).slice(0, count);
    }
    for (const key of ids) delete room.playersById[key].waitingForNextRound;
    room.round += 1; room.roundId = "r_" + randomUUID(); room.status = "playing"; room.playerOrder = order;
    room.roundState = { roundId: room.roundId, word: options.words[0], spyWord: options.words[1], order,
      spies: Object.fromEntries(spies.map(key => [key, true])), startedAt: now };
    room.questions = { order: shuffled(ids), at: 0, turn: 1 };
    room.result = null; room.votes = {}; room.spyGuesses = {}; room.resultVersion = (room.resultVersion ?? 0) + 1;
    phase(room, "discussion", syntheticBotsEnabled ? 5000 : phaseMs, now);
  } else if (command === "vote") {
    if (typeof value !== "string" || !recordVote(room, id, value, now)) return "VOTE_REJECTED";
  } else if (command === "guess") {
    const guess = cleanName(value);
    if (!guess || room.phase !== "voting" || !room.roundState?.spies[id] || room.spyGuesses?.[id]) return "GUESS_REJECTED";
    const correct = plainWord(guess) === plainWord(room.roundState.word);
    (room.spyGuesses ??= {})[id] = { guess, correct, submittedAt: now };
    if (correct) resolve(room, "spy-guess", now);
  } else if (command === "advance") {
    if (!room.phaseEndsAt || now < room.phaseEndsAt) return "UNCHANGED";
    if (room.phase === "discussion") {
      phase(room, "voting", phaseMs, now); room.votes = {};
    } else if (room.phase === "voting") resolve(room, "timeout", now);
    else return "UNCHANGED";
  } else if (command === "nextQuestion") {
    const pair = questionPair(room), q = room.questions;
    if (room.phase !== "discussion" || !pair || !q || pair.turn !== value) return "UNCHANGED";
    if (![pair.asker, pair.asked, room.hostId].includes(id)) return "FORBIDDEN";
    q.turn++; q.at++;
    // After a full circle a new one starts, from the player who was just asked, in a new order.
    if (q.at >= q.order.length) { q.at = 0; q.order = [q.order[0], ...shuffled(q.order.slice(1))]; }
  } else if (command === "endPhase") {
    if (room.phase === "discussion") {
      phase(room, "voting", phaseMs, now); room.votes = {};
    } else if (room.phase === "voting") resolve(room, "host", now);
    else return "INVALID";
  } else if (command === "bots") {
    if (!syntheticBotsEnabled) return "FORBIDDEN";
    if (room.phase !== "voting") return "UNCHANGED";
    for (const [key, p] of eligible(room, now)) {
      if (!p.isTestBot || room.phase !== "voting") continue;
      if (room.roundState?.spies[key] && !room.spyGuesses?.[key]) {
        (room.spyGuesses ??= {})[key] = { guess: "Test bot guess", correct: false, submittedAt: now };
      }
      const target = room.roundState?.order.find(candidate => candidate !== key && members(room).some(([member]) => member === candidate));
      if (target) recordVote(room, key, target, now);
    }
  } else if (command === "end") {
    if (room.phase !== "results") return "INVALID";
    room.status = "ended"; phase(room, "ended", 0, now);
  } else if (command === "reset") {
    for (const [key, p] of Object.entries(room.playersById)) {
      if (key !== id && (p.removed || p.left || !online(p, now))) delete room.playersById[key];
      else p.score = 0;
    }
    room.playerOrder = room.playerOrder.filter(key => Object.hasOwn(room.playersById, key));
    room.round = 0; room.status = "waiting"; room.matchId = "m_" + randomUUID();
    delete room.roundId; delete room.roundState; delete room.questions; delete room.votes; delete room.spyGuesses; delete room.result;
    phase(room, "lobby", 0, now);
  } else return "INVALID";
  return null;
}
