import type { SpyRoom } from "./room-authority.js";
import { createSign } from "node:crypto";
import type { SpyActivation, SpyRoomStore } from "./activation.js";

const timestamp = { ".sv": "timestamp" };
const nameKey = (name: string) => Buffer.from(name.toLocaleLowerCase()).toString("hex");

function lobby(intent: SpyActivation, syntheticBotsAllowed: boolean) {
  const { player_id: id, nickname, language, request_id: activationId } = intent;
  const player = (name: string) => ({ nickname: name, joinedAt: timestamp, online: true, lastSeenAt: timestamp, score: 0 });
  const playersById: Record<string, object> = { [id]: player(nickname) };
  const nicknameClaims = { [nameKey(nickname)]: id };
  const playerOrder = [id];
  if (syntheticBotsAllowed) {
    for (let i = 1; i <= 3; i++) {
      const bot = "test_bot_" + i;
      const name = "Test Bot " + i;
      playersById[bot] = { ...player(name), isTestBot: true, synthetic: true, left: false, removed: false };
      nicknameClaims[nameKey(name)] = bot;
      playerOrder.push(bot);
    }
  }
  return {
    activationId, schemaVersion: 2, gameType: "spy", status: "waiting", phase: "lobby", phaseVersion: 0,
    createdAt: timestamp, updatedAt: timestamp, language, hostId: id, round: 0, matchId: "m_" + activationId,
    nicknameClaims, playersById, playerOrder,
    ...(syntheticBotsAllowed ? { syntheticBotsAuthorized: true } : {}),
  };
}

type FirebaseRoom = {
  activationId?: string;
  status?: string;
  hostId?: string;
  playersById?: Record<string, { nickname?: string }>;
};

export function firebaseRoomStore(database: URL, authorization: (signal: AbortSignal) => Promise<string>, send = fetch): SpyRoomStore {
  async function mutate(intent: SpyActivation, cancel: boolean, syntheticBotsAllowed = false): Promise<"ready" | "collision"> {
    const signal = AbortSignal.timeout(5000);
    const headers = { Authorization: "Bearer " + await authorization(signal) };
    const url = new URL(database);
    url.pathname = "/spy-games/" + intent.code + ".json";
    for (let attempt = 0; attempt < 4; attempt++) {
      const read = await send(url, { headers: { ...headers, "X-Firebase-ETag": "true" }, signal });
      const etag = read.headers.get("etag");
      if (!read.ok || !etag) throw new Error("Spy room lookup failed");
      const current = await read.json() as FirebaseRoom | null;
      if (current && current.activationId !== intent.request_id) return "collision";
      if (current?.status === "activation-cancelled") return cancel ? "ready" : "collision";
      if (current && !cancel) {
        if (current.hostId !== intent.player_id || current.playersById?.[intent.player_id]?.nickname !== intent.nickname) {
          throw new Error("Spy room host was not established");
        }
        return "ready";
      }
      // Replacing an owned room with a tombstone fences a timed-out create.
      // Firebase applies this conditional write at the room root atomically.
      const written = await send(url, {
        method: "PUT", headers: { ...headers, "If-Match": etag, "Content-Type": "application/json" },
        signal, body: JSON.stringify(cancel ? { activationId: intent.request_id, status: "activation-cancelled" } : lobby(intent, syntheticBotsAllowed)),
      });
      await written.body?.cancel();
      if (written.ok) return "ready";
      if (written.status !== 412) throw new Error("Spy room write failed");
    }
    throw new Error("Spy room changed concurrently");
  }
  return {
    create: (intent, syntheticBotsAllowed) => mutate(intent, false, syntheticBotsAllowed),
    cancel: async intent => { await mutate(intent, true); },
  };
}

let cachedToken: { token: string; expires: number } | undefined;

async function serviceAccountToken(signal: AbortSignal): Promise<string> {
  if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.token;
  const email = process.env.SPY_FIREBASE_CLIENT_EMAIL;
  const key = process.env.SPY_FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!email || !key) throw new Error("Spy Firebase service account is not configured");
  const audience = "https://oauth2.googleapis.com/token";
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const assertion = encode({ alg: "RS256", typ: "JWT" }) + "." + encode({
    iss: email, aud: audience, iat: now, exp: now + 3600,
    scope: "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email",
  });
  const signature = createSign("RSA-SHA256").update(assertion).sign(key, "base64url");
  const response = await fetch(audience, { method: "POST", signal, body: new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: assertion + "." + signature,
  }) });
  if (!response.ok) throw new Error("Spy Firebase authentication failed");
  const { access_token, expires_in } = await response.json() as { access_token?: string; expires_in?: number };
  if (!access_token || !expires_in) throw new Error("Spy Firebase authentication failed");
  cachedToken = { token: access_token, expires: Date.now() + expires_in * 1000 };
  return cachedToken.token;
}

function configuredDatabase() {
  const url = new URL(process.env.SPY_FIREBASE_DATABASE_URL ?? "");
  if (url.protocol !== "https:" || !/^[a-z0-9-]+\.(firebaseio\.com|[a-z0-9-]+\.firebasedatabase\.app)$/.test(url.hostname) ||
      url.username || url.password || url.port || url.search || url.hash || url.pathname !== "/") {
    throw new Error("Invalid Spy Firebase database URL");
  }
  return url;
}

export function configuredSpyRoomStore() {
  return firebaseRoomStore(configuredDatabase(), serviceAccountToken);
}

export async function withFirebaseRoom<T>(code: string, decide: (room: SpyRoom | null) => Promise<{ response: T; write?: boolean }>): Promise<T> {
  const url = configuredDatabase();
  url.pathname = "/spy-games/" + code + ".json";
  const signal = AbortSignal.timeout(5000);
  const authorization = "Bearer " + await serviceAccountToken(signal);
  for (let attempt = 0; attempt < 4; attempt++) {
    const read = await fetch(url, { headers: { Authorization: authorization, "X-Firebase-ETag": "true" }, signal });
    const etag = read.headers.get("etag");
    if (!read.ok || !etag) throw new Error("Spy room lookup failed");
    const room = await read.json() as SpyRoom | null;
    const result = await decide(room);
    if (!result.write) return result.response;
    const written = await fetch(url, {
      method: "PUT", headers: { Authorization: authorization, "If-Match": etag, "Content-Type": "application/json" },
      signal, body: JSON.stringify(room),
    });
    await written.body?.cancel();
    if (written.ok) return result.response;
    if (written.status !== 412) throw new Error("Spy room write failed");
  }
  throw new Error("Spy room changed concurrently");
}

export async function readSpyWords(): Promise<unknown> {
  const url = configuredDatabase();
  url.pathname = "/admin/spy-words.json";
  const signal = AbortSignal.timeout(5000);
  const authorization = "Bearer " + await serviceAccountToken(signal);
  const response = await fetch(url, { headers: { Authorization: authorization }, signal });
  if (!response.ok) throw new Error("Spy words unavailable");
  return response.json();
}
