/* Token rooms use the server-authorized Spy protocol. */
(function () {
  "use strict";
  const GRACE_MS = 20000;
  const MAX_PLAYERS = 20;
  let offset = 0;
  const now = () => Date.now() + offset;
  const cleanCode = value => String(value || "").replace(/\D/g, "").slice(0, 5);
  const cleanName = value => String(value || "").trim().replace(/\s+/g, " ").slice(0, 24);
  const identityKey = code => "spyIdentity:" + cleanCode(code);
  const playerKey = code => "spyPlayerSession:" + cleanCode(code);
  const getIdentity = code => {
    try { return JSON.parse(localStorage.getItem(identityKey(code)) || "null"); } catch (_) { return null; }
  };
  const saveIdentity = (code, value) => localStorage.setItem(identityKey(code), JSON.stringify(value));
  const activePlayers = room => Object.entries(room.playersById || {}).filter(([,p]) => p && !p.removed && !p.left);
  const isOnline = player => !!player && (player.isTestBot || player.online);
  const eligiblePlayers = room => activePlayers(room).filter(([id,player]) =>
    (!room.roundState || room.roundState.order.includes(id)) && isOnline(player));
  const orderedIds = room => (room.playerOrder || []).filter(id => room.playersById?.[id] && !room.playersById[id].removed && !room.playersById[id].left);
  const seatedPlayers = room => activePlayers(room).filter(([id]) => (room.roundState?.order || []).includes(id));
  function questionPair(room) {
    const here = new Set(activePlayers(room || {}).map(([id]) => id)), q = room?.questions;
    const order = (q?.order || []).filter(id => here.has(id));
    if (!q || order.length < 2) return null;
    const at = q.at % order.length;
    return { asker: order[at], asked: order[(at + 1) % order.length], turn: q.turn };
  }
  const playerName = (room,id) => room.playersById?.[id]?.nickname || "Player";
  async function createRoom(nickname, language) {
    nickname = cleanName(nickname); if (!nickname) throw new Error("NAME_REQUIRED");
    language = language === "en" ? "en" : "ar";
    const key = "spyPendingRoom";
    let prior;
    try { prior = JSON.parse(sessionStorage.getItem(key)); } catch (_) {}
    const requestId = prior?.nickname === nickname && prior?.language === language ? prior.requestId : crypto.randomUUID();
    sessionStorage.setItem(key, JSON.stringify({ requestId, nickname, language }));
    const response = await window.SpyAccount.request("/spy/api/rooms", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId, nickname, language }),
    });
    const body = await response.json().catch(() => ({}));
    if (response.status === 409 || body.error === "HOSTING_TIME_REQUIRED") sessionStorage.removeItem(key);
    if (body.error === "HOSTING_TIME_REQUIRED") throw new Error(body.error);
    if (response.status === 401 || response.status === 403) throw new Error("HOST_ACCOUNT_REQUIRED");
    if (!response.ok) throw new Error("Could not create a room. Please try again.");
    const { code, playerId } = body;
    sessionStorage.removeItem(playerKey(code));
    saveIdentity(code, { playerId, nickname });
    sessionStorage.removeItem(key);
    return { code, playerId, nickname };
  }

  async function roomRequest(code, suffix = "", body, publicRequest = false) {
    const token = sessionStorage.getItem(playerKey(code));
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (token && suffix !== "/preview") headers["X-Spy-Player"] = token;
    const response = await window.SpyAccount.request("/spy/api/rooms/" + cleanCode(code) + suffix, {
      headers, method: body === undefined ? "GET" : "POST",
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    }, !token && !publicRequest);
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(result.error || "ROOM_UNAVAILABLE"), { status: response.status });
    return result;
  }

  async function inspectRoom(code) {
    if (cleanCode(code).length !== 5) return { ok: false, reason: "invalid" };
    if (sessionStorage.getItem(playerKey(code)) || getIdentity(code)) {
      try { await roomRequest(code, "", undefined, true); return { ok: true }; } catch (error) {
        if (![401, 403, 404].includes(error.status)) throw error;
      }
    }
    try { return await roomRequest(code, "/preview", undefined, true); }
    catch (error) { if (error.status === 404) return { ok: false, reason: "missing" }; throw error; }
  }

  async function joinRoom(code, nickname) {
    nickname = cleanName(nickname);
    if (!nickname) throw new Error("NAME_REQUIRED");
    let existing;
    if (!sessionStorage.getItem(playerKey(code)) && getIdentity(code)) {
      try { existing = (await roomRequest(code, "", undefined, true)).identity; }
      catch (error) { if (![401, 403, 404].includes(error.status)) throw error; }
    }
    if (existing) {
      saveIdentity(code, existing);
      return { code, ...existing };
    }
    let joined;
    try { joined = await roomRequest(code, "/join", { nickname }, true); }
    catch (error) {
      if (error.status === 403 && error.message === "ROOM_MEMBERSHIP_REQUIRED") sessionStorage.removeItem(playerKey(code));
      throw error;
    }
    if (joined.playerSession) sessionStorage.setItem(playerKey(code), joined.playerSession);
    const identity = { playerId: joined.playerId, nickname: joined.nickname };
    saveIdentity(code, identity);
    return { code, ...identity };
  }

  async function requireIdentity(code) {
    try { return (await roomRequest(code)).identity; } catch (_) { return null; }
  }

  function roomRef(code) {
    const subscriptions = new Map();
    const snapshot = room => ({ val: () => room, exists: () => !!room });
    return {
      async once() {
        const room = await roomRequest(code);
        offset = room.serverTime - Date.now();
        return snapshot(room);
      },
      on(_event, listener) {
        let previous;
        const stop = pollRoom(async () => {
          const { serverTime, ...room } = await roomRequest(code);
          offset = serverTime - Date.now();
          const current = JSON.stringify(room);
          if (current !== previous) {
            previous = current;
            listener(snapshot(room));
          }
        }, error => {
          if ([401, 403, 404].includes(error.status)) listener(snapshot(null));
        }, 1200, true);
        subscriptions.set(listener, stop);
      },
      off(_event, listener) { subscriptions.get(listener)?.(); subscriptions.delete(listener); },
    };
  }

  const command = (code, action, value) => roomRequest(code, "/commands", { command: action, value });
  function startPresence(code) {
    return pollRoom(() => command(code, "presence"), null, 8000);
  }

  function pollRoom(refresh, onError, interval, pauseWhenHidden = false) {
    let stopped = false, running = false, failures = 0, timer;
    const visibility = typeof document === "undefined" ? null : document;
    const hidden = () => pauseWhenHidden && visibility?.hidden;
    const schedule = delay => {
      clearTimeout(timer);
      if (!stopped && !running && !hidden()) timer = setTimeout(tick, delay);
    };
    const wake = () => {
      clearTimeout(timer);
      if (!hidden()) schedule(failures ? delay() : 0);
    };
    const stop = () => {
      stopped = true;
      clearTimeout(timer);
      if (pauseWhenHidden) visibility?.removeEventListener("visibilitychange", wake);
    };
    function delay() {
      const base = Math.min(30000, interval * 2 ** Math.min(failures, 5));
      return failures ? Math.round(base * (0.75 + Math.random() * 0.5)) : base;
    }
    async function tick() {
      if (stopped || running || hidden()) return;
      running = true;
      try {
        await refresh();
        failures = 0;
      } catch (error) {
        failures++;
        if ([401, 403, 404].includes(error.status)) stop();
        onError?.(error);
      } finally {
        running = false;
        schedule(delay());
      }
    }
    if (pauseWhenHidden) visibility?.addEventListener("visibilitychange", wake);
    schedule(0);
    return stop;
  }

  async function leaveRoom(code) {
    await command(code, "leave");
    sessionStorage.removeItem(playerKey(code));
    localStorage.removeItem(identityKey(code));
  }

  function message(error){const key=String(error?.message||error);return ({NO_TOKENS:"No tokens left. / لا توجد رموز متبقية",CANCELLED:"Cancelled / تم الإلغاء",STALE:"Please try again. / حاول مرة أخرى",NAME_REQUIRED:"Enter a nickname.",HOST_ACCOUNT_REQUIRED:"A host account is required to create a room.",HOSTING_TIME_REQUIRED:"Your hosting session has ended. Buy a plan to continue.",INVALID:"Enter a valid five-digit room code.",MISSING:"This room no longer exists or has expired.",STARTED:"This round has already started. Join again after the room returns to the lobby.",FULL:"This room is full.",NAME_TAKEN:"That nickname is already in use in this room.",ROOM_MEMBERSHIP_REQUIRED:"Your room session has ended. Join again from the lobby.",VOTE_REJECTED:"Your vote could not be submitted. It may already be locked.",GUESS_REJECTED:"This guess could not be submitted or your attempt was already used."})[key]||"Something went wrong. Please try again.";}

  const tokenCore = {
    // Token room ownership is fixed by the authenticated server session.
    claimHost: async () => false,
    GRACE_MS, MAX_PLAYERS, now, cleanCode, cleanName, roomRef, getIdentity, requireIdentity,
    createRoom, inspectRoom, joinRoom, startPresence, leaveRoom, activePlayers, eligiblePlayers, seatedPlayers,
    orderedIds, isOnline, playerName, message,
    removePlayer: (code, _requester, target) => command(code, "remove", target),
    async startRound(code, _id, words) {
      const eventId = crypto.randomUUID();
      const result = await command(code,"start",{eventId,words});
      if (result.confirm === undefined) return;
      const ar = document.documentElement.lang === "ar";
      if (!window.DordorParty?.agreed?.() && !await (window.SpyAsk || window.confirm)(ar ? "استخدام رمز واحد للعب جولتين؟" : "Use 1 token to play two rounds?")) throw new Error("CANCELLED");
      const next = await command(code,"start",{eventId,words,expected:result.confirm});
      if (!next.ok) throw new Error("STALE");
    },
    questionPair,
    nextQuestion: (code, _id, turn) => command(code, "nextQuestion", turn),
    submitVote: (code, _voter, target) => command(code, "vote", target),
    submitSpyGuess: (code, _player, guess) => command(code, "guess", guess),
    hostEndPhase: code => command(code, "endPhase"),
    advanceExpiredPhase: async () => false,
    endMatch: code => command(code, "end"),
    resetToLobby: code => command(code, "reset"),
    driveTestBots: code => command(code, "bots"),
  };

  const legacy = window.SpyCore;
  // Existing Firebase codes are 10000–99999. Preserve those rooms and guest links.
  const metered = code => /^0[0-9]{4}$/.test(cleanCode(code));
  if (metered(new URLSearchParams(location.search).get("code"))) {
    window.SpyCore = {...tokenCore, getWordPair: legacy.getWordPair};
  } else {
    for (const method of ["inspectRoom","joinRoom"]) {
      const original = legacy[method];
      legacy[method] = (code,...args) => (metered(code) ? tokenCore[method] : original)(code,...args);
    }
    const original = legacy.createRoom;
    legacy.createRoom = async (...args) => {
      const user = await (window.DordorResolveAccount ?? window.DordorLoadAccount)();
      const time = user?.permanentTestAccess || user?.remainingMinutes > 0 || Date.parse(user?.activeSessionEndsAt) > Date.now();
      return (!time && (user?.tokenBalance || user?.tokenGames?.includes("spy")) ? tokenCore.createRoom : original)(...args);
    };
  }
})();
