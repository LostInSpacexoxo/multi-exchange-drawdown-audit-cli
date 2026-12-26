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
import { instrument, type Venue } from "./market.js";
import type { Plan } from "./planner.js";

export function credentials(venue: Venue) {
  const requireEnv = (suffix: string) => {
    const name = `${venue.toUpperCase()}_${suffix}`;
    const v = process.env[name]?.trim();
    if (!v) throw new Error(`Missing ${name}`);
    return v;
  };
  if (venue === "hyperliquid") return { privateKey: requireEnv("PRIVATE_KEY") };
  const pass = ["kucoin", "okx", "bitget"].includes(venue)
    ? requireEnv("API_PASSPHRASE")
    : undefined;
  return {
    apiKey: requireEnv("API_KEY"),
    apiSecret: requireEnv("API_SECRET"),
    apiPass: pass,
    apiPassphrase: pass,
    account: venue === "htx" ? requireEnv("ACCOUNT_ID") : undefined,
  };
}
type Credentials = ReturnType<typeof credentials>;
function binance(c: Credentials) {
  return new Binance({ api_key: c.apiKey, api_secret: c.apiSecret });
}
function bybit(c: Credentials) {
  return new Bybit({ key: c.apiKey, secret: c.apiSecret });
}
function numeric(id: string) {
  const n = Number(id);
  if (!Number.isSafeInteger(n) || String(n) !== id || n <= 0) throw new Error("Unsafe order ID");
  return n;
}
export function validId(id: unknown): string {
  if (typeof id === "number") numeric(String(id));
  else if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(id))
    throw new Error("Invalid order ID");
  return String(id);
}

export async function submit(order: Plan, c: Credentials) {
  switch (order.venue) {
    case "gateio":
      return validId((await new Gate(c).submitSpotPriceTriggerOrder(order.payload)).id);
    case "kucoin": {
      const r = await new Kucoin(c).submitStopOrder(order.payload);
      return validId(r.code === "200000" && r.data.orderId);
    }
    case "coinbase": {
      const r = await new Coinbase(c).submitOrder(order.payload);
      return validId(r.success && r.success_response?.order_id);
    }
    case "hyperliquid": {
      const r = await new Hyperliquid(c).submitOrder(order.payload);
      if (r.status === "ok") {
        const s = r.response.data.statuses[0];
        if ("resting" in s) return validId(s.resting.oid);
      }
      throw new Error("No resting order");
    }
    case "kraken": {
      const r = await new Kraken(c).submitOrder(order.payload);
      return validId(!r.error.length && r.result.txid[0]);
    }
    case "htx": {
      const r = await new HTX(c).submitOrder(order.payload);
      return validId(r.status === "ok" && r.data);
    }
    case "binance":
      return validId((await binance(c).submitNewOrder(order.payload)).orderId);
    case "bybit": {
      const r = await bybit(c).submitOrder(order.payload);
      return validId(r.retCode === 0 && r.result.orderId);
    }
    case "okx": {
      const [r] = await new Okx(c).placeAlgoOrder(order.payload);
      return validId(r.sCode === "0" && r.algoId);
    }
    case "bitget": {
      const r = await new Bitget(c).spotSubmitPlanOrder(order.payload);
      return validId(r.code === "00000" && r.data.orderId);
    }
  }
}

export async function revoke(venue: Venue, pair: string, orderId: string, c: Credentials) {
  const symbol = instrument(venue, pair);
  switch (venue) {
    case "gateio": {
      const r = await new Gate(c).cancelSpotTriggeredOrder({ order_id: orderId });
      return String(r.id) === orderId && r.status === "cancelled";
    }
    case "kucoin": {
      const r = await new Kucoin(c).cancelStopOrderById({ orderId });
      return r.code === "200000" && r.data.cancelledOrderIds.includes(orderId);
    }
    case "coinbase": {
      const r = await new Coinbase(c).cancelOrders({ order_ids: [orderId] });
      return r.results.some((x) => x.order_id === orderId && x.success);
    }
    case "hyperliquid": {
      const r = await new Hyperliquid(c).cancelOrders({
        cancels: [{ a: symbol, o: numeric(orderId) }],
      });
      return r.status === "ok" && r.response.data.statuses[0] === "success";
    }
    case "kraken": {
      const r = await new Kraken(c).cancelOrder({ txid: orderId });
      return !r.error.length && r.result.count === 1 && !r.result.pending;
    }
    case "htx": {
      const r = await new HTX(c).cancelOrderById({ orderId });
      return r.status === "ok" && r.data === orderId;
    }
    case "binance": {
      const r = await binance(c).cancelOrder({ symbol, orderId: numeric(orderId) });
      return String(r.orderId) === orderId && r.status === "CANCELED";
    }
    case "bybit": {
      const r = await bybit(c).cancelOrder({
        category: "spot",
        symbol,
        orderId,
        orderFilter: "StopOrder",
      });
      return r.retCode === 0 && r.result.orderId === orderId;
    }
    case "okx": {
      const [r] = await new Okx(c).cancelAlgoOrder([{ instId: symbol, algoId: orderId }]);
      return r.sCode === "0" && r.algoId === orderId;
    }
    case "bitget": {
      const r = await new Bitget(c).spotCancelPlanOrder({ orderId });
      return r.code === "00000" && r.data.result === "success";
    }
  }
}
