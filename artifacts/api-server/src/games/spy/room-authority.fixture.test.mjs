import { firebaseRoomStore } from "./firebase-rooms.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as authority from "./room-authority.ts";

const now = Date.now();
const activation = { request_id: "activation", host_id: "verified-account", player_id: "host" };

function room() {
  return {
    activationId: activation.request_id, hostId: "host", status: "waiting", phase: "lobby",
    phaseVersion: 0, phaseStartedAt: now, phaseEndsAt: 0, language: "en", round: 0,
    playersById: { host: { nickname: "Host", score: 0, joinedAt: now, lastSeenAt: now, online: true } },
    playerOrder: ["host"],
  };
}

test("verified account ownership and guest membership are scoped to the activated room", () => {
  const first = room();
  const second = room();
  second.activationId = "other-room";
  const alternate = { ...activation, request_id: second.activationId, host_id: "other-account" };
  const guest = authority.newGuest();
  assert.equal(authority.joinGuest(first, "Guest", guest, now), null);
  assert.equal(authority.joinGuest(second, "Guest", authority.newGuest(), now), null);
  assert.deepEqual(authority.roomActor(first, activation, activation.host_id, undefined, now), { id: "host", owner: true });
  assert.equal(authority.roomActor(first, activation, undefined, undefined, now), null);
  assert.equal(authority.roomActor(first, alternate, alternate.host_id, undefined, now), null);
  assert.equal(authority.roomActor(second, alternate, undefined, guest.token, now), null);
  const member = authority.roomActor(first, activation, undefined, guest.token, now);
  assert.deepEqual(member, { id: guest.id, owner: false });
  assert.equal(authority.applyCommand(first, member, "start", null, now, { activeHost: true, words: ["a", "b"] }), "FORBIDDEN");
  assert.equal(authority.roomActor(first, activation, undefined, guest.token, now + 13 * 3600000), null);
  assert.equal(authority.applyCommand(first, member, "leave", null, now, { activeHost: false }), null);
  assert.equal(authority.roomActor(first, activation, undefined, guest.token, now), null);
});

test("host entitlement gates game start and polling filters secrets before reveal", () => {
  const game = room();
  const guest = authority.newGuest();
  const guest2 = authority.newGuest();
  authority.joinGuest(game, "Guest", guest, now);
  authority.joinGuest(game, "Another", guest2, now);
  const host = { id: "host", owner: true };
  assert.equal(authority.applyCommand(game, host, "start", null, now, { activeHost: false, words: ["private-word", "spy-word"] }), "HOSTING_TIME_REQUIRED");
  assert.equal(authority.applyCommand(game, host, "start", null, now, { activeHost: true, words: ["private-word", "spy-word"] }), null);
  for (const id of game.playerOrder) {
    const actor = { id, owner: id === "host" };
    const view = authority.roomSnapshot(game, actor, now);
    assert.ok(!JSON.stringify(view).includes("guestHash"));
    assert.equal(view.roundState.word === "private-word", !game.roundState.spies[id]);
    assert.equal(view.roundState.spyWord === "spy-word", !!game.roundState.spies[id]);
  }
  const deadline = game.phaseEndsAt;
  assert.equal(authority.applyCommand(game, host, "advance", null, deadline - 1, { activeHost: false }), "UNCHANGED");
  assert.equal(authority.applyCommand(game, host, "advance", null, deadline, { activeHost: false }), null);
  const member = { id: guest.id, owner: false };
  assert.equal(authority.applyCommand(game, member, "presence", null, deadline, { activeHost: false }), null);
  assert.equal(authority.applyCommand(game, member, "vote", "host", deadline, { activeHost: false }), null);
  assert.equal(authority.applyCommand(game, member, "vote", "host", deadline, { activeHost: false }), "VOTE_REJECTED");
  assert.equal(authority.roomSnapshot(game, host, deadline).votes[guest.id], true);
});

