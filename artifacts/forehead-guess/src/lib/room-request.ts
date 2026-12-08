import { createRoom } from "@workspace/forehead-api-client-react";

type RoomRequest = { body: string; key: string };

const storageKey = "forehead.pending-room-request";

export function readRoomRequest(): RoomRequest | null {
  try {
    const request = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (typeof request?.body === "string" && typeof request?.key === "string" &&
        /^[A-Za-z0-9_-]{1,128}$/.test(request.key)) return request;
  } catch {
    // The in-memory request still supports retries when storage is unavailable.
  }
  return null;
}

export function rememberRoomRequest(request: RoomRequest | null) {
  try {
    if (request) sessionStorage.setItem(storageKey, JSON.stringify(request));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // Keep the in-memory copy.
  }
}

export function roomRequestFor(data: unknown, prior: RoomRequest | null): RoomRequest {
  const body = JSON.stringify(data);
  if (prior?.body === body) return prior;
  return { body, key: crypto.randomUUID() };
}

export function sendRoomRequest(data: Parameters<typeof createRoom>[0], request: RoomRequest) {
  return createRoom(data, { credentials: "include", headers: { "Idempotency-Key": request.key } });
}
