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
export interface AuditOptions extends MarketOptions {
  venues?: readonly Venue[];
  window?: number;
}
export async function audit(options: AuditOptions = {}) {
  const {
    venues: selected = venues,
    symbol = "BTC/USDT",
    timeframe = "1h",
    fixture = false,
  } = options;
  if (!selected.length || selected.length !== new Set(selected).size)
    throw new Error("Select distinct venues");
  const { lookback = 180, window = lookback } = options;
  if (!Number.isInteger(window) || window < 2 || window > lookback)
    throw new Error("Expected window between 2 and lookback");
  const now = Date.now();
  const series = await Promise.all(selected.map((v) => fetchCandles(v, options, now)));
  const windows = Array.from({ length: lookback - window + 1 }, (_, start) => {
    const end = start + window;
    const through = new Date(series[0][end - 1].time + hours[timeframe] * 3600000).toISOString();
    return {
      start,
      end,
      through,
      spreads: divergence(series.map((rows) => rows.slice(start, end))),
    };
  });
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
    const rolling = windows.map(({ start, end, through, spreads }) => ({
      ...labels,
      through,
      bars: window,
      lastClose: closes[end - 1],
      ...calculateMetrics(closes.slice(start, end), hours[timeframe]),
      ...spreads,
    }));
    return { summary: rolling[rolling.length - 1], rolling, curve };
  });
}
