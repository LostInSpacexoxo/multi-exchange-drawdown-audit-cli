export type Format = "table" | "json" | "csv";
type Row = Record<string, unknown>;
const short: Record<string, string> = {
  instrument: "market",
  timeframe: "tf",
  lastClose: "last",
  returnPct: "ret%",
  maxDrawdownPct: "maxDD%",
  currentDrawdownPct: "nowDD%",
  longestUnderwaterBars: "UWbars",
  longestUnderwaterHours: "UWh",
  averageDrawdownPct: "avgDD%",
  recoveryFactor: "recovery",
  ulcerIndex: "ulcer",
  worstBarPct: "worst%",
  volatilityPct: "vol%",
  wickDivergenceBps: "wickBp",
  drawdownDivergenceBps: "ddBp",
  drawdownPct: "DD%",
  underwaterHours: "hours",
};
function display(value: unknown) {
  if (value == null) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
function csv(value: unknown) {
  let text = display(value);
  if (
    typeof value === "string" &&
    (/^[\s\p{C}]*[=+@\-＝＋＠－]/u.test(text) || /^[\t\r\n]/.test(text))
  )
    text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
export function formatRows(rows: Row[], format: Format) {
  if (format === "json") return JSON.stringify(rows, null, 2);
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  if (format === "csv")
    return [columns, ...rows.map((row) => columns.map((c) => row[c]))]
      .map((row) => row.map(csv).join(","))
      .join("\r\n");
  const body = rows.map((row) =>
    columns.map((c) => {
      const v = row[c];
      if (typeof v === "number" && !Number.isInteger(v)) return String(Number(v.toPrecision(6)));
      return v == null ? "—" : display(v);
    }),
  );
  const matrix = [columns.map((k) => short[k] ?? k), ...body];
  const widths = columns.map((_, i) => Math.max(...matrix.map((row) => row[i].length)));
  return matrix
    .map((row) =>
      row
        .map((v, i) => v.padEnd(widths[i]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
