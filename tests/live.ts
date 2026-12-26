import assert from "node:assert/strict";
import { calculateMetrics, fetchCandles, venues } from "../src/index.js";

if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error("Public market checks require RUN_LIVE_TESTS=1");
  process.exit(1);
}
await Promise.all(
  venues.map(async (venue) => {
    try {
      const rows = await fetchCandles(venue);
      assert.equal(rows.length, 180);
      const metrics = calculateMetrics(rows.map((r) => r.close));
      assert.ok(metrics.maxDrawdownPct >= 0 && metrics.maxDrawdownPct < 100);
      console.log(venue, metrics.maxDrawdownPct);
    } catch {
      console.error(venue, "public audit failed");
      process.exitCode = 1;
    }
  }),
);
