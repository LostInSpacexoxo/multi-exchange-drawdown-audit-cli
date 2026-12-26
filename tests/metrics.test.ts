import assert from "node:assert/strict";
import test from "node:test";
import { calculateMetrics, calmar, sortino, underwater } from "../src/metrics.js";

const near = (x: number | null, y: number) => assert.ok(x !== null && Math.abs(x - y) < 1e-8);
test("peak resets on equality and ongoing drawdowns count", () => {
  const closes = [100, 80, 90, 100, 120, 90, 108];
  const m = calculateMetrics(closes, 4);
  near(m.returnPct, 8);
  near(m.currentDrawdownPct, 10);
  near(m.maxDrawdownPct, 25);
  near(m.averageDrawdownPct, 65 / 7);
  near(m.ulcerIndex, Math.sqrt(1225 / 7));
  near(m.recoveryFactor, 0.32);
  near(m.worstBarPct, -25);
  assert.equal(m.longestUnderwaterHours, 8);
  assert.equal(m.longestUnderwaterBars, 2);
  assert.deepEqual(
    underwater(closes).map((x) => x.bars),
    [0, 1, 2, 0, 0, 1, 2],
  );
});
test("annualized zero-target Sortino and compounded Calmar", () => {
  near(sortino([-0.1, 0.2], 2), 1);
  near(calmar([100, 90, 108], 2), 0.8);
  near(calmar([100, 90, 108], 4), 1.664);
  const m = calculateMetrics([100, 100, 100]);
  for (const v of [m.calmar, m.sortino, m.recoveryFactor, calculateMetrics([1, 2]).calmar])
    assert.equal(v, null);
  assert.equal(m.longestUnderwaterBars, 0);
});
test("bad samples fail closed", () => {
  for (const a of [[], [1], [1, 0], [1, NaN], [Infinity, 1], [-1, 1]])
    assert.throws(() => calculateMetrics(a));
});
