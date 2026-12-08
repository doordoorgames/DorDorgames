import { parentPort, workerData } from "node:worker_threads";
import { createRequire } from "node:module";

try {
  const xlsx = createRequire(import.meta.url)(workerData.parser);
  const book = xlsx.read(Buffer.from(workerData.bytes), {
    type: "buffer", sheetRows: 2002, sheets: 0, cellFormula: false, cellHTML: false, cellStyles: false,
  });
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!sheet?.["!ref"]) throw new Error("Missing worksheet");
  const range = xlsx.utils.decode_range(sheet["!fullref"] ?? sheet["!ref"]);
  if (range.e.r > 2000 || range.e.c > 63 || (range.e.r + 1) * (range.e.c + 1) > 32000) throw new Error("Worksheet too large");
  const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false });
  if (rows.some(row => row.some(value => String(value).length > 1024))) throw new Error("Cell too large");
  if (workerData.mode === "records") {
    const [headers, ...entries] = rows;
    const safe = headers.map(String);
    if (safe.some(header => ["__proto__", "constructor", "prototype"].includes(header))) throw new Error("Invalid header");
    parentPort.postMessage(entries.map(row => Object.fromEntries(safe.map((header, index) => [header, String(row[index] ?? "")]))));
  } else parentPort.postMessage(rows.map(row => row.map(String)));
} catch {
  parentPort.postMessage(null);
}
