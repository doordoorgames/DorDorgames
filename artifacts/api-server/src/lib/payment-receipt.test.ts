import assert from "node:assert/strict";
import test from "node:test";
import { issueReceipt, readReceipt, insufficientFunds } from "./payment-receipt.js";

test("receipt requires a valid signature, order and expiry", () => {
  const key = process.env.MYFATOORAH_API_TOKEN;
  process.env.MYFATOORAH_API_TOKEN = "fixture-only";
  try {
    const id = "12345678-1234-4321-8999-123456789abc";
    const now = 1800000000000;
    const receipt = issueReceipt(id, true, now);
    assert.deepEqual(readReceipt(receipt, now + 1), { id, insufficient: true });
    assert.equal(readReceipt(receipt, now + 900000), null);
    for (const bad of [null, id, receipt + ".", receipt.replace(id, "b"+id.slice(1)), receipt.replace(".1.",".0."), "x".repeat(121)]) {
      assert.equal(readReceipt(bad, now), null);
    }
    process.env.MYFATOORAH_API_TOKEN = "rotated";
    assert.equal(readReceipt(receipt, now), null);
  } finally {
    if (key === undefined) delete process.env.MYFATOORAH_API_TOKEN;
    else process.env.MYFATOORAH_API_TOKEN = key;
  }
});

test("MF004 identifies insufficient funds without relying on message text", () => {
  assert.equal(insufficientFunds({ Code: "MF004" }), true);
  assert.equal(insufficientFunds({ Code: "MF004", Message: "Declined" }), true);
  assert.equal(insufficientFunds({ Code: "MF002", Message: "Possible insufficient funds" }), false);
});

test("a generic decline does not imply insufficient funds", () => {
  assert.equal(insufficientFunds({Message:"Insufficient funds."}), true);
  assert.equal(insufficientFunds({Message:"الرصيد غير كافٍ"}), true);
  for (const err of [undefined, null, {Code:"MF002"}, {Message:"Possible insufficient funds or invalid card"}]) {
    assert.equal(insufficientFunds(err), false);
  }
});
