import assert from "node:assert/strict";
import test from "node:test";
import { setBaseUrl } from "@workspace/forehead-api-client-react";
import { readRoomRequest, rememberRoomRequest, roomRequestFor, sendRoomRequest } from "./room-request";

test("room creation sends the integrated API key and reuses it after a lost response", async () => {
  const saved = new Map<string, string>();
  const originalFetch = globalThis.fetch;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const requests: { key: string | null; body: string; credentials: string }[] = [];
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
  } });
  try {
    const origin = "http://127.0.0.1:12345/forehead";
    setBaseUrl(origin);
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      assert.equal(request.url, origin + "/api/rooms");
      assert.equal(request.method, "POST");
      requests.push({ key: request.headers.get("Idempotency-Key"), body: await request.text(), credentials: request.credentials });
      if (requests.length === 1) throw new TypeError("fixture response lost");
      return Response.json({ id: 1, code: "12345", players: [] }, { status: 201 });
    };
    const body = { hostName: "Fixture", mode: "forehead" as const, lang: "en" as const };
    const first = roomRequestFor(body, null);
    rememberRoomRequest(first);
    await assert.rejects(sendRoomRequest(body, first), /fixture response lost/);

    const retry = roomRequestFor(body, readRoomRequest());
    assert.equal(retry.key, first.key);
    assert.equal((await sendRoomRequest(body, retry)).id, 1);
    assert.deepEqual(requests, [
      { key: first.key, body: JSON.stringify(body), credentials: "include" },
      { key: first.key, body: JSON.stringify(body), credentials: "include" },
    ]);
    assert.notEqual(roomRequestFor({ ...body, hostName: "Changed" }, retry).key, retry.key);
    rememberRoomRequest(null);
    assert.equal(readRoomRequest(), null);
    assert.notEqual(roomRequestFor(body, readRoomRequest()).key, retry.key);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, "sessionStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});
