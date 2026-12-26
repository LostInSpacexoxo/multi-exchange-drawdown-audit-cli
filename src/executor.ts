import { locked } from "./journal.js";
import { fetchCandles, type MarketOptions, type Venue, venues } from "./market.js";
import { plan, type RiskOptions } from "./planner.js";
import { credentials, revoke, submit, validId } from "./signed.js";

export interface ExecutionOptions extends MarketOptions, RiskOptions {
  live?: boolean;
  market?: boolean;
}
function owner(c: ReturnType<typeof credentials>) {
  return JSON.stringify([c.apiKey, c.apiSecret, c.privateKey, c.account]);
}
export async function execute(options: ExecutionOptions) {
  const config = { ...options };
  const { venue, live, fixture, market } = config;
  if (!venues.includes(venue)) throw new Error("Unknown venue");
  if (fixture && (live || market)) throw new Error("Fixture cannot use live data or trading");
  const auth = live === true ? credentials(venue) : undefined;
  const offline = !auth && !market;
  const candles = await fetchCandles(venue, { ...config, fixture: offline });
  const order = plan(
    candles.map((r) => r.close),
    config,
    auth?.account,
  );
  if (!auth) return { dryRun: true as const, fixture: offline, ...order };
  return locked(async (journal) => {
    const confirm = journal.reserve(venue, order.symbol, order.notional);
    try {
      const orderId = await submit(order, auth);
      confirm(orderId, owner(auth));
      return {
        dryRun: false as const,
        venue,
        symbol: order.symbol,
        orderId,
        notional: order.notional,
      };
    } catch {
      throw new Error("Order unconfirmed. Capacity reserved. Reconcile before retrying.");
    }
  });
}

export async function cancel({
  venue,
  orderId,
  live,
}: {
  venue: Venue;
  orderId: string;
  live?: boolean;
}) {
  if (!venues.includes(venue)) throw new Error("Unknown venue");
  validId(orderId);
  const auth = live === true ? credentials(venue) : undefined;
  return locked(async (journal) => {
    const owned = journal.owned(venue, orderId, auth ? owner(auth) : undefined);
    if (auth) {
      try {
        if (!(await revoke(venue, owned.symbol, orderId, auth))) throw new Error();
        owned.close();
      } catch {
        throw new Error("Cancellation unconfirmed. Reconcile before retrying.");
      }
    }
    return { dryRun: !auth, venue, symbol: owned.symbol, orderId };
  });
}
