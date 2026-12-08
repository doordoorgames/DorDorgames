import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

function simulation(service, latency, hidden = false) {
  let time = 0, nextId = 0;
  const pending = new Map();
  const counts = { snapshots: 0, presence: 0, peak: 0 };
  const inFlight = { snapshots: 0, presence: 0 };
  function schedule(callback, delay) {
    const id = ++nextId;
    pending.set(id, { at: time + delay, callback });
    return id;
  }
  function request(url, options) {
    const type = url.endsWith("/presence") || options?.body?.includes('"presence"') ? "presence" : "snapshots";
    counts[type]++;
    inFlight[type]++;
    counts.peak = Math.max(counts.peak, inFlight.snapshots + inFlight.presence);
    assert.equal(inFlight[type], 1);
    return new Promise(resolve => schedule(() => {
      inFlight[type]--;
      resolve(Response.json(type === "presence" ? { peers: [] } : service === "Spy" ? { serverTime: time, phase: "lobby" } : { fixtureRevision: time, phase: "lobby" }));
    }, latency));
  }
  const window = {
    DORDOR_API_ORIGIN: "http://fixture.invalid",
    SpyAccount: { request },
  };
  const storage = { getItem: () => null };
  const filename = service === "Spy" ? "spy-game/public/spy-core.js" : "tfadhloon/public/supabase-client.js";
  vm.runInNewContext(readFileSync(new URL("../artifacts/" + filename, import.meta.url), "utf8"), {
    window, fetch: request, sessionStorage: storage, localStorage: storage, AbortSignal,
    document: { hidden, addEventListener() {}, removeEventListener() {} },
    setTimeout: schedule, clearTimeout: id => pending.delete(id),
  });
  let refreshes = 0;
  if (service === "Spy") {
    window.SpyCore.roomRef("12345").on("value", () => refreshes++);
    window.SpyCore.startPresence("12345");
  } else {
    void window.tfadhloonApi.subscribeGame("12345", () => refreshes++);
    void window.tfadhloonApi.createPresenceChannel("12345", "fixture-peer", () => {});
  }
  return {
    async measure() {
      while (pending.size) {
        const [id, next] = [...pending].sort((a, b) => a[1].at - b[1].at)[0];
        if (next.at >= 60_000) break;
        pending.delete(id);
        time = next.at;
        next.callback();
        await new Promise(resolve => setImmediate(resolve));
      }
      return { ...counts, refreshes };
    },
  };
}

for (const config of [
  { service: "Spy", latency: 0, expected: { snapshots: 50, presence: 8, peak: 2, refreshes: 1 } },
  { service: "Tfadhloon", latency: 0, expected: { snapshots: 40, presence: 12, peak: 2, refreshes: 40 } },
  { service: "Spy", latency: 2500, expected: { snapshots: 17, presence: 6, peak: 2, refreshes: 1 } },
  { service: "Tfadhloon", latency: 2500, expected: { snapshots: 15, presence: 8, peak: 2, refreshes: 15 } },
]) {
  test(config.service + " polling at " + config.latency + " ms simulated latency", async () => {
    assert.deepEqual(await simulation(config.service, config.latency).measure(), config.expected);
  });
}

for (const [service, presence] of [["Spy", 8], ["Tfadhloon", 12]]) {
  test(service + " background snapshot polling pauses while presence continues", async () => {
    assert.deepEqual(await simulation(service, 0, true).measure(), {
      snapshots: 0, presence, peak: 1, refreshes: 0,
    });
  });
}