import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as crypto from "node:crypto";

const source = new URL("./", import.meta.url);
const rooms = new Map([
  ["10001", { host_id: "host-a", name: "Owner A" }],
  ["10002", { host_id: "host-b", name: "Owner B" }],
]);

function loadAccess(players) {
  const calls = [];
  const query = async (sql, [code] = []) => {
    calls.push(sql);
    return { rows: rooms.has(code) ? [rooms.get(code)] : [] };
  };
  const client = { query, release: () => calls.push("release") };
  const db = {
    from(table) {
      assert.equal(table, "players");
      const predicates = [];
      const query = {
        select: () => query,
        eq: (field, value) => { predicates.push(p => p[field] === value); return query; },
        gt: (field, value) => { predicates.push(p => p[field] > value); return query; },
        maybeSingle: async () => ({ data: players.find(player => predicates.every(check => check(player))) }),
      };
      return query;
    },
  };
  const dependencies = {
    "node:crypto": crypto,
    "@workspace/db": { pool: { query, connect: async () => client } },
    "./supabase.js": { getSupabaseClient: () => db },
  };
  const exports = {};
  const { outputText, diagnostics } = ts.transpileModule(readFileSync(new URL("./room-access.ts", source), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
  });
  assert.deepEqual(diagnostics, []);
  vm.runInNewContext(outputText, { exports, require: name => dependencies[name] });
  return { ...exports, calls };
}

async function invoke(access, mode, { code = "10001", account, token } = {}, mutate = false) {
  const result = { status: 200 };
  const response = {
    status: status => { result.status = status; return response; },
    set: () => response,
    json: body => { result.body = body; },
  };
  await access.withRoom(mode, mutate, async (_req, res, actor) => res.json(actor))({
    params: { code }, hostAccount: account && { id: account },
    get: key => key === "X-Tfadhloon-Player" ? token : undefined,
  }, response);
  return JSON.parse(JSON.stringify(result));
}

test("room owners alone pass the host gate and writes release the row lock", async () => {
  const access = loadAccess([]);
  assert.deepEqual(await invoke(access, "host", { account: "host-a" }, true), {
    status: 200, body: { name: "Owner A", isHost: true },
  });
  assert.equal((await invoke(access, "host", { account: "host-b" }, true)).status, 403);
  assert.equal((await invoke(access, "host")).status, 403);
  assert.equal((await invoke(access, "public", { code: "invalid" })).status, 400);
  assert.equal((await invoke(access, "public", { code: "99999" })).status, 404);
  assert.equal(access.calls.filter(call => call.includes("FOR UPDATE")).length, 2);
  assert.equal(access.calls.filter(call => call === "release").length, 2);
});

test("guest access is room-scoped, resumable, expiring and revocable", async () => {
  const players = [];
  const access = loadAccess(players);
  const a = access.issueGuestCredential();
  const b = access.issueGuestCredential();
  assert.notEqual(a.token, b.token);
  assert.notEqual(a.hash, a.token);
  players.push(
    { game_code: "10001", name: "Guest", guest_token_hash: a.hash, guest_token_expires_at: a.expiresAt, is_host: false },
    { game_code: "10002", name: "Guest", guest_token_hash: b.hash, guest_token_expires_at: b.expiresAt, is_host: false },
  );
  assert.deepEqual(await invoke(access, "member", { token: a.token }), { status: 200, body: { name: "Guest", isHost: false } });
  assert.equal((await invoke(access, "member", { token: a.token })).status, 200);
  assert.equal((await invoke(access, "member", { code: "10002", token: a.token })).status, 403);
  assert.equal((await invoke(access, "member", { token: "invalid" })).status, 403);
  assert.equal((await invoke(access, "member")).status, 401);
  players[0].guest_token_expires_at = "2000-01-01T00:00:00Z";
  assert.equal((await invoke(access, "member", { token: a.token })).status, 403);
  players.pop();
  assert.equal((await invoke(access, "member", { code: "10002", token: b.token })).status, 403);
});

test("browser keeps guest and TestBot credentials separate and sends no claimed answer identity", async () => {
  const storage = new Map();
  const requests = [];
  const window = { DORDOR_API_ORIGIN: "http://fixture.invalid" };
  const fetch = async (url, options) => {
    requests.push({ url, ...options });
    return { ok: true, status: 200, json: async () => ({
      playerSession: JSON.parse(options.body ?? "{}").playerName === "TestBot" ? "bot-session" : "guest-session",
    }) };
  };
  vm.runInNewContext(readFileSync(new URL("../../../../../tfadhloon/public/supabase-client.js", source), "utf8"), {
    window, fetch, AbortSignal,
    sessionStorage: {
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
  });
  const api = window.tfadhloonApi;
  await api.joinGame("10001", "Guest");
  await api.joinGame("10001", "TestBot", true);
  await api.getGame("10001");
  await api.getGame("10002");
  await api.submitAnswer("10001", "answer", { roundNumber: 1, actionNumber: 2, questionId: "q" }, true);
  assert.equal(requests[2].headers["X-Tfadhloon-Player"], "guest-session");
  assert.equal(requests[3].headers["X-Tfadhloon-Player"], undefined);
  assert.equal(requests[4].headers["X-Tfadhloon-Player"], "bot-session");
  assert.deepEqual(JSON.parse(requests[4].body), { answer: "answer", roundNumber: 1, actionNumber: 2, questionId: "q" });
});

test("all management routes use the host gate and private reads and actions use the membership gate", () => {
  const routes = [];
  const router = Object.fromEntries(["get", "post", "patch", "delete"].map(method => [
    method, (path, ...handlers) => routes.push({ method, path, handlers }),
  ]));
  const { outputText, diagnostics } = ts.transpileModule(
    readFileSync(new URL("../routes/games.ts", source), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true },
  );
  assert.deepEqual(diagnostics, []);
  const identity = () => {};
  const active = () => {};
  const modules = {
    express: { Router: () => router },
    "../lib/supabase.js": {},
    "../../../lib/auth.js": { requireHostIdentity: identity, requireActiveHostSession: active },
    "../lib/activation.js": {},
    "../lib/room-access.js": { withRoom: (access, mutate) => ({ access, mutate }) },
  };
  vm.runInNewContext(outputText, { exports: {}, require: name => modules[name] });
  const find = (method, suffix = "") => routes.find(route => route.method === method && route.path === "/games/:code" + suffix);
  for (const [method, suffix] of [
    ["patch", ""], ["post", "/start"], ["post", "/next"], ["post", "/award-points"],
    ["post", "/end"], ["delete", "/players/:playerName"],
  ]) {
    const { handlers: [auth, gate] } = find(method, suffix);
    assert.ok(auth === identity || auth === active);
    assert.equal(gate.access, "host");
    assert.equal(gate.mutate, true);
  }
  for (const [method, suffix] of [
    ["get", ""], ["get", "/round"], ["post", "/submit"], ["post", "/suggest"],
    ["post", "/presence"], ["delete", "/membership"],
  ]) assert.equal(find(method, suffix).handlers[1].access, "member");
  assert.equal(find("get", "/preview").handlers[0].access, "public");
  assert.equal(find("post", "/join").handlers[0].access, "public");
});
