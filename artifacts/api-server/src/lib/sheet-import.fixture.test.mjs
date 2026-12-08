import assert from "node:assert/strict";
import test from "node:test";
import { parseSheet, sheetMatches } from "./sheet-import.ts";

test("imports a bounded CSV in the worker and rejects mismatched content", async () => {
  const csv = Buffer.from("name,score\nAri,5");
  assert.equal(sheetMatches("fixture.csv", "text/csv", csv), true);
  assert.equal(sheetMatches("fixture.xlsx", "application/octet-stream", csv), false);
  assert.equal(sheetMatches("fixture.csv", "image/png", csv), false);
  assert.deepEqual(await parseSheet(csv, "records"), [{ name: "Ari", score: "5" }]);
});

test("enforces spreadsheet worker dimensions and header restrictions", async () => {
  const wide = Buffer.from(Array(65).fill("x").join(","));
  assert.equal(await parseSheet(wide, "matrix"), null);
  const headers = Buffer.from("name,__proto__\nAri,fixture");
  assert.equal(await parseSheet(headers, "records"), null);
});
