#!/usr/bin/env node
import { Command, Option } from "commander";
import {
  audit,
  cancel,
  type ExecutionOptions,
  execute,
  type Format,
  formatRows,
  notice,
  type Venue,
  venues,
} from "./index.js";

const cli = new Command()
  .name("multi-exchange-drawdown-audit-cli")
  .version("0.1.0")
  .description("Compare rolling drawdown and preview protective orders.")
  .addHelpText("after", `\nVenues: ${venues.join(", ")}\n${notice}`);
const format = () =>
  new Option("--format <format>", "output format")
    .choices(["table", "json", "csv"])
    .default("table");
function market(command: Command) {
  return command
    .option("--symbol <pair>", "BASE/QUOTE", "BTC/USDT")
    .addOption(
      new Option("--timeframe <interval>", "candle interval")
        .choices(["1h", "4h", "1d"])
        .default("1h"),
    )
    .option("--lookback <bars>", "closed candles (2–299)", Number, 180)
    .option("--fixture", "deterministic offline candles")
    .addOption(format());
}
function selected(input: string): Venue[] {
  if (input === "all") return [...venues];
  return input.split(",").map((name) => {
    const match = venues.find((v) => v === name);
    if (!match) throw new Error("Unsupported venue");
    return match;
  });
}
const reports = {
  audit: "Compute rolling window metrics for selected venues",
  underwater: "Show drawdown and duration at each candle",
  compare: "Rank aligned venues by maximum drawdown",
};
for (const [name, description] of Object.entries(reports)) {
  const report = market(cli.command(name).description(description));
  if (name !== "underwater")
    report.option("--window <bars>", "slide a shorter window through the lookback", Number);
  report
    .option("--venue <names>", "one venue, comma-separated venues or all", "all")
    .action(async (opts) => {
      const results = await audit({ ...opts, venues: selected(opts.venue) });
      const summaries = results.flatMap((r) => r.rolling);
      if (name === "compare")
        summaries.sort(
          (a, b) => a.through.localeCompare(b.through) || a.maxDrawdownPct - b.maxDrawdownPct,
        );
      console.log(
        formatRows(
          name === "underwater" ? results.flatMap((r) => r.curve) : summaries,
          opts.format,
        ),
      );
    });
}
const venue = () =>
  new Option("--venue <name>", "one exchange").choices(venues).makeOptionMandatory();
const live = () => new Option("--live", "send signed request with environment credentials");
for (const name of ["plan", "execute"]) {
  const command = market(
    cli
      .command(name)
      .description(
        name === "plan"
          ? "Preview a sell stop offline by default"
          : "Preview or submit a protective sell stop",
      ),
  )
    .addOption(venue())
    .option("--market", "preview using public candles")
    .option("--notional <amount>", "maximum quote amount", Number, 50)
    .option("--risk-budget <amount>", "target risk in quote units", Number, 1)
    .option("--min-stop-pct <percent>", "minimum trigger distance", Number, 1)
    .option("--volatility-multiple <factor>", "bar volatility multiplier", Number, 2);
  if (name === "execute") command.addOption(live()).addHelpText("after", notice);
  command.action(async (options: ExecutionOptions & { format: Format }) => {
    const result = await execute({ ...options, live: name === "execute" && options.live === true });
    console.log(formatRows([result], options.format));
  });
}
cli
  .command("cancel")
  .description("Preview or cancel one journal-owned order")
  .addOption(venue())
  .requiredOption("--order-id <id>", "exchange order ID")
  .addOption(live())
  .addOption(format())
  .addHelpText("after", notice)
  .action(async (opts) => console.log(formatRows([await cancel(opts)], opts.format)));
if (process.argv.includes("--live")) console.error(notice);
try {
  await cli.parseAsync();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Command failed");
  process.exitCode = 1;
}
