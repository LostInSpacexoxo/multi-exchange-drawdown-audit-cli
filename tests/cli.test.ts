import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { formatRows } from "../src/index.js";

const home = mkdtempSync(join(tmpdir(), "audit-cli-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
function run(...args: string[]) {
  return spawnSync(process.execPath, ["dist/cli.js", ...args], {
    env: { HOME: home },
    encoding: "utf8",
    timeout: 15000,
  });
}
function output(...args: string[]) {
  const r = run(...args);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}
test("table aligns columns; csv escapes headers, control prefixes, commas and quotes", () => {
  const table = formatRows(
    [
      { symbol: "BTC", size: 1 },
      { symbol: "ETHUSDT", size: 22 },
    ],
    "table",
  ).split("\n");
  assert.equal(table[0].indexOf("size"), table[1].indexOf("1"));
  assert.equal(table[1].indexOf("1"), table[2].indexOf("22"));
  const csv = formatRows([{ "=cmd": "  +x", x: '"a,b"', n: -1 }], "csv");
  assert.equal(csv, '"\'=cmd","x","n"\r\n"\'  +x","""a,b""","-1"');
  for (const v of ["=1", "+1", "-1", "@test", "\tCMD", "\rCMD", " \n=CMD", "＝1"])
    assert.ok(formatRows([{ v }], "csv").includes(`"'${v}`));
});
test("all venues by default and ranked comparison", () => {
  const rows = JSON.parse(output("audit", "--fixture", "--format", "json"));
  assert.equal(rows.length, 10);
  assert.equal(rows[0].bars, 180);
  assert.equal(rows[0].symbol, "BTC/USDT");
  const compared = JSON.parse(output("compare", "--fixture", "--format", "json"));
  assert.deepEqual(
    compared,
    rows.sort(
      (a: { maxDrawdownPct: number }, b: { maxDrawdownPct: number }) =>
        a.maxDrawdownPct - b.maxDrawdownPct,
    ),
  );
});
test("underwater reports and offline plan", () => {
  const curve = output(
    "underwater",
    "--fixture",
    "--venue",
    "htx",
    "--lookback",
    "3",
    "--timeframe",
    "4h",
    "--format",
    "csv",
  );
  assert.equal(curve.trim().split("\n").length, 4);
  assert.match(curve, /underwaterHours/);
  const preview = output("plan", "--venue", "hyperliquid", "--format", "json");
  assert.equal(JSON.parse(preview)[0].payload.orders[0].r, true);
  assert.equal(preview, output("execute", "--venue", "hyperliquid", "--format", "json"));
});
test("reject invalid and unowned operations; live notice precedes credential checks", () => {
  const r = run("execute", "--venue", "binance", "--live");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /referral SIEBLY.*0\.1%[^\n]*\nMissing BINANCE_API_KEY/);
  assert.match(run("cancel", "--venue", "gateio", "--order-id", "42").stderr, /owned/);
  assert.match(run("execute", "--live", "--fixture", "--venue", "kraken").stderr, /Fixture/);
  assert.notEqual(run("plan", "--venue", "binance", "--live").status, 0);
  assert.notEqual(run("compare", "--fixture", "--lookback", "1").status, 0);
});
