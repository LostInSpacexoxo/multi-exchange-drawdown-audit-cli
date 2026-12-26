import assert from "node:assert/strict";
import test from "node:test";
import nock from "nock";
import {
  audit,
  calculateMetrics,
  divergence,
  fetchCandles,
  type Timeframe,
  type Venue,
  venues,
} from "../src/index.js";
import { hyperMetadata } from "./mock.js";

nock.disableNetConnect();
test.afterEach(() => nock.cleanAll());
const now = Date.UTC(2026, 0, 1);
function mock(venue: Venue, tf: Timeframe) {
  const step = tf === "1h" ? 3600000 : tf === "4h" || venue === "htx" ? 14400000 : 86400000;
  const count = tf === "1d" && venue === "htx" ? 12 : 2;
  const rows = Array.from({ length: count + 1 }, (_, i) => {
    const t = now - i * step;
    const s = t / 1000;
    switch (venue) {
      case "kucoin":
        return [s, "10", "11", "12", "9", "3", "30"];
      case "gateio":
        return [s, "30", "11", "12", "9", "10", "3", true];
      case "kraken":
        return [s, "10", "12", "9", "11", "10", "3", 2];
      case "htx":
        return { id: s, open: 10, high: 12, low: 9, close: 11, amount: 3 };
      case "hyperliquid":
        return { t, o: "10", h: "12", l: "9", c: "11", v: "3" };
      case "coinbase":
        return { start: String(s), open: "10", high: "12", low: "9", close: "11", volume: "3" };
      default:
        return [String(t), "10", "12", "9", "11", "3", "30", "30", "1"];
    }
  });
  const responses = {
    gateio: rows,
    kucoin: { code: "200000", data: rows },
    kraken: { error: [], result: { XXBTZUSD: rows, last: 0 } },
    htx: { status: "ok", data: rows },
    hyperliquid: rows,
    coinbase: { candles: rows },
    binance: rows,
    bybit: { retCode: 0, result: { list: rows } },
    okx: { msg: "", code: "0", data: rows },
    bitget: { code: "00000", data: rows },
  };
  if (venue === "hyperliquid") hyperMetadata();
  const scope =
    venue === "hyperliquid" ? nock("https://api.hyperliquid.xyz") : nock(/https:\/\/.+/);
  return (
    venue === "hyperliquid"
      ? scope.post("/info", (body) => body.type === "candleSnapshot")
      : scope.get(/.*/)
  ).reply(200, responses[venue]);
}
for (const venue of venues)
  test(`${venue} normalizes closed candles through real client`, async () => {
    for (const timeframe of ["1h", "4h", "1d"] as const) {
      const scope = mock(venue, timeframe);
      const rows = await fetchCandles(venue, { lookback: 2, timeframe }, now);
      scope.done();
      assert.equal(rows.length, 2);
      assert.deepEqual(rows[0], {
        time: now - 2 * (now - rows[1].time),
        open: 10,
        high: 12,
        low: 9,
        close: 11,
        volume: venue === "htx" && timeframe === "1d" ? 18 : 3,
      });
    }
  });
test("aligned deterministic audit and basis point spreads", async () => {
  const data = await audit({ fixture: true });
  assert.deepEqual(data, await audit({ fixture: true }));
  assert.equal(data.length, 10);
  assert.equal(data[0].curve.length, 180);
  const rows = await fetchCandles("gateio", { fixture: true, lookback: 2 });
  const [a, b] = rows.map((c) => ({ ...c, open: 100, close: 100, low: 100 }));
  const diff = divergence([
    [a, b],
    [a, { ...b, close: 90, low: 85 }],
  ]);
  assert.deepEqual(diff, { wickDivergenceBps: 500, drawdownDivergenceBps: 1000 });
  assert.throws(() =>
    divergence([
      [a, b],
      [b, a],
    ]),
  );
  await assert.rejects(fetchCandles("okx", { fixture: true, lookback: 1 }));
  mock("binance", "1h");
  await assert.rejects(fetchCandles("binance", { lookback: 3 }, now), /incomplete/);
});
test("sliding windows expire old peaks and recompute spreads at each timestamp", async () => {
  const selected = ["gateio", "binance"] as const;
  const options = { fixture: true, lookback: 24, venues: selected, window: 5 };
  const result = await audit(options);
  const series = await Promise.all(selected.map((v) => fetchCandles(v, options)));
  for (const [i, row] of result[0].rolling.entries()) {
    const slice = series.map((rows) => rows.slice(i, i + 5));
    assert.equal(row.bars, 5);
    assert.equal(row.lastClose, slice[0][4].close);
    assert.equal(row.maxDrawdownPct, calculateMetrics(slice[0].map((r) => r.close)).maxDrawdownPct);
    assert.equal(row.drawdownDivergenceBps, divergence(slice).drawdownDivergenceBps);
  }
  assert.equal(result[0].rolling.length, 20);
  assert.deepEqual(result[0].rolling.at(-1), result[0].summary);
  await assert.rejects(audit({ ...options, window: 25 }), /window/);
});
