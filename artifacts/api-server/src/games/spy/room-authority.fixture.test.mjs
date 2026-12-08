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
  const window = {
    DORDOR_API_ORIGIN: "http://fixture.invalid/",
    DordorAccount: { role: "host", permanentTestAccess: true },
    DordorAccountReady: Promise.resolve({ role: "host" }),
  };
  let finishAccount;
  const context = {
    window, crypto: { randomUUID: () => "synthetic-request-id" },
    localStorage: { setItem: (key, value) => values.set(key, value), getItem: key => values.get(key) },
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
  assert.equal([...values.keys()].some(key => key.startsWith("spyIdentity:")), false);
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
  const record = { ...activation, request_id: requestId };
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
      if (req.fixtureSession === "valid") {
        req.hostAccount = { id: activation.host_id, permanentTestAccess: true, activeSessionEndsAt: null };
        return next();
      }
      res.status(401).json({ error: "Session not active" });
    } },
    "../../lib/host-access.js": { hasActiveSession: host => host.permanentTestAccess },
    "./activation.js": {},
    "./firebase-rooms.js": { withFirebaseRoom: async (_code, decide) => (await decide(testRoom)).response },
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
  const member = await invoke("GET", "/rooms/:code", { token: guest.token });
  assert.equal(member.body.identity.playerId, guest.id);
  assert.equal((await invoke("GET", "/rooms/:code", { code: "54321", token: guest.token })).status, 404);
  assert.equal((await invoke("POST", "/rooms/:code/commands", {
    token: guest.token, body: { command: "reset", playerId: "host", isHost: true },
  })).status, 403);
  assert.equal((await invoke("POST", "/rooms/:code/join", {
    token: "invalid-session", body: { nickname: "Another" },
  })).status, 403);
});
