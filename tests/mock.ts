import nock from "nock";
export function hyperMetadata() {
  for (const [type, body] of Object.entries({
    allPerpMetas: [{ universe: [{ name: "BTC", szDecimals: 5 }] }],
    spotMeta: { tokens: [], universe: [] },
    perpDexs: [null],
  }))
    nock("https://api.hyperliquid.xyz").post("/info", { type }).reply(200, body);
}
