import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { checkoutProof, resumeCheckout, type CheckoutSessions } from "./checkout-session.js";

function fixture() {
  const sid = randomUUID(), order = randomUUID(), host = randomUUID();
  const token = randomBytes(32).toString("base64url");
  let hash = createHash("sha256").update(token).digest("hex");
  const proof = checkoutProof(order, sid, sid + "." + token)!;
  const db: CheckoutSessions = {
    async current(id, payment) {
      return id === sid && payment === order ? hash : undefined;
    },
    async consume(id, previous, next) {
      if (id !== sid || previous !== hash) return;
      hash = next;
      return host;
    },
  };
  return { sid, order, token, db, proof, host };
}

test("payment return rotates only the original session once, even concurrently", async () => {
  const { sid, order, token, db, proof, host } = fixture();
  assert.ok(!proof.includes(token));
  const results = await Promise.all([resumeCheckout(db, order, proof), resumeCheckout(db, order, proof)]);
  assert.equal(results.filter(Boolean).length, 1);
  const grant = results.find(Boolean)!;
  assert.equal(grant.sessionId, sid);
  assert.equal(grant.accountId, host);
  assert.notEqual(grant.refreshToken, token);
  assert.equal(await resumeCheckout(db, order, proof), undefined);
});

test("reject missing, mismatched, forged, expired and revoked returns", async () => {
  const { sid, order, token, db, proof } = fixture();
  assert.equal(checkoutProof(order, sid, randomUUID() + "." + token), undefined);
  for (const bad of [null, "", order, proof + "x", proof.slice(0,-2) + "!!", checkoutProof(randomUUID(), sid, sid + "." + token)]) {
    assert.equal(await resumeCheckout(db, order, bad), undefined);
  }
  assert.equal(await resumeCheckout(db, order, proof, Date.now() + 900000), undefined);
  assert.equal(await resumeCheckout({ ...db, current: async () => undefined }, order, proof), undefined);
  assert.equal(await resumeCheckout({ ...db, consume: async () => undefined }, order, proof), undefined);
});
