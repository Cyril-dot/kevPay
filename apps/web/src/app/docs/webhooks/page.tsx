import { H1, H2, H3, P, Pre, Note, Code, Table } from "@/components/docs/DocsChrome";
import { CustomerFeeRate, SettlementRate } from "@/components/home/LivePricing";

export default function Webhooks() {
  return (
    <article>
      <H1>Webhooks</H1>
      <P>
        Register an HTTPS endpoint in the dashboard. You get a signing secret (<Code>whsec_...</Code>)
        shown once. Every event we send is signed with it. You can also register by API key:
        <Code>POST /v1/webhook_endpoints</Code> with <Code>{"{ url, events }"}</Code> returns the
        same <Code>whsec_...</Code> secret, shown once. In the dashboard (Developers → Webhooks)
        you can also rotate a secret (<Code>POST /v1/me/webhooks/{"{id}"}/rotate</Code> — the new
        secret is active immediately, so deploy it before the next event) or disable an
        endpoint (<Code>DELETE /v1/me/webhooks/{"{id}"}</Code>).
      </P>

      <Pre label="What arrives">{`POST https://yourshop.com/hooks/kevpay
X-KevPay-Signature: t=1754049600,v1=5f3c9a...
X-KevPay-Event-Type: payment_intent.succeeded
X-KevPay-Delivery-Id: dlv_01HXYZ
Content-Type: application/json

{
  "id": "evt_01HXYZ",
  "type": "payment_intent.succeeded",
  "sequence": 3,
  "created_at": "2026-08-02T12:44:12Z",
  "data": {
    "intent_id": "pi_01HXYZ",
    "amount": 25000,
    "currency": "GHS",
    "reference": "order-4471",
    "status": "succeeded"
  }
}`}</Pre>

      <P>
        <Code>data.amount</Code> is the amount you asked for — the figure to settle against.
        When the customer was charged more than that (the <CustomerFeeRate /> customer fee), the event also
        carries <Code>amount_charged</Code> and <Code>customer_fee</Code> with the grossed
        total and the fee.
      </P>

      <H2 id="verify">Verify before you trust</H2>
      <P>
        Anyone can POST to your endpoint. The signature is what separates our event from someone
        else&rsquo;s.
      </P>

      <Pre label="Node">{`import crypto from 'node:crypto';

function verify(rawBody, header, secret) {
  const parts = Object.fromEntries(
    header.split(',').map(p => p.split('='))
  );

  // 1. Reject anything old. Without this, a captured event
  //    can be replayed forever, and the signature stays valid
  //    because it always was.
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(parts.t));
  if (age > 300) return false;

  // 2. Sign the RAW bytes. If you JSON.parse first and
  //    re-stringify, key order and whitespace change and this
  //    will never match.
  const expected = crypto
    .createHmac('sha256', secret)
    .update(\`\${parts.t}.\${rawBody}\`)
    .digest('hex');

  // 3. Constant time. \`===\` on a signature leaks it a byte
  //    at a time through response timing.
  return crypto.timingSafeEqual(
    Buffer.from(expected),
    Buffer.from(parts.v1)
  );
}`}</Pre>

      <Note tone="danger" title="Use the raw body">
        This is the single most common webhook bug. Express with <Code>express.json()</Code> gives
        you a parsed object, and re-serialising it produces different bytes. Capture the raw body
        first: <Code>{`express.raw({ type: 'application/json' })`}</Code>.
      </Note>

      <H2 id="idempotent">Be idempotent</H2>
      <P>
        Delivery is at-least-once. You <em>will</em> receive the same event twice: on our retry, on a
        network blip, on your own 500 that actually succeeded. Key on <Code>event.id</Code> and
        no-op if you have seen it.
      </P>

      <Pre>{`if (await seen(event.id)) return res.sendStatus(200);
await markSeen(event.id);
await fulfilOrder(event.data.reference);`}</Pre>

      <H3>Ordering is not guaranteed</H3>
      <P>
        Each event carries a <Code>sequence</Code> that increases per intent. If you receive a lower
        sequence than one you have already processed, discard it. Otherwise a retried delivery can
        re-run work you already completed.
      </P>

      <H2 id="retries">Retries</H2>
      <P>
        Any non-2xx, or anything slower than 10 seconds, counts as a failure. We retry on this
        schedule, then dead-letter.
      </P>
      <Pre>{`10s -> 1m -> 5m -> 30m -> 2h -> 6h -> 12h -> 24h -> dead letter`}</Pre>
      <P>
        Roughly two days of attempts. Long enough that a handler broken on Friday evening still
        receives the weekend&rsquo;s payments on Monday.
      </P>

      <Note tone="warn" title="Return 200 fast, then do the work">
        A handler that writes to three tables and calls two APIs before responding will time out
        under load and land in the retry queue for work it already completed. Acknowledge first,
        process after.
      </Note>

      <H2 id="events">Events</H2>
      <Table
        head={["Event", "When"]}
        rows={[
          [<Code key="a">payment_intent.succeeded</Code>, "Money moved and the ledger is written. Safe to ship goods."],
          [<Code key="b">payment_intent.failed</Code>, "Terminal. The customer declined, had no funds, or the number was wrong."],
        ]}
      />
      <P>
        These are the only two events emitted today — there is no{" "}
        <Code>payment_intent.processing</Code> and no payout event. Check a withdrawal&apos;s
        status with <Code>GET /v1/me/payouts</Code> instead.
      </P>

      <Note tone="info" title="Local testing">
        Gateways and our own webhooks cannot reach <Code>localhost</Code>. Use{" "}
        <Code>ngrok http 4000</Code> or <Code>cloudflared tunnel</Code> and register the public URL.
        In test mode we also accept <Code>http://localhost</Code> directly, so you can skip the
        tunnel for our webhooks, though not for gateway callbacks.
      </Note>
    </article>
  );
}
