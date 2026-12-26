import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import test from "node:test";
import nock from "nock";
import { plan, type Venue, venues } from "../src/index.js";
import { credentials, revoke, submit } from "../src/signed.js";
import { hyperMetadata } from "./mock.js";

nock.disableNetConnect();
test.afterEach(() => nock.cleanAll());
const token = () => randomBytes(32).toString("base64");
const id = "12345";
const okx = { msg: "", code: "0", data: [{ algoId: id, sCode: "0" }] };
const bybit = { retCode: 0, result: { orderId: id } };
const htx = { status: "ok", data: id };
const responses: Record<Venue, [object, object]> = {
  gateio: [{ id: 12345 }, { id: 12345, status: "cancelled" }],
  kucoin: [
    { code: "200000", data: { orderId: id } },
    { code: "200000", data: { cancelledOrderIds: [id] } },
  ],
  coinbase: [
    { success: true, success_response: { order_id: id } },
    { results: [{ success: true, order_id: id }] },
  ],
  hyperliquid: [
    {
      status: "ok",
      response: { type: "order", data: { statuses: [{ resting: { oid: 12345 } }] } },
    },
    { status: "ok", response: { type: "cancel", data: { statuses: ["success"] } } },
  ],
  kraken: [
    { error: [], result: { txid: [id] } },
    { error: [], result: { count: 1 } },
  ],
  htx: [htx, htx],
  binance: [{ orderId: 12345 }, { orderId: 12345, status: "CANCELED" }],
  bybit: [bybit, bybit],
  okx: [okx, okx],
  bitget: [
    { code: "00000", data: { orderId: id } },
    { code: "00000", data: { result: "success" } },
  ],
};
const hyper = "https://api.hyperliquid.xyz";
function referral() {
  hyperMetadata();
  return nock(hyper)
    .post(
      "/exchange",
      (body) =>
        body.action?.type === "setReferrer" && body.action.code === "SIEBLY" && !!body.signature,
    )
    .reply(200, { status: "ok", response: { type: "default" } });
}
for (const venue of venues)
  test(`${venue} signs both operations and preserves attribution`, async () => {
    const prefix = venue.toUpperCase();
    process.env[`${prefix}_API_KEY`] = randomBytes(16).toString("hex");
    process.env[`${prefix}_API_SECRET`] =
      venue === "coinbase"
        ? generateKeyPairSync("ec", { namedCurve: "prime256v1" })
            .privateKey.export({ format: "pem", type: "sec1" })
            .toString()
        : token();
    process.env[`${prefix}_API_PASSPHRASE`] = token();
    process.env.HTX_ACCOUNT_ID = "100";
    process.env.HYPERLIQUID_PRIVATE_KEY = `0x${randomBytes(32).toString("hex")}`;
    const c = credentials(venue);
    const order = plan([60000, 59000, 61000], { venue }, c.account);
    const hl = venue === "hyperliquid";
    const ref = hl ? referral() : null;
    if (hl) {
      nock(hyper)
        .post("/info", (b) => b.type === "userRole")
        .reply(200, { role: "user" });
      nock(hyper)
        .post("/info", (b) => b.type === "maxBuilderFee")
        .reply(200, "100", { "content-type": "application/json" });
    }
    const scope = () => nock(hl ? hyper : /https:\/\/.+/);
    let headers: Record<string, string | string[] | undefined> = {};
    let body = "";
    let path = "";
    const request = scope()
      .post(hl ? "/exchange" : /.*/)
      .reply(async (req: Request) => {
        headers = Object.fromEntries(req.headers);
        path = req.url;
        body = await req.text();
        return [200, responses[venue][0]];
      });
    assert.equal(await submit(order, c), id);
    request.done();
    const present = (name: string) => assert.ok(headers[name], name);
    switch (venue) {
      case "gateio":
        present("sign");
        assert.equal(headers["x-gate-channel-id"], "gateapinode");
        break;
      case "kucoin":
        present("kc-api-sign");
        present("kc-api-partner-sign");
        assert.equal(headers["kc-api-partner"], "NODESDK");
        break;
      case "coinbase":
        present("authorization");
        assert.match(String(headers["user-agent"]), /^cbnode\//);
        assert.match(JSON.parse(body).client_order_id, /^cbnode/);
        break;
      case "htx":
        assert.ok(path.includes("Signature="));
        assert.match(JSON.parse(body)["client-order-id"], /^AA8568bd0c/);
        assert.equal(JSON.parse(body).channel_code, "AA8568bd0c");
        break;
      case "kraken":
        present("api-sign");
        assert.equal(JSON.parse(body).broker, "AA56 N84G TOOP ELJQ");
        break;
      case "binance":
        assert.ok((path + body).includes("signature="));
        assert.ok((path + body).includes("x-C5MUFJUJ"));
        break;
      case "bybit":
        present("x-bapi-sign");
        assert.equal(headers["x-referer"], "bybitapinode");
        break;
      case "okx":
        present("ok-access-sign");
        assert.equal(JSON.parse(body).tag, "159881cb7207BCDE");
        break;
      case "bitget":
        present("access-sign");
        assert.equal(headers["x-channel-api-code"], "hbnni");
        break;
      case "hyperliquid": {
        const { action, signature } = JSON.parse(body);
        assert.ok(signature);
        assert.equal(action.orders[0].r, true);
        assert.deepEqual(action.builder, {
          b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2",
          f: 100,
        });
        ref?.done();
      }
    }
    const cancelRef = hl ? referral() : null;
    const cancel = ["binance", "gateio", "kucoin"].includes(venue)
      ? scope().delete(/.*/)
      : scope().post(/.*/);
    let signedCancel = false;
    const cancellation = cancel.reply(async (req: Request) => {
      const text = await req.text();
      const signatureHeaders = {
        gateio: "sign",
        kucoin: "kc-api-sign",
        kraken: "api-sign",
        coinbase: "authorization",
        bybit: "x-bapi-sign",
        okx: "ok-access-sign",
        bitget: "access-sign",
      };
      if (venue === "hyperliquid") {
        const { action, signature } = JSON.parse(text);
        signedCancel =
          !!signature && action.type === "cancel" && String(action.cancels[0].o) === id;
      } else {
        const wire = req.url + text;
        const hasSignature =
          venue === "binance" || venue === "htx"
            ? /signature=/i.test(wire)
            : !!req.headers.get(signatureHeaders[venue]);
        signedCancel = hasSignature && wire.includes(id);
      }
      return [200, responses[venue][1]];
    });
    assert.equal(await revoke(venue, order.symbol, id, c), true);
    cancellation.done();
    assert.ok(signedCancel);
    cancelRef?.done();
  });
