import { H1, H2, H3, P, Pre, Note, Code, Table, Endpoint } from "@/components/docs/DocsChrome";
import { CustomerFeeRate, SettlementRate } from "@/components/home/LivePricing";

export default function Payments() {
  return (
    <article>
      <H1>Payments</H1>
      <P>A payment intent represents one attempt to collect money from one customer.</P>

      <Note tone="info" title="Ghana mobile money, direct prompt">
        <Code>/v1/payment_intents</Code> collects Ghana cedis by direct MoMo
        prompt (MTN, Telecel, AirtelTigo). There is no hosted checkout page
        and no redirect: the customer confirms on the checkout page, then
        approves the prompt on their handset.
      </Note>

      <H2 id="create">Create a payment intent</H2>
      <Endpoint method="POST" path="/v1/payment_intents" />

      <H3>Body</H3>
      <Table
        head={["Field", "Type", "Required", "Notes"]}
        rows={[
          [<Code key="a">amount</Code>, "integer", "yes", <span key="1"><strong>Minor units.</strong> Pesewas for GHS — GH&#8373; 250.00 is written as 25000. Decimals are rejected. No single deposit above GH&#8373;5,000.00 (<Code>amount_above_maximum</Code>); the <CustomerFeeRate /> fee grosses up from there.</span>],
          [<Code key="b">currency</Code>, "string", "yes", <span key="2"><Code>GHS</Code>. Defaults to <Code>GHS</Code> if omitted.</span>],
          [<Code key="c">reference</Code>, "string", "yes", "Your own order id. Unique within your account."],
          [<Code key="d">method</Code>, "string", "yes", <span key="3"><Code>mobile_money</Code> — direct MoMo prompt.</span>],
          [<Code key="e">network</Code>, "string", "for mobile_money", <span key="4"><Code>MTN</Code>, <Code>TELECEL</Code> or <Code>AIRTELTIGO</Code>.</span>],
          [<Code key="f">customer.phone</Code>, "string", "for mobile_money", <span key="5">Local or international. <Code>0244123456</Code> and <Code>233244123456</Code> both work.</span>],
          [<Code key="g">customer.email</Code>, "string", "no", "Pass it when you have it — the receipt goes there."],
          [<Code key="h">description</Code>, "string", "no", "Shown to the customer on the prompt where the network supports it."],
          [<Code key="i">return_url</Code>, "string", "no", "Where the browser returns after a recorded failure — after 3 seconds, with a Return now link. After a recorded success the checkout stays on the receipt, with a Start new payment button. Pending or processing payments never redirect. The return is not proof of payment; only a verified succeeded status authorizes fulfilment."],
          [<Code key="j">metadata</Code>, "object", "no", "Round-tripped to your webhook. Strings only."],
        ]}
      />

      <H3>Method × currency</H3>
      <P>
        One method, one currency: <Code>mobile_money</Code> in <Code>GHS</Code>,
        collected by direct MoMo prompt. Anything else returns a 400.
      </P>

      <H2 id="ghana-example">Ghana — mobile money</H2>
      <Pre label="Request">{`POST /v1/payment_intents
Authorization: Bearer sk_test_...
Idempotency-Key: 8f14e45f-ea5b-4c0f-9b3a-2c1d4e5f6a7b
Content-Type: application/json

{
  "amount": 25000,
  "currency": "GHS",
  "method": "mobile_money",
  "network": "MTN",
  "customer": { "phone": "0244123456", "email": "ama@example.com" },
  "reference": "order-4471",
  "description": "Order #4471",
  "metadata": { "cart_id": "c_9912" }
}`}</Pre>

      <Pre label="201 Created">{`{
  "id": "pi_01HXYZ",
  "object": "payment_intent",
  "status": "created",
  "amount": 25500,
  "merchant_amount": 25000,
  "fee_charged_to_customer": 500,
  "currency": "GHS",
  "reference": "order-4471",
  "next_action": null,
  "client_secret": "cs_...",
  "checkout_url": "https://your-domain.example/checkout/pi_01HXYZ?cs=cs_...",
  "created_at": "2026-08-02T12:42:00Z"
}`}</Pre>

      <P>
        The payment is only <em>created</em> — the gateway has not been called yet, so there
        is no <Code>next_action</Code>. <Code>amount</Code> is the total the customer pays
        (your <Code>25000</Code> plus the <CustomerFeeRate /> customer fee); <Code>merchant_amount</Code> is
        what settles to you. Send the customer to <Code>checkout_url</Code> — the{" "}
        <Code>?cs=</Code> client secret is part of the URL. On the checkout page the number
        the intent was created with is verified automatically as soon as it loads, and the
        page lands straight on the consent screen — the registered account name, the amount
        and the total. One Confirm tap sends the prompt to their handset (MTN, Telecel
        or AT — all three pay by direct prompt), and the intent is{" "}
        <Code>processing</Code> while the prompt is out. Nothing is prompted before the
        customer confirms, and there is no hosted redirect anywhere on this rail. Do not
        create another payment while one is processing. If the prompt is already on the
        phone, a second submit answers 409 — poll instead, never a second charge. If the
        checkout has expired, the answer is 410 and the customer needs a fresh payment
        link. A payment approved on the handset credits the merchant in about 5–7 seconds
        with the page open, within 15–20 seconds with it closed —{" "}
        <Code>GET /v1/checkout/{"{id}"}</Code> re-queries the gateway itself while the
        charge is open, so the status you poll is provider truth. Poll the intent no
        faster than every 5 seconds; only a
        verified <Code>succeeded</Code> status authorizes fulfilment. After a recorded
        failure the checkout returns the customer to{" "}
        <Code>return_url</Code> after 3 seconds and offers a Return now link; after a
        recorded success it stays on the receipt with a Start new payment button —
        pending or processing payments never redirect, and the return itself is not
        proof of payment.
      </P>

      <H2 id="ghana-banks">Ghana — banks</H2>
      <Endpoint method="GET" path="/v1/banks?country=GH" />
      <P>
        Public — no API key required. kevPay lists the 23 Ghana banks
        (codes <Code>3003xx</Code>) for the bank-transfer destination picker on
        disbursements.
      </P>

      <Pre label="200 OK">{`{
  "data": [
    { "code": "300302", "name": "Standard Chartered Bank" },
    { "code": "300304", "name": "GCB Bank Limited" },
    { "code": "300312", "name": "Ecobank Ghana Ltd" }
  ]
}`}</Pre>

      <H2 id="next-action">Handling next_action</H2>
      <P>
        Branch on <Code>next_action.type</Code>. Create returns
        <Code>next_action: null</Code>; the action is set once the customer
        verifies their number on the checkout page. The checkout page handles
        the branch for you — this table is for merchants driving their own UI.
      </P>

      <Table
        head={["Type", "What to do"]}
        rows={[
          [<Code key="a">await_prompt</Code>, <span key="1">Show &ldquo;check your phone and approve&rdquo;.</span>],
          [<Code key="c">submit_otp</Code>, <span key="3">Collect the code and POST it to <Code>/v1/payment_intents/{"{id}"}/validate</Code> with <Code>{"{ otp }"}</Code>. A wrong code answers <Code>402 otp_invalid</Code>.</span>],
          [<Code key="d">none</Code>, "Nothing to do. Wait for the webhook."],
        ]}
      />


      <H2 id="retrieve">Retrieve a payment intent</H2>
      <Endpoint method="GET" path="/v1/payment_intents/{id}" />
      <P>
        Safe to poll, but webhooks are the intended mechanism. Poll no faster than every
        5 seconds — the checkout re-query is throttled to once per 10 seconds per charge,
        and there is no per-key rate limit — and rely on
        the webhook for the final answer. Only a verified <Code>succeeded</Code> status
        authorizes fulfilment.
      </P>

      <Pre label="200 OK">{`{
  "id": "pi_01HXYZ",
  "object": "payment_intent",
  "status": "succeeded",
  "amount": 25500,
  "merchant_amount": 25000,
  "fee_charged_to_customer": 500,
  "currency": "GHS",
  "reference": "order-4471"
}`}</Pre>

      <P>
        <Code>amount</Code> is the grossed total the customer paid. Settle against{" "}
        <Code>merchant_amount</Code> — the requested figure — or you will over-credit
        wallets by the fee.
      </P>

      <Note tone="danger" title="The browser returning is not proof of payment">
        A customer landing on your <Code>return_url</Code> means their browser finished a redirect.
        It does not mean money moved, and anyone who reads your JavaScript can hit that URL directly.
        Ship goods on the webhook, never on the redirect.
      </Note>

      <H2 id="verify-number">Verify a number before prompting</H2>
      <P>
        Prompts go out without any number check unless you verify first. Call this endpoint
        before creating a payment intent: it confirms the number holds a live MoMo account on
        the network and shows you the exact amount the customer will pay, so your checkout can
        display the account holder&apos;s name and the total for the customer to confirm.
        Only a <Code>verified: true</Code> answer approves sending the prompt. That is advice,
        not a gate — nothing on the payment path refuses on a missing name: create and the
        checkout account check always proceed, and the prompt itself is the final check.
      </P>
      <Note tone="warn" title="Available on the live Ghana rail">
        The number is looked up and the registered account-holder name is
        returned, so this endpoint answers with <Code>verified: true</Code> and
        the account name. Only a <Code>verified: true</Code> answer approves sending the prompt —
        and the checkout page runs the same lookup for you, but it never blocks the payment
        either: the prompt itself is the final check.
      </Note>
      <Endpoint method="POST" path="/v1/verify-number" />
      <P>
        Secret-key only. This endpoint never sends a prompt itself — after a verified answer,
        create the payment intent with <Code>POST /v1/payment_intents</Code> as usual.
      </P>

      <H3>Body</H3>
      <Table
        head={["Field", "Type", "Required", "Notes"]}
        rows={[
          [<Code key="a">phone</Code>, "string", "yes", <span key="1">Local or international. <Code>0244123456</Code> and <Code>233244123456</Code> both work. The response returns the canonical <Code>233…</Code> form.</span>],
          [<Code key="b">network</Code>, "string", "no", <span key="2"><Code>MTN</Code>, <Code>TELECEL</Code> or <Code>AIRTELTIGO</Code>. Detected from the number&apos;s prefix when omitted.</span>],
          [<Code key="c">amount_minor</Code>, "integer", "no", <span key="3">The amount the merchant is charging, in minor units. When given, the response shows the total the customer will actually pay: requested amount plus the <CustomerFeeRate /> customer fee, exactly as the prompt will ask for it.</span>],
          [<Code key="d">currency</Code>, "string", "no", <span key="4"><Code>GHS</Code> by default.</span>],
        ]}
      />

      <Pre label="Request">{`POST /v1/verify-number
Authorization: Bearer sk_test_...
Content-Type: application/json

{
  "phone": "0244123456",
  "network": "MTN",
  "amount_minor": 5000,
  "currency": "GHS"
}`}</Pre>

      <Pre label="200 OK — verified">{`{
  "verified": true,
  "account_name": "AMA SERWAA",
  "can_prompt": true,
  "phone": "233244123456",
  "network": "MTN",
  "amount": {
    "requested_minor": 5000,
    "customer_fee_minor": 100,
    "total_minor": 5100,
    "total_display": "GH₵51.00",
    "currency": "GHS"
  }
}`}</Pre>

      <Pre label="200 OK — no account">{`{
  "verified": false,
  "reason": "no_account",
  "can_prompt": false,
  "phone": "233244123456",
  "network": "MTN",
  "amount": { "...": "same amount block as above" }
}`}</Pre>

      <Note tone="warn" title="Only verified: true approves the prompt">
        <Code>no_account</Code> means do not send the prompt — the number holds no MoMo account
        on that network. An <Code>unavailable</Code> check answers 502: the check itself could
        not run, so retry later rather than prompting blind. This endpoint advises only — it
        never gates the prompt; the payment path always proceeds and the prompt itself is the
        final check. And verify once per number (for example on first payment) and reuse the
        result: each verification is a provider call.
      </Note>

      <H2 id="checkout">Direct checkout — client secret</H2>
      <P>
        The checkout page&apos;s own calls, for merchants driving their own UI. All are
        authenticated by the intent&apos;s client secret (<Code>?cs=</Code>), not by an API
        key, so they are safe to call from a browser.
      </P>

      <H3>Read the intent</H3>
      <Endpoint method="GET" path="/v1/checkout/{id}?cs={client_secret}" />
      <P>
        Amount, merchant name, method, network, the masked customer hint,{" "}
        <Code>next_action</Code> and <Code>expires_at</Code>, plus the receipt in GH₵
        amounts only — <Code>merchant_amount</Code>,{" "}
        <Code>fee_charged_to_customer</Code> and the grossed total. While the charge is
        still open this read also re-queries the gateway (throttled to once per 10
        seconds per charge), so a payment approved on the handset shows as{" "}
        <Code>succeeded</Code> within seconds.
      </P>

      <H3>Check the account name</H3>
      <Endpoint method="POST" path="/v1/checkout/{id}/prepare?cs={client_secret}" />
      <Pre label="Request">{`{
  "phone": "0244123456",
  "network": "MTN"
}`}</Pre>
      <P>
        <Code>201</Code> with the registered account name, bound to the intent
        server-side. The lookup never refuses: a lookup that finds no account, answers
        without a name, or cannot run returns <Code>201</Code> with{" "}
        <Code>account_name: null</Code> — the prompt itself is the final check. A repeat
        call returns the stored binding, never a second lookup. The body may be empty (<Code>{`{}`}</Code> or no body at all): the
        call then falls back to the phone and network the intent was created with, and
        refuses <Code>400 phone_required</Code> only when the intent has no stored
        phone. <Code>503 gateway_unavailable</Code> when the gateway is not
        configured; <Code>410 checkout_expired</Code> when the checkout has expired.
      </P>

      <H3>Send the MoMo prompt</H3>
      <Endpoint method="POST" path="/v1/checkout/{id}/momo?cs={client_secret}" />
      <Pre label="Request">{`{
  "phone": "0244123456",
  "network": "MTN"
}`}</Pre>
      <P>
        <Code>201</Code> means <Code>processing</Code> / <Code>await_prompt</Code> — the
        prompt is out. The body may be empty here too, using the number bound by the
        account check. <Code>409 already_submitted</Code> when a prompt is already
        waiting — poll instead, never a second prompt. <Code>410 checkout_expired</Code>{" "}
        when the checkout has expired. Only this call sends the prompt, and only after
        the customer confirmed on the consent screen.
      </P>

      <H3>Validate an OTP at checkout</H3>
      <Endpoint method="POST" path="/v1/checkout/{id}/validate?cs={client_secret}" />
      <P>
        <Code>{"{ otp }"}</Code>. A wrong code answers <Code>402 otp_invalid</Code>. The
        merchant-API equivalent is <Code>POST /v1/payment_intents/{"{id}"}/validate</Code>{" "}
        with your secret key.
      </P>

      <H2 id="refunds">Refunds</H2>
      <P>
        Public — no API key. A refund is matched to a succeeded charge by its provider
        reference and the number it was paid with, so only someone who knows both can
        ask for one.
      </P>
      <Endpoint method="POST" path="/v1/refunds/request" />
      <Pre label="Request">{`{
  "provider_ref": "MVN-261126-CF3D0D56",
  "phone": "0244123456",
  "reason": "Customer requested a refund"
}`}</Pre>
      <P>
        <Code>201</Code> returns <Code>{"{ data: { id: \"rfd_...\", status: \"pending\" } }"}</Code>;
        a second request for the same payment returns <Code>200</Code> with{" "}
        <Code>already_requested: true</Code>; no matching succeeded charge returns{" "}
        <Code>404 refund_not_matched</Code>; a bad body returns <Code>400 invalid_input</Code>.
        The refund amount is the charge amount minus the PIN fee. An admin approves it
        before any money moves.
      </P>
      <Endpoint method="GET" path="/v1/refunds/status/{id}" />
      <P>
        <Code>200</Code> returns{" "}
        <Code>{"{ data: { id, status, amount_minor, created_at } }"}</Code>; unknown id
        returns <Code>404</Code>.
      </P>
    </article>
  );
}
