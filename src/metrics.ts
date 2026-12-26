function validate(values: readonly number[], minimum: number, positive = false) {
  if (values.length < minimum || values.some((x) => !Number.isFinite(x) || (positive && x <= 0)))
    throw new Error("Invalid or insufficient observations");
}
function ratio(x: number, y: number) {
  return y && Number.isFinite(x / y) ? x / y : null;
}
function mean(x: number[] | readonly number[]) {
  return x.reduce((s, n) => s + n, 0) / x.length;
}

export function underwater(closes: readonly number[]) {
  validate(closes, 2, true);
  let peak = 0,
    bars = 0;
  return closes.map((close) => {
    peak = Math.max(peak, close);
    bars = close === peak ? 0 : bars + 1;
    return { close, peak, drawdownPct: (100 * (peak - close)) / peak, bars };
  });
}

/** Simple fractional returns, zero target, population downside deviation. */
export function sortino(returns: readonly number[], periodsPerYear: number) {
  validate(returns, 1);
  validate([periodsPerYear], 1, true);
  return ratio(
    mean(returns) * Math.sqrt(periodsPerYear),
    Math.sqrt(mean(returns.map((r) => Math.min(0, r) ** 2))),
  );
}

export function calmar(closes: readonly number[], periodsPerYear: number) {
  validate([periodsPerYear], 1, true);
  const max = Math.max(...underwater(closes).map((p) => p.drawdownPct));
  const annual = Math.expm1(
    (Math.log(closes[closes.length - 1] / closes[0]) * periodsPerYear) / (closes.length - 1),
  );
  return ratio(annual, max / 100);
}

export function calculateMetrics(closes: readonly number[], hoursPerBar = 1) {
  const points = underwater(closes);
  const returns = closes.slice(1).map((c, i) => c / closes[i] - 1);
  const periods = (365 * 24) / hoursPerBar;
  const dd = points.map((p) => p.drawdownPct);
  const maxDrawdownPct = Math.max(...dd);
  const longestUnderwaterBars = Math.max(...points.map((p) => p.bars));
  const returnPct = 100 * (closes[closes.length - 1] / closes[0] - 1);
  const avg = mean(returns);
  return {
    returnPct,
    maxDrawdownPct,
    currentDrawdownPct: dd[dd.length - 1],
    longestUnderwaterBars,
    longestUnderwaterHours: longestUnderwaterBars * hoursPerBar,
    averageDrawdownPct: mean(dd),
    recoveryFactor: ratio(returnPct, maxDrawdownPct),
    ulcerIndex: Math.sqrt(mean(dd.map((x) => x * x))),
    sortino: sortino(returns, periods),
    calmar: calmar(closes, periods),
    worstBarPct: 100 * Math.min(...returns),
    volatilityPct: 100 * Math.sqrt(mean(returns.map((r) => (r - avg) ** 2))),
  };
}
