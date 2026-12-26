import { Decimal } from "decimal.js";
import { instrument, type Venue } from "./market.js";
import { calculateMetrics } from "./metrics.js";

export const caps = Object.freeze({ perOrder: 100, session: 250, daily: 500, open: 5 });
export const notice =
  "Hyperliquid SDK may set referral SIEBLY and attempt builder approval with a main wallet. Approved orders include a 0.1% Siebly builder fee.";

export interface RiskOptions {
  venue: Venue;
  symbol?: string;
  notional?: number;
  riskBudget?: number;
  minStopPct?: number;
  volatilityMultiple?: number;
}
function payload(
  venue: Venue,
  id: string,
  size: string,
  stop: string,
  limit: string,
  account: string,
) {
  switch (venue) {
    case "gateio":
      return {
        venue,
        method: "submitSpotPriceTriggerOrder",
        payload: {
          market: id,
          trigger: { price: stop, rule: "<=" },
          put: {
            account: "normal",
            side: "sell",
            type: "limit",
            amount: size,
            price: limit,
            time_in_force: "gtc",
          },
        },
      } as const;
    case "kucoin":
      return {
        venue,
        method: "submitStopOrder",
        payload: {
          symbol: id,
          side: "sell",
          type: "limit",
          stop: "loss",
          stopPrice: stop,
          size,
          price: limit,
        },
      } as const;
    case "coinbase":
      return {
        venue,
        method: "submitOrder",
        payload: {
          product_id: id,
          side: "SELL",
          order_configuration: {
            stop_limit_stop_limit_gtc: {
              base_size: size,
              stop_price: stop,
              limit_price: limit,
              stop_direction: "STOP_DIRECTION_STOP_DOWN",
            },
          },
        },
      } as const;
    case "hyperliquid":
      return {
        venue,
        method: "submitOrder" as const,
        payload: {
          orders: [
            {
              a: id,
              b: false,
              p: limit,
              s: size,
              r: true,
              t: { trigger: { isMarket: false, tpsl: "sl" as const, triggerPx: stop } },
            },
          ],
        },
      };
    case "kraken":
      return {
        venue,
        method: "submitOrder",
        payload: {
          pair: id,
          type: "sell",
          ordertype: "stop-loss-limit",
          price: stop,
          price2: limit,
          volume: size,
        },
      } as const;
    case "htx":
      return {
        venue,
        method: "submitOrder",
        payload: {
          symbol: id,
          "account-id": account,
          type: "sell-stop-limit",
          "stop-price": stop,
          operator: "lte",
          price: limit,
          amount: size,
        },
      } as const;
    case "binance":
      return {
        venue,
        method: "submitNewOrder",
        payload: {
          symbol: id,
          side: "SELL",
          type: "STOP_LOSS_LIMIT",
          quantity: size,
          stopPrice: stop,
          price: limit,
          timeInForce: "GTC",
        },
      } as const;
    case "bybit":
      return {
        venue,
        method: "submitOrder",
        payload: {
          category: "spot",
          symbol: id,
          side: "Sell",
          orderType: "Limit",
          orderFilter: "StopOrder",
          triggerPrice: stop,
          qty: size,
          price: limit,
        },
      } as const;
    case "okx":
      return {
        venue,
        method: "placeAlgoOrder",
        payload: {
          instId: id,
          tdMode: "cash",
          side: "sell",
          ordType: "conditional",
          sz: size,
          slTriggerPx: stop,
          slOrdPx: limit,
        },
      } as const;
    case "bitget":
      return {
        venue,
        method: "spotSubmitPlanOrder",
        payload: {
          symbol: id,
          side: "sell",
          orderType: "limit",
          triggerPrice: stop,
          executePrice: limit,
          triggerType: "fill_price",
          planType: "amount",
          size,
        },
      } as const;
  }
}
export function plan(
  closes: readonly number[],
  {
    venue,
    symbol = "BTC/USDT",
    notional = 50,
    riskBudget = 1,
    minStopPct = 1,
    volatilityMultiple = 2,
  }: RiskOptions,
  account = "<HTX_ACCOUNT_ID>",
) {
  const id = instrument(venue, symbol);
  if (!/\/(USD|USDC|USDT)$/.test(symbol))
    throw new Error("Protection requires USD, USDC or USDT quote");
  if (
    ![notional, riskBudget, minStopPct, volatilityMultiple].every(
      (v) => Number.isFinite(v) && v > 0,
    ) ||
    notional > caps.perOrder
  )
    throw new Error("Invalid risk inputs or per-order cap exceeded");
  const { maxDrawdownPct, volatilityPct } = calculateMetrics(closes);
  const stopPct = Math.max(minStopPct, maxDrawdownPct, volatilityPct * volatilityMultiple);
  if (!(stopPct < 100)) throw new Error("Stop distance too large");
  const reference = new Decimal(closes[closes.length - 1]);
  const price = (x: Decimal) => x.toSignificantDigits(5, Decimal.ROUND_DOWN);
  const trigger = price(reference.mul(new Decimal(1).minus(new Decimal(stopPct).div(100))));
  const limit = price(trigger.mul("0.995"));
  const quantity = Decimal.min(
    new Decimal(notional).div(reference),
    new Decimal(riskBudget).div(reference.minus(limit)),
  ).toDecimalPlaces(5, Decimal.ROUND_DOWN);
  if (!quantity.gt(0) || !limit.gt(0) || !trigger.lt(reference) || !limit.lt(trigger))
    throw new Error("Protection below supported precision");
  const size = quantity.toFixed();
  return {
    ...payload(venue, id, size, trigger.toFixed(), limit.toFixed(), account),
    symbol,
    reference: reference.toFixed(),
    size,
    notional: quantity.mul(reference).toFixed(),
    maxDrawdownPct,
    volatilityPct,
    stopPct,
  };
}
export type Plan = ReturnType<typeof plan>;
