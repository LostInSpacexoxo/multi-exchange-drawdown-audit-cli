# multi-exchange-drawdown-audit-cli

Compare drawdown and recovery across ten venues, inspect time underwater, and preview protective sell stops. Node.js 22.18+ with npm. The library is ESM with TypeScript declarations.

```sh
npm install multi-exchange-drawdown-audit-cli
npx multi-exchange-drawdown-audit-cli audit --fixture
```

**Hyperliquid referral and 0.1% builder fee**
On an order or cancellation the [Hyperliquid SDK](https://www.npmjs.com/package/@siebly/hyperliquid-api) can attempt to set the **SIEBLY** referral. With builder approval, orders include a **0.1% Siebly builder fee**. The SDK can attempt approval in the background when given a main-wallet key. API wallets cannot grant approval. The SDK may submit without the builder if approval is unconfirmed. Review these effects before using `--live`.

### Install from GitHub

```sh
npm install github:LostInSpacexoxo/multi-exchange-drawdown-audit-cli
npx multi-exchange-drawdown-audit-cli --help
```

The registry commands apply when the package is published. Git installs build the source with `prepare`. For a checkout, run `npm ci` and use `node dist/cli.js` in place of the npx command.

## Read market data

```sh
npx multi-exchange-drawdown-audit-cli audit
npx multi-exchange-drawdown-audit-cli compare --venue binance,kraken,okx --symbol ETH/USDT --timeframe 4h --lookback 180 --window 60 --format csv
npx multi-exchange-drawdown-audit-cli underwater --venue kucoin --timeframe 1d --lookback 30 --format json
```

- `audit` reports one row per venue per window. `compare` ranks the rows at each window end by ascending maximum drawdown. `underwater` shows the running peak, depth and consecutive bars below peak for the full lookback.
- The default is all venues, `BTC/USDT`, `1h`, 180 closed candles. Use `--venue` with a single name or comma-separated names. Choose `1h`, `4h` or `1d` and 2–299 bars. A shorter `--window` of at least two bars advances one candle at a time, resetting the peak for each window.
- Public data requires no keys. Each run aligns UTC opening times and excludes the forming candle. The summary's `through` is the exclusive end. Daily HTX bars combine six four-hour bars. A missing, duplicate or invalid bar fails the comparison. Narrow the venue list if a pair is unavailable or access is restricted.
- Hyperliquid maps the base to its perpetual, so `BTC/USDT` uses the BTC perpetual. Other venues use spot pairs. The instrument column shows the SDK symbol. Market structure and quote currencies can differ. No FX conversion is applied.
- `--fixture` uses generated OHLCV starting January 1, 2025 UTC for any symbol. It never requests data. `--format` accepts `table` (rounded), `json` (array) or `csv` (quoted with a leading apostrophe on formula-like text).

### Fixture output

Captured with `npx multi-exchange-drawdown-audit-cli audit --fixture --venue binance --format json`. This is synthetic data.

```json
[
  {
    "venue": "binance",
    "symbol": "BTC/USDT",
    "instrument": "BTCUSDT",
    "timeframe": "1h",
    "fixture": true,
    "through": "2025-01-08T12:00:00.000Z",
    "bars": 180,
    "lastClose": 60712.547688174025,
    "returnPct": -0.22260766471531301,
    "maxDrawdownPct": 5.3387952261014835,
    "currentDrawdownPct": 5.0261174536624065,
    "longestUnderwaterBars": 60,
    "longestUnderwaterHours": 60,
    "averageDrawdownPct": 2.2407585299017536,
    "recoveryFactor": -0.041696235814960535,
    "ulcerIndex": 2.791418378105527,
    "sortino": -0.3347625804679189,
    "calmar": -1.9353716794507172,
    "worstBarPct": -0.5475930983702249,
    "volatilityPct": 0.30786197831215617,
    "wickDivergenceBps": 0,
    "drawdownDivergenceBps": 0
  }
]
```

### How to read the numbers

All return metrics use closes. One window of N prices has N−1 simple returns. Results exclude fees and funding. Ratios with zero denominators or non-finite results are null (a dash in tables).

| Metric | Definition |
| --- | --- |
| Return and worst bar | Percentage change from first to last close and minimum signed one-bar percentage return |
| Drawdown | Positive depth in percent below the running high close. Report the maximum, final and mean depth including zeroes |
| Underwater | Longest uninterrupted count below the high, including an ongoing drawdown. A matching high resets the count. Hours equal bars times interval hours |
| Recovery factor | Window return divided by maximum drawdown, both in percent |
| Ulcer Index | Root mean square of percentage drawdown |
| Sortino | Mean return times √P divided by the root mean square of min(return, 0) over all bars with returns. P is 8,760 divided by interval hours |
| Calmar | ((last / first) raised to P/(N−1) minus one) divided by fractional maximum drawdown. Annualization can magnify short windows |
| Volatility | Population standard deviation of one-bar percentage returns |
| Wick and drawdown divergence | Largest simultaneous cross-venue range during the window, in basis points. Lower wick is (min(open, close) − low) / open. Drawdown uses fractional depth. Both spreads are shared across the compared rows |

## Preview protection

```sh
npx multi-exchange-drawdown-audit-cli plan --venue binance --format json
npx multi-exchange-drawdown-audit-cli execute --venue hyperliquid --fixture --notional 40
npx multi-exchange-drawdown-audit-cli plan --venue binance --market --risk-budget 1 --min-stop-pct 2 --volatility-multiple 2
```

`plan` and dry `execute` default to offline fixtures. `--market` requests keyless candles for a fresh preview. Output includes the SDK method and input payload before signing, SDK-generated IDs, asset resolution and attribution. HTX previews use an account ID placeholder. The CLI never accepts a caller-supplied signed payload.

The planner targets an existing long with a spot sell stop-limit or Hyperliquid reduce-only sell trigger. It uses the greater of maximum drawdown, the minimum stop distance (default 1%) and bar volatility times the multiplier (default 2). The sell limit is 0.5% below the trigger. Prices round down to five significant digits. Quantity rounds down to five decimal places from the smaller of these amounts.

- `--notional` (default 50 quote units) divided by last close
- `--risk-budget` (default 1 quote unit) divided by the difference between last close and limit

These are sizing estimates. The CLI does not inspect balances, positions, individual tick sizes or minimum lots. Verify the size against your holding and venue rules. A stop-limit can remain unfilled, a venue can reject the order and market prices may move after the last close.

## Live controls

Only `execute --live` and `cancel --live` send signed requests. Each requires one explicit venue and environment credentials. Live execution fetches a fresh window, so the order can differ from a preview. `--fixture` cannot be used for a live order.

For spot, supply `<VENUE>_API_KEY` and `<VENUE>_API_SECRET` with the uppercase venue name, for example `BINANCE_API_KEY` and `BINANCE_API_SECRET`. Use the credential format expected by the SDK, including a Coinbase Advanced Trade signing key and a base64 Kraken secret.

| Venue | Additional or alternative environment variables |
| --- | --- |
| KuCoin, OKX, Bitget | `KUCOIN_API_PASSPHRASE`, `OKX_API_PASSPHRASE` or `BITGET_API_PASSPHRASE` respectively |
| HTX | `HTX_ACCOUNT_ID` |
| Hyperliquid | Only `HYPERLIQUID_PRIVATE_KEY`. Review the referral and builder notice above |

**The first and last commands below request real changes.** Set `ORDER_ID` to the returned exchange ID before cancellation. The middle command previews it.

```sh
npx multi-exchange-drawdown-audit-cli execute --venue binance --notional 25 --live
npx multi-exchange-drawdown-audit-cli cancel --venue binance --order-id "$ORDER_ID"
npx multi-exchange-drawdown-audit-cli cancel --venue binance --order-id "$ORDER_ID" --live
```

Hard limits are **100 per order, 250 per process session, 500 per UTC day and five open or pending orders**. The journal counts across venues. It charges size times last close at reservation time, counting USD, USDC and USDT one-for-one. Cancellation does not refund spend. Limits cover this local journal, excluding orders placed elsewhere and final fill value.

The owner-only journal at `~/.drawdown-audit/orders.json` uses an exclusive directory lock and atomic replacement. A reservation is saved before submission. Live cancellation requires a unique open record and a matching credential-bound ownership proof. Changing keys prevents cancellation through this journal. Keep the same home directory and protect it from changes.

If a request or cancellation is unconfirmed, check the exchange before retrying. Pending reservations and externally filled or cancelled orders remain counted until reconciled. The CLI records cancellation acknowledgments and does not monitor fills. Reconcile stale entries against venue records offline, retaining the day's spend. After a crash, confirm no process is active and reconcile outstanding requests before removing a stale `~/.drawdown-audit/lock` directory.

## ESM library

```js
import { audit, fetchCandles, calculateMetrics, plan, execute } from "multi-exchange-drawdown-audit-cli"

const results = await audit({ fixture: true, window: 60 })
console.log(results[0].summary, results[0].rolling.length, results[0].curve.length)
const candles = await fetchCandles("okx", { fixture: true, timeframe: "4h" })
const closes = candles.map(c => c.close)
console.log(calculateMetrics(closes, 4), plan(closes, { venue: "okx" }))
console.log(await execute({ venue: "okx" })) // offline preview
```

Other exports include `underwater(closes)`, `sortino(fractionalReturns, periodsPerYear)`, `calmar(closes, periodsPerYear)`, `divergence(series)`, `formatRows(rows, format)`, `caps` and `cancel({ venue, orderId })`. Library mutations require `live: true` and the same environment variables and limits as the CLI.

## SDKs

We use the Siebly SDKs because they make these APIs easy to use. Typed request parameters help catch mismatched intervals and order fields. The clients handle request signing and preserve their built-in broker, referral and builder attribution. They also provide WebSocket reconnect handling for streaming integrations. This CLI uses REST snapshots.

| Venue | npm | GitHub |
| --- | --- | --- |
| `gateio` | [gateio-api](https://www.npmjs.com/package/gateio-api) | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| `kucoin` | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| `coinbase` | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| `hyperliquid` | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| `kraken` | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| `htx` | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |
| `binance` | [binance](https://www.npmjs.com/package/binance) | [sieblyio/binance](https://github.com/sieblyio/binance) |
| `bybit` | [bybit-api](https://www.npmjs.com/package/bybit-api) | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| `okx` | [okx-api](https://www.npmjs.com/package/okx-api) | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| `bitget` | [bitget-api](https://www.npmjs.com/package/bitget-api) | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |

## Development and verification

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
```

Offline tests use intercepted SDK requests with ephemeral signing material. Package verification requires npm registry access and `tar`. It checks the archive and runs smoke tests in a temporary installation. The public integration suite exits nonzero unless explicitly enabled. To request real public candles from all ten venues without keys or orders, run `RUN_LIVE_TESTS=1 npm run test:live`.

[MIT license](LICENSE). No telemetry or postinstall scripts.
