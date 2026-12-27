import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { waafiApiPurchase, waafiFriendlyFailureMessage } from "./waafi.client";
import { answerWithin, isUnanswered, keepTrying } from "./waafi-wait";

/**
 * A school paid, typed its PIN a little late, and stayed shut: no answer in 45
 * seconds had been written down as "failed". An unknown is not a refusal.
 */
let server: Server;
let base = "";
let reply: (res: import("node:http").ServerResponse) => void = () => undefined;
beforeAll(async () => {
  server = createServer((_req, res) => reply(res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

const pay = (baseUrl = base) =>
  waafiApiPurchase(
    { baseUrl, merchantUid: "m", apiUserId: "u", apiKey: "k", storeId: "", hppKey: "" },
    { accountNo: "252610000000", referenceId: "R1", invoiceId: "R1", amount: 5, currency: "USD", description: "x" },
  );
const json = (body: unknown) => (res: import("node:http").ServerResponse) => {
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
};

describe("what WaafiPay's silence means", () => {
  it("is unknown when the line drops after the request was sent", async () => {
    reply = (res) => res.destroy();
    const r = await pay();
    expect(isUnanswered(r)).toBe(true);
    expect(waafiFriendlyFailureMessage(r)).toMatch(/do not pay again/);
  });

  it("is unknown when the gateway falls over half way", async () => {
    reply = (res) => { res.statusCode = 504; res.end("<html>timeout</html>"); };
    expect(isUnanswered(await pay())).toBe(true);
  });

  it("is a plain failure when WaafiPay was never reached", async () => {
    const gone = createServer();
    await new Promise<void>((r) => gone.listen(0, "127.0.0.1", r));
    const port = (gone.address() as AddressInfo).port;
    await new Promise((r) => gone.close(r));
    const r = await pay(`http://127.0.0.1:${port}`);
    expect(r.ok).toBe(false);
    expect(isUnanswered(r)).toBe(false);
    expect(waafiFriendlyFailureMessage(r)).toMatch(/nothing was charged/);
  });

  it("is a refusal when WaafiPay says so", async () => {
    reply = json({ responseCode: "5310", errorCode: "5310", responseMsg: "RCS_USER_REJECTED" });
    expect(isUnanswered(await pay())).toBe(false);
  });
});

describe("waiting", () => {
  it("lets the browser go while the work carries on", async () => {
    let finished = false;
    const work = new Promise<string>((r) => setTimeout(() => { finished = true; r("paid"); }, 60));
    expect(await answerWithin(work, 5)).toBeNull();
    expect(finished).toBe(false);
    expect(await work).toBe("paid");
  });

  it("tries again when the database stumbles, not when we refuse ourselves", async () => {
    let n = 0;
    await expect(keepTrying(async () => { n += 1; if (n < 3) throw new Error("lost"); return n; }, 5, 1)).resolves.toBe(3);
    n = 0;
    const refusal = Object.assign(new Error("no"), { getStatus: () => 409 });
    await expect(keepTrying(async () => { n += 1; throw refusal; }, 5, 1)).rejects.toBe(refusal);
    expect(n).toBe(1);
  });
});
