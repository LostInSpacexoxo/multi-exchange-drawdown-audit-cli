import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "verify-audit-"));
process.env.npm_config_cache = join(root, "cache");
const name = "multi-exchange-drawdown-audit-cli";
function run(file, args, cwd) {
  return execFileSync(file, args, { cwd, encoding: "utf8", timeout: 120000 });
}
try {
  const [{ filename }] = JSON.parse(
    run("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", root]),
  );
  const archive = join(root, filename);
  const files = run("tar", ["-tzf", archive]).trim().split("\n");
  const modules = [
    "audit",
    "cli",
    "executor",
    "format",
    "index",
    "journal",
    "market",
    "metrics",
    "planner",
    "signed",
  ];
  const expected = [
    "LICENSE",
    "README.md",
    "package.json",
    ...modules.flatMap((m) => ["js", "d.ts"].map((ext) => `dist/${m}.${ext}`)),
  ];
  assert.deepEqual(files.sort(), expected.map((f) => `package/${f}`).sort());
  const forbidden = [
    /\/workspace|\/home\/box|file:\/\/|[A-Z]:\\Users\\/i,
    /-----BEGIN [\w ]*PRIVATE KEY-----|\bnpm_[\w-]{30,}|\bgh[pousr]_[\w-]{30,}|\bgithub_pat_|\bAKIA[A-Z\d]{16}\b/,
    /(?:password|private[_-]?key|api[_-]?(?:key|secret)|token|passphrase)\s*["']?\s*[:=]\s*["'][^"'\n]{8,}["']/i,
    /\bnode:test\b|\bnock\b.*\.disableNetConnect/,
  ];
  for (const file of files) {
    const contents = run("tar", ["-xOzf", archive, file]);
    for (const pattern of forbidden)
      assert.ok(!pattern.test(contents), `Review prohibited content in ${file}`);
  }
  const app = join(root, "consumer");
  mkdirSync(app);
  writeFileSync(join(app, "package.json"), '{"private":true,"type":"module"}');
  run("npm", ["install", "--ignore-scripts", "--no-fund", "--no-audit", archive], app);
  const cli = join(app, "node_modules", ".bin", name);
  assert.match(run(cli, ["--help"], app), /underwater/);
  assert.equal(JSON.parse(run(cli, ["audit", "--fixture", "--format", "json"], app)).length, 10);
  run(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
 import {audit,fetchCandles,plan,calculateMetrics,underwater,sortino,calmar,execute,cancel} from '${name}'
 import assert from 'node:assert/strict'
 for (const fn of [audit,fetchCandles,plan,calculateMetrics,underwater,sortino,calmar,execute,cancel])assert.equal(typeof fn,'function')
 assert.equal((await execute({venue:'okx'})).dryRun,true)
 `,
    ],
    app,
  );
  writeFileSync(
    join(app, "consumer.ts"),
    `
    import { audit, execute, type Candle, type Plan, type Venue } from '${name}'
    export async function check(venue: Venue, data: Candle[]): Promise<Plan | undefined> {
      const result = await execute({ venue })
      const rows = await audit({ fixture:true, venues:[venue], lookback:data.length })
      if (result.dryRun && rows[0].summary.maxDrawdownPct >= 0) return result
    }
  `,
  );
  run(
    join(process.cwd(), "node_modules", ".bin", "tsc"),
    ["--strict", "--noEmit", "--module", "nodenext", "consumer.ts"],
    app,
  );
  console.log(
    "Verified",
    filename,
    files.length,
    "files, clean install, CLI, ESM and declarations",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
