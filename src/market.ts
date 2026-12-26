import { SpotClient as HTX } from "@siebly/htx-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { MainClient as Binance } from "binance";
import { RestClientV2 as Bitget } from "bitget-api";
import { RestClientV5 as Bybit } from "bybit-api";
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api";
import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { RestClient as Okx } from "okx-api";

export const venues = [
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const;
export type Venue = (typeof venues)[number];
export const hours = { "1h": 1, "4h": 4, "1d": 24 } as const;
export type Timeframe = keyof typeof hours;
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}
export interface MarketOptions {
  symbol?: string;
  timeframe?: Timeframe;
  lookback?: number;
  fixture?: boolean;
}

export function instrument(venue: Venue, symbol: string) {
  if (!venues.includes(venue) || !/^[A-Z0-9]{2,15}\/[A-Z0-9]{2,10}$/.test(symbol))
    throw new Error("Expected supported venue and BASE/QUOTE");
  const [base, quote] = symbol.split("/");
  switch (venue) {
    case "hyperliquid":
      if (!["USD", "USDT", "USDC"].includes(quote)) throw new Error("Expected USD family quote");
      return base;
    case "kraken":
      return (base === "BTC" ? "XBT" : base) + quote;
    case "htx":
      return (base + quote).toLowerCase();
    case "gateio":
      return `${base}_${quote}`;
    case "coinbase":
    case "okx":
    case "kucoin":
      return `${base}-${quote}`;
    default:
      return base + quote;
  }
}
function candle(
  time: unknown,
  open: unknown,
  high: unknown,
  low: unknown,
  close: unknown,
  volume: unknown,
): Candle {
  const values = [time, open, high, low, close, volume].map((v) =>
    typeof v === "number" || (typeof v === "string" && v.trim()) ? Number(v) : NaN,
  );
  const [t, o, h, l, c, v] = values;
  if (
    !values.every(Number.isFinite) ||
    !Number.isSafeInteger(t) ||
    t < 0 ||
    l <= 0 ||
    v < 0 ||
    l > Math.min(o, c) ||
    h < Math.max(o, c)
  )
    throw new Error("Invalid OHLCV");
  return { time: t, open: o, high: h, low: l, close: c, volume: v };
}
function standard([t, o, h, l, c, v]: readonly unknown[]) {
  return candle(t, o, h, l, c, v);
}
function utcDays(rows: Candle[]) {
  const groups = new Map<number, Candle[]>();
  for (const row of rows) {
    const key = Math.floor(row.time / 86400000) * 86400000;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return Array.from(groups, ([time, group]) => {
    group.sort((a, b) => a.time - b.time);
    if (group.length !== 6 || group.some((bar, i) => bar.time !== time + i * 14400000)) return [];
    return [
      candle(
        time,
        group[0].open,
        Math.max(...group.map((r) => r.high)),
        Math.min(...group.map((r) => r.low)),
        group[5].close,
        group.reduce((sum, r) => sum + r.volume, 0),
      ),
    ];
  }).flat();
}
interface Query {
  id: string;
  tf: Timeframe;
  limit: number;
  start: number;
  end: number;
}
const adapters: Record<Venue, (q: Query) => Promise<Candle[]>> = {
  async gateio({ id, tf, limit }) {
    const rows = await new Gate().getSpotCandles({ currency_pair: id, interval: tf, limit });
    return rows.map(([t, , c, h, l, o, v]) => candle(Number(t) * 1000, o, h, l, c, v));
  },
  async kucoin({ id, tf, start, end }) {
    const type = ({ "1h": "1hour", "4h": "4hour", "1d": "1day" } as const)[tf];
    const { data } = await new Kucoin().getKlines({
      symbol: id,
      type,
      startAt: start / 1000,
      endAt: end / 1000,
    });
    return data.map(([t, o, c, h, l, v]) => candle(Number(t) * 1000, o, h, l, c, v));
  },
  async coinbase({ id, tf, start, end, limit }) {
    const granularity = ({ "1h": "ONE_HOUR", "4h": "FOUR_HOUR", "1d": "ONE_DAY" } as const)[tf];
    const { candles } = await new Coinbase().getPublicProductCandles({
      product_id: id,
      granularity,
      start: String(start / 1000),
      end: String(end / 1000),
      limit,
    });
    return candles.map((r) =>
      candle(Number(r.start) * 1000, r.open, r.high, r.low, r.close, r.volume),
    );
  },
  async hyperliquid({ id, tf, start, end }) {
    const rows = await new Hyperliquid().getCandles({
      coin: id,
      interval: tf,
      startTime: start,
      endTime: end,
    });
    return rows.map((r) => candle(r.t, r.o, r.h, r.l, r.c, r.v));
  },
  async kraken({ id, tf, start }) {
    const interval = ({ "1h": 60, "4h": 240, "1d": 1440 } as const)[tf];
    const { result } = await new Kraken().getCandles({ pair: id, interval, since: start / 1000 });
    const rows = Object.values(result).find(Array.isArray);
    if (!rows) throw new Error("No candles");
    return rows.map(([t, o, h, l, c, , v]) => candle(t * 1000, o, h, l, c, v));
  },
  async htx({ id, tf, limit }) {
    const { data } = await new HTX().getKlines({
      symbol: id,
      period: tf === "1h" ? "60min" : "4hour",
      size: tf === "1d" ? limit * 6 : limit,
    });
    const rows = data.map((r) => candle(r.id * 1000, r.open, r.high, r.low, r.close, r.amount));
    return tf === "1d" ? utcDays(rows) : rows;
  },
  async binance({ id, tf, limit }) {
    return (await new Binance().getKlines({ symbol: id, interval: tf, limit })).map(standard);
  },
  async bybit({ id, tf, limit }) {
    const interval = ({ "1h": "60", "4h": "240", "1d": "D" } as const)[tf];
    const { result } = await new Bybit().getKline({
      category: "spot",
      symbol: id,
      interval,
      limit,
    });
    return result.list.map(standard);
  },
  async okx({ id, tf, limit }) {
    const rows = await new Okx().getCandles({
      instId: id,
      bar: tf === "1d" ? "1Dutc" : tf.toUpperCase(),
      limit: String(limit),
    });
    return rows.filter((r) => String(r[8]) === "1").map(standard);
  },
  async bitget({ id, tf, limit }) {
    const { data } = await new Bitget().getSpotCandles({
      symbol: id,
      granularity: tf === "1d" ? "1Dutc" : tf,
      limit: String(limit),
    });
    return data.map(standard);
  },
};

function synthetic(venue: Venue, count: number, step: number) {
  const k = venues.indexOf(venue);
  const price = (i: number) =>
    60000 + 1250 * Math.sin(i / 5) + 800 * Math.cos(i / 12) + 14 * i + 8 * k * Math.cos(i);
  return Array.from({ length: count }, (_, i) => {
    const o = price(i - 1),
      c = price(i);
    return candle(
      1735689600000 + i * step,
      o,
      Math.max(o, c) + 120,
      Math.min(o, c) - 100 - 2 * k,
      c,
      10 + i,
    );
  });
}

export async function fetchCandles(
  venue: Venue,
  {
    symbol = "BTC/USDT",
    timeframe: tf = "1h",
    lookback = 180,
    fixture = false,
  }: MarketOptions = {},
  now = Date.now(),
) {
  const id = instrument(venue, symbol);
  if (!Object.hasOwn(hours, tf) || !Number.isInteger(lookback) || lookback < 2 || lookback > 299)
    throw new Error("Expected 1h, 4h or 1d and 2–299 bars");
  const step = hours[tf] * 3600000;
  if (fixture) return synthetic(venue, lookback, step);
  const end = Math.floor(now / step) * step;
  const start = end - lookback * step;
  const rows = await adapters[venue]({ id, tf, limit: lookback + 1, start, end }).catch(() => {
    throw new Error(`${venue} candle request failed`);
  });
  const closed = rows
    .filter((r) => r.time >= start && r.time < end)
    .sort((a, b) => a.time - b.time);
  if (closed.length !== lookback || closed.some((r, i) => r.time !== start + i * step))
    throw new Error(`${venue} incomplete or misaligned candle window`);
  return closed;
}
