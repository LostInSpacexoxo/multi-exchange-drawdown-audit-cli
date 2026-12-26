import {
  type Candle,
  fetchCandles,
  hours,
  instrument,
  type MarketOptions,
  type Venue,
  venues,
} from "./market.js";
import { calculateMetrics, underwater } from "./metrics.js";

export function divergence(series: readonly Candle[][]) {
  const first = series[0];
  if (
    !first ||
    series.some(
      (rows) => rows.length !== first.length || rows.some((r, i) => first[i].time !== r.time),
    )
  )
    throw new Error("Misaligned comparison");
  const curves = series.map((rows) => underwater(rows.map((c) => c.close)));
  const spread = (a: number[]) => Math.max(...a) - Math.min(...a);
  const maxSpread = (value: (c: Candle, j: number, i: number) => number) =>
    Math.max(...first.map((_, i) => spread(series.map((rows, j) => value(rows[i], j, i)))));
  return {
    wickDivergenceBps: 10000 * maxSpread((c) => (Math.min(c.open, c.close) - c.low) / c.open),
    drawdownDivergenceBps: 100 * maxSpread((_, j, i) => curves[j][i].drawdownPct),
  };
}
export async function audit(options: MarketOptions & { venues?: readonly Venue[] } = {}) {
  const {
    venues: selected = venues,
    symbol = "BTC/USDT",
    timeframe = "1h",
    fixture = false,
  } = options;
  if (!selected.length || selected.length !== new Set(selected).size)
    throw new Error("Select distinct venues");
  const now = Date.now();
  const series = await Promise.all(selected.map((v) => fetchCandles(v, options, now)));
  const spreads = divergence(series);
  return series.map((candles, i) => {
    const venue = selected[i];
    const labels = { venue, symbol, instrument: instrument(venue, symbol), timeframe, fixture };
    const closes = candles.map((c) => c.close);
    const curve = underwater(closes).map((point, i) => ({
      ...labels,
      time: new Date(candles[i].time).toISOString(),
      ...point,
      underwaterHours: point.bars * hours[timeframe],
    }));
    return {
      summary: {
        ...labels,
        bars: closes.length,
        lastClose: closes[closes.length - 1],
        ...calculateMetrics(closes, hours[timeframe]),
        ...spreads,
      },
      curve,
    };
  });
}