test("browser initialization coalesces account requests and hosting uses the server response", async () => {
  const requests = [];
  const values = new Map();
  const local = new Map([["spyIdentity:12345", JSON.stringify({ playerId: "host", nickname: "Test99" })], ["testMode", "true"]]);
  const window = {
    DORDOR_API_ORIGIN: "http://fixture.invalid/",
    DordorAccount: { role: "host", permanentTestAccess: true },
    DordorAccountReady: Promise.resolve({ role: "host" }),
  };
  let finishAccount;
  const context = {
    window, crypto: { randomUUID: () => "synthetic-request-id" },
    AbortSignal,
    localStorage: { setItem: (key, value) => local.set(key, value), getItem: key => local.get(key) },
    sessionStorage: {
      setItem: (key, value) => values.set(key, value), getItem: key => values.get(key), removeItem: key => values.delete(key),
    },
    fetch: async (url, options) => {
      requests.push([url, options]);
      if (url.endsWith("/api/auth/me")) return new Promise(resolve => { finishAccount = resolve; });
      return { status: 401, ok: false, json: async () => ({}) };
    },
  };
  for (const name of ["auth-guard.js", "spy-core.js"]) {
    vm.runInNewContext(readFileSync(new URL("../../../../spy-game/public/" + name, import.meta.url), "utf8"), context);
  }
  const first = window.SpyAccount.resolve();
  assert.equal(window.SpyAccount.resolve(), first);
  assert.equal(requests.length, 1);
  finishAccount({ status: 200, ok: true, json: async () => ({ role: "participant" }) });
  assert.equal((await first).role, "participant");
  await assert.rejects(window.SpyCore.createRoom("Test99", "en"), /HOST_ACCOUNT_REQUIRED/);
  assert.equal(requests.filter(([path]) => path.endsWith("/spy/api/rooms")).length, 1);
  assert.equal(local.size, 2);
  assert.equal(await window.SpyCore.requireIdentity("12345"), null);
  const roomRead = requests.find(([url]) => url.endsWith("/spy/api/rooms/12345"));
  assert.equal(roomRead[1].headers["X-Spy-Player"], undefined);
  const creation = requests.find(([url]) => url.endsWith("/spy/api/rooms"));
  assert.deepEqual(Object.keys(JSON.parse(creation[1].body)).sort(), ["language", "nickname", "requestId"]);
});

