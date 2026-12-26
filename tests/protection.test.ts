import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import nock from "nock";
import { cancel, execute, plan, venues } from "../src/index.js";
import { checkCaps, locked } from "../src/journal.js";

nock.disableNetConnect();
const home = mkdtempSync(join(tmpdir(), "protection-"));
let journal: string;
test.beforeEach(() => {
  process.env.HOME = mkdtempSync(join(home, "case-"));
  journal = join(process.env.HOME, ".drawdown-audit", "orders.json");
});
test.after(() => rmSync(home, { recursive: true, force: true }));
const venue = "binance";
const config = { venue, live: true, lookback: 2 } as const;

const mock = () => nock(/https:\/\/.+/);
function candles() {
  const end = Math.floor(Date.now() / 3600000) * 3600000;
  mock()
    .get(/klines/)
    .reply(
      200,
      [2, 1].map((i) => [end - i * 3600000, 100, 101, 99, 100, 1]),
    );
}
test("dry templates use measured loss and volatility and never sign", async () => {
  for (const venue of venues) {
    const preview = await execute({ venue });
    assert.ok(preview.dryRun && preview.fixture);
    assert.ok(preview.payload);
  }
  const drawdown = plan([100, 80], { venue });
  assert.equal(drawdown.stopPct, 20);
  assert.ok(Number(drawdown.notional) < 5);
  const volatile = plan([100, 95, 115], { venue });
  assert.ok(volatile.stopPct > volatile.maxDrawdownPct);
  for (const notional of [NaN, -1, Infinity, 101, 0])
    assert.throws(() => plan([1, 2], { venue, notional }));
  assert.throws(() => plan([1, 2], { venue, symbol: "ETH/BTC" }));
});
test("explicit live intent and credentials required", async () => {
  delete process.env.BINANCE_API_KEY;
  await assert.rejects(execute(config), /Missing/);
  await assert.rejects(cancel({ venue, orderId: "123", live: true }), /Missing/);
  await assert.rejects(execute({ ...config, fixture: true }), /Fixture/);
  await assert.rejects(cancel({ venue, orderId: "123" }), /owned/);
  await locked(async () => {
    await assert.rejects(
      locked(async () => {}),
      /locked/,
    );
  });
});
test("caps include cancelled spend, pending orders and previous sessions", async () => {
  const row = {
    venue,
    symbol: "BTC/USDT",
    session: "older",
    day: new Date().toISOString().slice(0, 10),
    state: "cancelled",
    notional: "100",
  } as const;
  assert.throws(() => checkCaps([], "100.0001"), /Per-order/);
  assert.throws(() => checkCaps(Array(5).fill(row), "0.01"), /Daily/);
  assert.throws(
    () => checkCaps(Array(5).fill({ ...row, state: "pending", notional: "1" }), "1"),
    /Open-order/,
  );
  await locked(async (j) => {
    for (const amount of ["100", "100", "50"]) j.reserve(venue, row.symbol, amount);
    assert.throws(() => j.reserve(venue, row.symbol, "0.01"), /Session/);
  });
});
test("only matching recorded orders may be cancelled; errors retain capacity", async () => {
  process.env.BINANCE_API_KEY = randomBytes(16).toString("hex");
  const secret = randomBytes(32).toString("hex");
  process.env.BINANCE_API_SECRET = secret;

  candles();
  mock().post(/order/).reply(200, { orderId: 123 });
  const result = await execute(config);
  assert.ok(!result.dryRun && result.orderId === "123");
  const saved = readFileSync(journal, "utf8");
  assert.ok(!saved.includes(secret) && !saved.includes(process.env.BINANCE_API_KEY));
  const order = { venue, orderId: "123", live: true } as const;
  assert.ok((await cancel({ ...order, live: false })).dryRun);
  await assert.rejects(cancel({ ...order, orderId: "999" }), /owned/);
  process.env.BINANCE_API_SECRET = randomBytes(32).toString("hex");
  await assert.rejects(cancel(order), /owned/);
  process.env.BINANCE_API_SECRET = secret;
  writeFileSync(journal, saved.replace('"123"', '"999"'));
  await assert.rejects(cancel({ ...order, orderId: "999" }), /owned/);
  writeFileSync(journal, saved);
  mock().delete(/order/).reply(200, { orderId: 123, status: "NEW" });
  await assert.rejects(cancel(order), /unconfirmed/);
  mock().delete(/order/).reply(200, { orderId: 123, status: "CANCELED" });
  assert.equal((await cancel(order)).dryRun, false);
  await assert.rejects(cancel(order), /owned/);
  candles();
  mock().post(/order/).reply(500, { message: secret });
  await assert.rejects(
    execute(config),
    (e) => String(e).includes("reserved") && !String(e).includes(secret),
  );
  assert.equal(JSON.parse(readFileSync(journal, "utf8"))[1].state, "pending");
  writeFileSync(journal, "{}");
  await assert.rejects(cancel(order), /validate/);
});
