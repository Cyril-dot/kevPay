import Link from "next/link";
import { CustomerFeeRate, SettlementRate } from "@/components/home/LivePricing";
import { H1, H2, P, Pre, Note, Code, Table } from "@/components/docs/DocsChrome";

export default function DocsIntro() {
  return (
    <article>
      <H1>kevPay API</H1>
      <P>
        Accept mobile money payments in Ghana through one integration — MTN,
        Telecel and AT by direct prompt. A customer pays through a kevPay
        checkout page; the money settles into your kevPay balance, and you withdraw
        it to your own account.
      </P>

      <Note tone="warn" title="Read this before anything else">
        Amounts are <strong>integers in pesewas</strong>. GH&#8373; 250.00 is <Code>25000</Code>,
        never <Code>250.00</Code>. Sending a decimal returns a 400. This is the single most common
        integration mistake, and getting it wrong by a factor of 100 is not a mistake you want to
        make with real money.
      </Note>

      <H2 id="quickstart">Take a payment in five minutes</H2>
      <P>
        Sign up, copy your test secret key from the dashboard, set <Code>$KEVPAY_API_URL</Code> to
        your API host (shown in Dashboard → Developers), and run this. No verification needed
        to start.
      </P>

      <Pre label="1. Create a payment intent">{`curl $KEVPAY_API_URL/v1/payment_intents \\
  -H "Authorization: Bearer sk_test_..." \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -H "Content-Type: application/json" \\
  -d '{
    "amount": 25000,
    "currency": "GHS",
    "method": "mobile_money",
    "network": "MTN",
    "customer": { "phone": "0244123456" },
    "reference": "order-4471"
  }'`}</Pre>

      <Pre label="Response">{`{
  "id": "pi_01HXYZ",
  "status": "created",
  "amount": 25500,
  "merchant_amount": 25000,
  "fee_charged_to_customer": 500,
  "currency": "GHS",
  "reference": "order-4471",
  "next_action": null,
  "client_secret": "cs_...",
  "checkout_url": "https://your-domain.example/checkout/pi_01HXYZ?cs=cs_..."
}`}</Pre>

      <P>
        The payment is only <em>created</em> at this point — nothing has been asked of
        the customer yet, and the gateway has not been called. <Code>amount</Code> is the
        total the customer will pay (your <Code>25000</Code> plus the <CustomerFeeRate /> customer fee);
        <Code>merchant_amount</Code> is the amount that settles to you. Send the customer
        to <Code>checkout_url</Code> — the <Code>?cs=</Code> client secret in it is part of
        the URL. On the checkout page the number the intent was created with is verified
        automatically as soon as it loads, and the page lands straight on the consent
        screen — the registered account name, the amount and the total. One Confirm tap
        sends the prompt to their handset, and the customer approves it with their
        MoMo PIN — the intent is <Code>processing</Code> while the prompt is out. Nothing
        is prompted before the customer confirms. After a recorded failure the checkout
        returns the customer to your{" "}
        <Code>return_url</Code> after 3 seconds, with a Return now link. After a
        recorded success it stays on the receipt, with a Start new payment button —
        the customer leaves by that button, or by the explicit Start new payment button; refreshing resumes the same payment and a confirmed receipt stays
        payment. You find out through a webhook, not through the browser coming back.
      </P>

      <H2 id="version">Check the live build</H2>
      <P>
        <Code>GET /version</Code> is public, no key, and answers the commit the live API
        is running — <Code>{"{ \"status\": \"ok\", \"commit\": \"...\", \"mode\": \"live\", \"checkoutRecheck\": \"enabled\", \"degraded\": false }"}</Code>.
        Use it to confirm a deploy landed before you test against it.{" "}
        <Code>checkoutRecheck: enabled</Code> means the checkout page re-queries the
        gateway itself when a payment is open (instant credit);{" "}
        <Code>degraded: true</Code> means that check failed to load — treat it as a
        failed deploy check. Note: this is at the API root, not under{" "}
        <Code>/v1</Code>.
      </P>

      <H2 id="model">How a payment moves</H2>
      <Table
        head={["Stage", "What it means", "What you do"]}
        rows={[
          [<Code key="1">created</Code>, "We have the intent, nothing has been asked of the customer, and the gateway has not been called yet.", "Nothing — send the customer to checkout_url."],
          [<Code key="2">requires_action</Code>, "The customer needs to approve a prompt or complete a redirect. Set once the prompt is sent, or when the customer must enter a code first (next_action submit_otp).", <span key="a">Send them to <Code>checkout_url</Code> — the checkout page reads <Code>next_action</Code> and branches.</span>],
          [<Code key="3">processing</Code>, "In flight at the gateway.", "Wait."],
          [<Code key="4">succeeded</Code>, "Money moved. Confirmed by us, not just claimed by a callback.", "Ship the goods."],
          [<Code key="5">failed</Code>, "Terminal. The customer declined, had no funds, or the number was wrong.", "Show the reason and let them retry."],
          [<Code key="6">unknown</Code>, "A gateway went quiet. The customer may or may not have been debited.", <span key="b">Treat as pending. <strong>Never re-charge.</strong></span>],
        ]}
      />

      <Note tone="danger" title="The one that catches people">
        <Code>unknown</Code> is not a failure. It means we asked a gateway to move money and never
        got a clear answer. We poll until we know, which is usually seconds and occasionally hours.
        If you treat it as failed and ask the customer to pay again, you will double-debit real
        people.
      </Note>

      <H2 id="next">Where to go next</H2>
      <Table
        head={["Page", "What is there"]}
        rows={[
          [<Link key="a" href="/docs/authentication" className="text-[#d92d20] hover:underline">Authentication</Link>, "Keys, idempotency, and what belongs on a server."],
          [<Link key="b" href="/docs/payments" className="text-[#d92d20] hover:underline">Payments</Link>, "Full endpoint reference with every field."],
          [<Link key="c" href="/docs/webhooks" className="text-[#d92d20] hover:underline">Webhooks</Link>, "Signature verification, retries, and being idempotent."],
          [<Link key="d" href="/docs/errors" className="text-[#d92d20] hover:underline">Errors</Link>, "Every code, what caused it, and what to tell the customer."],
          [<Link key="e" href="/docs/testing" className="text-[#d92d20] hover:underline">Testing scenarios</Link>, "How to trigger a decline, a timeout, an amount mismatch."],
        ]}
      />
    </article>
  );
}
