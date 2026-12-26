import { createHmac, randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Decimal } from "decimal.js";
import { instrument, type Venue } from "./market.js";
import { caps } from "./planner.js";
import { validId } from "./signed.js";

interface Entry {
  venue: Venue;
  symbol: string;
  day: string;
  session: string;
  notional: string;
  state: "pending" | "open" | "cancelled";
  orderId?: string;
  proof?: string;
}
const session = randomUUID();
const today = () => new Date().toISOString().slice(0, 10);
function proof(row: Entry, key: string) {
  return createHmac("sha256", key)
    .update(
      JSON.stringify([row.venue, row.symbol, row.orderId, row.day, row.session, row.notional]),
    )
    .digest("hex");
}
function load(path: string): Entry[] {
  if (!existsSync(path)) return [];
  const rows: Entry[] = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(rows)) throw new Error("Bad journal");
  for (const row of rows) {
    instrument(row.venue, row.symbol);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(row.day) ||
      typeof row.session !== "string" ||
      !["pending", "open", "cancelled"].includes(row.state) ||
      typeof row.notional !== "string" ||
      !new Decimal(row.notional).gt(0) ||
      new Decimal(row.notional).gt(caps.perOrder)
    )
      throw new Error("Bad journal entry");
    if (
      row.state !== "pending" &&
      (validId(row.orderId) !== row.orderId || typeof row.proof !== "string")
    )
      throw new Error("Bad ownership record");
  }
  return rows;
}

export function checkCaps(rows: Entry[], notional: string) {
  const amount = new Decimal(notional);
  if (!amount.gt(0) || amount.gt(caps.perOrder)) throw new Error("Per-order cap exceeded");
  const day = today();
  const sum = (predicate: (r: Entry) => boolean) =>
    rows.filter(predicate).reduce((total, r) => total.plus(r.notional), amount);
  if (sum((r) => r.session === session).gt(caps.session)) throw new Error("Session cap exceeded");
  if (sum((r) => r.day === day).gt(caps.daily)) throw new Error("Daily cap exceeded");
  if (rows.filter((r) => r.state !== "cancelled").length >= caps.open)
    throw new Error("Open-order cap exceeded");
}

export async function locked<T>(task: (journal: ReturnType<typeof journalActions>) => Promise<T>) {
  const dir = join(homedir(), ".drawdown-audit");
  const path = join(dir, "orders.json");
  const lock = join(dir, "lock");
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    mkdirSync(lock, { mode: 0o700 });
  } catch {
    throw new Error("Journal unavailable or locked");
  }
  try {
    let rows: Entry[];
    try {
      rows = load(path);
    } catch {
      throw new Error("Cannot validate journal");
    }
    function save() {
      const tmp = join(dir, randomUUID());
      writeFileSync(tmp, JSON.stringify(rows), { flag: "wx", mode: 0o600, flush: true });
      renameSync(tmp, path);
      if (process.platform !== "win32") {
        const fd = openSync(dir, "r");
        try {
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
      }
    }
    return await task(journalActions(rows, save));
  } finally {
    rmdirSync(lock);
  }
}

function journalActions(rows: Entry[], save: () => void) {
  return {
    reserve(venue: Venue, symbol: string, notional: string) {
      checkCaps(rows, notional);
      const row: Entry = { venue, symbol, notional, session, day: today(), state: "pending" };
      rows.push(row);
      save();
      return (orderId: string, key: string) => {
        row.orderId = validId(orderId);
        row.proof = proof(row, key);
        row.state = "open";
        save();
      };
    },
    owned(venue: Venue, orderId: string, key?: string) {
      const matches = rows.filter(
        (r) =>
          r.venue === venue &&
          r.orderId === orderId &&
          r.state === "open" &&
          (key === undefined || r.proof === proof(r, key)),
      );
      if (matches.length !== 1) throw new Error("No unique owned open order");
      const row = matches[0];
      return {
        symbol: row.symbol,
        close() {
          row.state = "cancelled";
          save();
        },
      };
    },
  };
}
