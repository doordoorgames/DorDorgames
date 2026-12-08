import { Worker } from "node:worker_threads";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";


export function sheetMatches(name: string, mime: string, bytes: Buffer) {
  const ext = path.extname(name).toLowerCase();
  if (ext === ".xlsx") {
    return ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream"].includes(mime) &&
      safeZip(bytes);
  }
  if (ext === ".xls") {
    return ["application/vnd.ms-excel", "application/octet-stream"].includes(mime) &&
      bytes.subarray(0, 8).equals(Buffer.from("d0cf11e0a1b11ae1", "hex"));
  }
  if (ext !== ".csv" || !["text/csv", "text/plain", "application/vnd.ms-excel", "application/octet-stream"].includes(mime)) return false;
  try {
    return !/[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch { return false; }
}

// Bound actual inflate output before invoking the spreadsheet parser.
function safeZip(bytes: Buffer) {
  try {
    const end = bytes.lastIndexOf(Buffer.from("504b0506", "hex"));
    if (end < 0 || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length ||
        bytes.readUInt32LE(end + 4) !== 0) return false;
    const count = bytes.readUInt16LE(end + 10);
    let cursor = bytes.readUInt32LE(end + 16);
    if (count < 1 || count > 128 || cursor + bytes.readUInt32LE(end + 12) !== end ||
        count !== bytes.readUInt16LE(end + 8)) return false;
    const start = cursor;
    const names = new Set<string>();
    let total = 0;
    for (let i = 0; i < count; i++) {
      if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50) return false;
      const method = bytes.readUInt16LE(cursor + 10);
      const compressed = bytes.readUInt32LE(cursor + 20);
      const expanded = bytes.readUInt32LE(cursor + 24);
      const nameSize = bytes.readUInt16LE(cursor + 28);
      const next = cursor + 46 + nameSize + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
      const local = bytes.readUInt32LE(cursor + 42);
      if (next > end || local + 30 > start || bytes.readUInt32LE(local) !== 0x04034b50 ||
          bytes.readUInt16LE(local + 8) !== method || (bytes.readUInt16LE(cursor + 8) & 1) ||
          (bytes.readUInt16LE(local + 6) & 1)) return false;
      const name = bytes.toString("utf8", cursor + 46, cursor + 46 + nameSize);
      const localNameSize = bytes.readUInt16LE(local + 26);
      if (names.has(name) || name !== bytes.toString("utf8", local + 30, local + 30 + localNameSize)) return false;
      names.add(name);
      const offset = local + 30 + localNameSize + bytes.readUInt16LE(local + 28);
      total += expanded;
      if (offset + compressed > start || total > 8 * 1024 * 1024 || (method !== 0 && method !== 8)) return false;
      const data = bytes.subarray(offset, offset + compressed);
      const size = method === 0 ? data.length : inflateRawSync(data, { maxOutputLength: Math.max(1, expanded) }).length;
      if (size !== expanded) return false;
      cursor = next;
    }
    return cursor === end && names.has("[Content_Types].xml") && names.has("xl/workbook.xml");
  } catch { return false; }
}

let activeParsers = 0;

export function parseSheet(bytes: Buffer, mode: "matrix" | "records"): Promise<string[][] | Record<string, string>[] | null> {
  if (activeParsers >= 2) return Promise.resolve(null);
  return new Promise(resolve => {
    const worker = new Worker(new URL("./sheet-import-worker.mjs", import.meta.url), {
      env: {},
      execArgv: [],
      workerData: { bytes, mode, parser: fileURLToPath(import.meta.resolve("xlsx")) },
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
    });
    activeParsers++;
    let finished = false;
    const finish = (result: string[][] | Record<string, string>[] | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      void worker.terminate().finally(() => resolve(result));
    };
    const timer = setTimeout(() => finish(null), 3000);
    worker.once("message", finish);
    worker.once("error", () => finish(null));
    worker.once("exit", () => {
      activeParsers--;
      clearTimeout(timer);
      if (!finished) resolve(null);
    });
  });
}