test("Spy router authenticates creation, protected reads and commands", () => {
  const routes = [];
  const auth = () => {};
  const router = {
    get: (path, ...handlers) => routes.push({ path, handlers }),
    post: (path, ...handlers) => routes.push({ path, handlers }),
  };
  const dependencies = {
    express: { Router: () => router }, "@workspace/db": {},
    "../../lib/auth.js": { requireHostIdentity: auth },
    "../../lib/host-access.js": {}, "./activation.js": {}, "./firebase-rooms.js": {},
    "./room-authority.js": authority, "./words.js": {},
  };
  const result = ts.transpileModule(readFileSync(new URL("./routes.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS }, reportDiagnostics: true,
  });
  assert.deepEqual(result.diagnostics, []);
  vm.runInNewContext(result.outputText, { exports: {}, require: name => dependencies[name] });
  assert.equal(routes.find(route => route.path === "/rooms").handlers[0], auth);
  for (const path of ["/rooms/:code", "/rooms/:code/commands"]) {
    const [authenticate] = routes.find(route => route.path === path).handlers;
    assert.equal(authenticate({ get: () => undefined }, {}, () => assert.fail("No anonymous bypass")), undefined);
  }
  assert.equal(routes.find(route => route.path.endsWith("/join")).handlers.length, 1);
});

test("protected Spy route rejects invalid sessions, isolates members and never uses browser identity claims", async () => {
  const testRoom = room();
  const requestId = "45dbe080-dfaa-4d7e-839b-9ed06b38b3a4";
  testRoom.activationId = requestId;
  const guest = authority.newGuest();
  authority.joinGuest(testRoom, "Guest", guest, now);
  const record = { ...activation, request_id: requestId, spy_test_bots_allowed: false };
  const routes = new Map();
  const register = (method, path, handlers) => routes.set(method + " " + path, handlers);
  const router = {
    get: (path, ...handlers) => register("GET", path, handlers),
    post: (path, ...handlers) => register("POST", path, handlers),
  };
  const dependency = {
    express: { Router: () => router },
    "@workspace/db": { pool: { query: async (_sql, params) => {
      assert.equal(params[0], requestId);
      return { rows: params[1] === "12345" ? [record] : [] };
    } } },
    "../../lib/auth.js": { requireHostIdentity: (req, res, next) => {
      if (req.fixtureSession === "valid" || req.fixtureSession === "other") {
        req.hostAccount = { id: req.fixtureSession === "valid" ? activation.host_id : "different-host", permanentTestAccess: true, activeSessionEndsAt: null };
        return next();
      }
      res.status(401).json({ error: "Session not active" });
    } },
    "../../lib/host-access.js": { hasActiveSession: host => host.permanentTestAccess },
    "./activation.js": {
      activateSpyRoom: async (...args) => {
        assert.deepEqual(args.slice(0, 4), [activation.host_id, requestId, "Test99", "en"]);
        assert.equal(args.length, 5);
        return { code: "12345" };
      },
    },
    "./firebase-rooms.js": {
      configuredSpyRoomStore: () => ({}),
      withFirebaseRoom: async (_code, decide) => (await decide(testRoom)).response,
    },
    "./room-authority.js": authority, "./words.js": {},
  };
  const { outputText } = ts.transpileModule(readFileSync(new URL("./routes.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  vm.runInNewContext(outputText, { exports: {}, require: name => dependency[name] });
  async function invoke(method, path, options = {}) {
    const handlers = routes.get(method + " " + path);
    let status;
    let body;
    const req = {
      params: { code: options.code ?? "12345" },
      body: options.body,
      fixtureSession: options.session,
      get: header => header === "X-Spy-Player" ? options.token : undefined,
    };
    const res = { status: value => { status = value; return res; }, json: value => { body = value; }, set: () => res };
    let current = 0;
    await handlers[current++](req, res, () => handlers[current++](req, res));
    return { status, body };
  }
  for (const session of [undefined, "expired", "revoked"]) {
    assert.equal((await invoke("GET", "/rooms/:code", { session })).status, 401);
  }
  const owner = await invoke("GET", "/rooms/:code", { session: "valid" });
  assert.equal(owner.body.identity.playerId, "host");
  assert.equal(owner.body.canDriveSyntheticBots, undefined);
  assert.equal((await invoke("POST", "/rooms", { session: "valid", body: {
    nickname: "Test99", requestId, language: "en", spy_test_bots_allowed: true, testMode: true, hostId: "ignored",
  } })).status, 201);
  testRoom.syntheticBotsAuthorized = true;
  record.spy_test_bots_allowed = true;
  assert.equal((await invoke("GET", "/rooms/:code", { session: "valid" })).body.canDriveSyntheticBots, true);
  assert.equal((await invoke("GET", "/rooms/:code", { session: "other" })).status, 403);
  assert.equal((await invoke("GET", "/rooms/:code", { session: "expired" })).status, 401);
  const member = await invoke("GET", "/rooms/:code", { token: guest.token });
  assert.equal(member.body.identity.playerId, guest.id);
  assert.equal(member.body.canDriveSyntheticBots, undefined);
  assert.equal((await invoke("POST", "/rooms/:code/commands", {
    session: "other", body: { command: "bots", playerId: "host" },
  })).status, 403);
  record.spy_test_bots_allowed = false;
  assert.equal((await invoke("POST", "/rooms/:code/commands", {
    session: "valid", body: { command: "bots", syntheticBotsAllowed: true },
  })).status, 403);
  assert.equal(testRoom.syntheticBotsAuthorized, undefined);
  assert.equal((await invoke("GET", "/rooms/:code", { session: "valid" })).body.canDriveSyntheticBots, undefined);
  assert.equal((await invoke("GET", "/rooms/:code", { code: "54321", token: guest.token })).status, 404);
  assert.equal((await invoke("POST", "/rooms/:code/commands", {
    token: guest.token, body: { command: "reset", playerId: "host", isHost: true },
  })).status, 403);
  assert.equal((await invoke("POST", "/rooms/:code/join", {
    token: "invalid-session", body: { nickname: "Another" },
  })).status, 403);
});

test("Firebase lobby seeds bots only from the server grant and retries never add them", async () => {
  let stored = null;
  let writes = 0;
  const remote = firebaseRoomStore(new URL("https://fixture.invalid"), async () => "fixture", async (_url, options) => {
    if (options.method !== "PUT") return new Response(JSON.stringify(stored), { headers: { etag: '"fixture"' } });
    writes++;
    stored = JSON.parse(options.body);
    return new Response("{}");
  });
  const intent = { ...activation, code: "12345", state: "pending", language: "en", session_ends_at: null };
  for (const nickname of ["Test99", "TEST99", "  Test99  ", "Test 99", " test   99 "]) {
    stored = null;
    const request = { ...intent, nickname, testMode: true, permanentTestAccess: true };
    assert.equal(await remote.create(request, false), "ready");
    assert.deepEqual(stored.playerOrder, ["host"]);
    assert.equal(stored.syntheticBotsAuthorized, undefined);
    const prior = writes;
    assert.equal(await remote.create(request, true), "ready");
    assert.equal(writes, prior);
  }
  stored = null;
  assert.equal(await remote.create({ ...intent, nickname: "Fixture operator" }, true), "ready");
  assert.equal(stored.playerOrder.length, 4);
  assert.equal(stored.syntheticBotsAuthorized, true);
  assert.equal(stored.testControllerId, undefined);
  assert.equal(await remote.create({ ...intent, request_id: "different", nickname: "Fixture operator" }, true), "collision");
});

test("anonymous Test99 cannot drive bots and old or revoked synthetic state is retired", () => {
  const game = room();
  const guest = authority.newGuest();
  assert.equal(authority.joinGuest(game, "Test99", guest, now), null);
  assert.equal(game.playersById[guest.id].isTestBot, undefined);
  assert.equal(authority.applyCommand(game, { id: guest.id, owner: false }, "bots", null, now,
    { activeHost: false, syntheticBotsAllowed: true }), "FORBIDDEN");
  const host = { id: "host", owner: true };
  game.testMode = true;
  game.testControllerId = "host";
  game.playersById.bot = { nickname: "Fixture bot", isTestBot: true, score: 0, joinedAt: now, lastSeenAt: now, online: true };
  game.playerOrder.push("bot");
  assert.equal(authority.reconcileSyntheticBots(game, true, now), true);
  assert.equal(game.playersById.bot, undefined);
  assert.equal(game.testControllerId, undefined);

  game.syntheticBotsAuthorized = true;
  game.playersById.bot = { nickname: "Fixture bot", isTestBot: true, score: 0, joinedAt: now, lastSeenAt: now, online: true };
  game.playerOrder.push("bot");
  assert.equal(authority.applyCommand(game, host, "start", null, now,
    { activeHost: true, syntheticBotsAllowed: true, words: ["fixture", "decoy"] }), null);
  assert.equal(game.phaseEndsAt - now, 5000);
  assert.equal(authority.roomSnapshot(game, host, now, true).canDriveSyntheticBots, true);
  assert.equal(authority.roomSnapshot(game, { id: guest.id, owner: false }, now, true).canDriveSyntheticBots, undefined);
  assert.equal(authority.applyCommand(game, host, "advance", null, now + 5000, { activeHost: true }), null);
  assert.equal(authority.applyCommand(game, host, "bots", null, now + 5000,
    { activeHost: true, syntheticBotsAllowed: true }), null);
  assert.ok(game.votes.bot);
  assert.equal(authority.applyCommand(game, host, "bots", null, now + 5000,
    { activeHost: true, syntheticBotsAllowed: false }), "FORBIDDEN");
  assert.equal(authority.reconcileSyntheticBots(game, false, now + 5000), true);
  assert.equal(game.phase, "lobby");
  assert.equal(game.playersById[guest.id].nickname, "Test99");
  assert.equal(game.playersById.bot, undefined);
  assert.equal(authority.roomSnapshot(game, host, now, true).canDriveSyntheticBots, undefined);
});

test("activation consults the locked account grant without changing debit, retry or compensation decisions", async () => {
  const intents = new Map();
  const accounts = new Map([
    ["paid", { spy_test_bots_allowed: false, minutes: 240, permanent: false, ends: null }],
    ["permanent", { spy_test_bots_allowed: false, minutes: 0, permanent: true, ends: null }],
    ["authorized", { spy_test_bots_allowed: true, minutes: 0, permanent: true, ends: null }],
    ["exhausted", { spy_test_bots_allowed: true, minutes: 0, permanent: false, ends: null }],
  ]);
  const writes = [];
  const cancellations = [];
  const pool = {
    async query(sql, [request, owner, nickname, language, code, player]) {
      assert.match(sql, /ON CONFLICT \(request_id\) DO NOTHING/);
      const account = accounts.get(owner);
      if ((account.permanent || account.minutes || account.ends) && !intents.has(request)) {
        intents.set(request, { request_id: request, host_id: owner, nickname, language, code, player_id: player, state: "pending" });
      }
      return { rows: [] };
    },
    async connect() {
      let lockedAccount;
      return {
        async query(sql, args = []) {
          const [id, value] = args;
          if (/SELECT \* FROM public.spy_room_activations/.test(sql)) return { rows: intents.has(id) ? [intents.get(id)] : [] };
          if (/SELECT id FROM public.hosts.*FOR UPDATE/.test(sql)) lockedAccount = id;
          if (/SELECT spy_test_bots_allowed FROM public.hosts/.test(sql)) {
            assert.equal(lockedAccount, id);
            assert.match(sql, /permanent_test_access OR active_session_ends_at/);
            const account = accounts.get(id);
            return { rows: (account.permanent || account.minutes || account.ends) ? [account] : [] };
          }
          if (/UPDATE public.hosts SET/.test(sql)) {
            assert.match(sql, /NOT permanent_test_access/);
            const account = accounts.get(id);
            if (!account.permanent && !account.ends && account.minutes) {
              account.minutes -= Math.min(account.minutes, value);
              account.ends = "fixture-session";
            }
          }
          if (/SELECT CASE WHEN permanent_test_access/.test(sql)) {
            const account = accounts.get(id);
            return { rows: [{ ends_at: account.permanent ? null : account.ends }] };
          }
          if (/SET state = 'complete'/.test(sql)) Object.assign(intents.get(id), { state: "complete", session_ends_at: value });
          if (/SET state = 'denied'/.test(sql)) intents.get(id).state = "denied";
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const exports = {};
  const dependencies = {
    "node:crypto": await import("node:crypto"),
    "@workspace/db": { pool },
    "../../lib/host-access.js": { MAX_PAID_SESSION_MINUTES: 180 },
  };
  const { outputText } = ts.transpileModule(readFileSync(new URL("./activation.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  vm.runInNewContext(outputText, { exports, require: name => dependencies[name] });
  const remote = {
    async create(intent, grant) { writes.push([intent.host_id, grant]); return "ready"; },
    async cancel(intent) { cancellations.push(intent.host_id); },
  };
  const activate = (owner, request, nickname = "Test99") => exports.activateSpyRoom(owner, request, nickname, "en", remote);
  const first = await activate("paid", "retry");
  assert.equal(first.sessionEndsAt, "fixture-session");
  assert.equal(accounts.get("paid").minutes, 60);
  assert.deepEqual(await activate("paid", "retry"), first);
  assert.equal(accounts.get("paid").minutes, 60);
  assert.equal(await activate("authorized", "retry"), "conflict");
  assert.equal((await activate("permanent", "permanent")).sessionEndsAt, null);
  assert.equal((await activate("authorized", "test-room", "Operator")).sessionEndsAt, null);
  intents.set("stalled", { request_id: "stalled", host_id: "exhausted", nickname: "Test99", language: "en", state: "pending" });
  assert.equal(await activate("exhausted", "stalled"), "denied");
  assert.deepEqual(writes, [["paid", false], ["permanent", false], ["authorized", true]]);
  assert.deepEqual(cancellations, ["exhausted"]);
});
