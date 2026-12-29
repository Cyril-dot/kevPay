import { H1, H2, P, Pre, Note, Code, Table, Endpoint } from "@/components/docs/DocsChrome";

export default function Auth() {
  return (
    <article>
      <H1>Authentication</H1>
      <P>
        Every request carries a bearer key. Which key you use decides what you can do and where it is
        safe to put it.
      </P>

      <Table
        head={["Credential", "Looks like", "Where it belongs"]}
        rows={[
          ["Merchant ID", <Code key="1">mch_7QWv2Kx9Lp</Code>, "Anywhere. It identifies you, it does not authenticate you."],
          ["Publishable key", <Code key="2">pk_live_...</Code>, "Browser, mobile app. Can read an intent, cannot create a charge."],
          ["Secret key", <Code key="3">sk_live_...</Code>, <strong key="s">Your server only.</strong>],
        ]}
      />

      <Note tone="danger" title="The secret key is the whole account">
        Anyone holding it can charge your customers and read every transaction you have ever taken.
        It belongs in a secrets manager. Not in a repository, not in a <Code>.env</Code> you commit,
        not in a screenshot in a support thread, and never in a mobile app, where it can be pulled
        out of the binary.
      </Note>

      <H2 id="modes">Test and live</H2>
      <P>
        You can create test keys the moment you sign up, before your business verification
        clears — Dashboard → Developers → New test key. Everything behaves identically
        except that no money moves and no prompts reach real handsets. Live keys are only
        issued once your verification is approved; asking for one before that returns
        <Code>403 live_not_available</Code>. One honest caveat: the mock rail only loads
        when the API server boots in test mode — the production server boots live, so
        test behaviour on the production URL is not the mock. Run a local server in
        test mode for mock testing and verify production with a real GH₵1 payment.
      </P>
      <Pre>{`sk_test_...   test mode — the mock rail, fake money
sk_live_...   real customers, real cedis`}</Pre>
      <P>
        A test key cannot read or write live data. That is enforced in the database rather than by
        convention, so no configuration mistake can cross the boundary.
      </P>

      <H2 id="idempotency">Idempotency</H2>
      <Endpoint method="POST" path="/v1/payment_intents" />
      <P>
        Every mutating request needs an <Code>Idempotency-Key</Code> header. Send the same key with
        the same body and you get the stored response back rather than a second charge.
      </P>

      <Pre>{`-H "Idempotency-Key: 8f14e45f-ea5b-4c0f-9b3a-2c1d4e5f6a7b"`}</Pre>

      <Note tone="warn" title="Why this is required rather than optional">
        Your HTTP client retries on timeout by default, and the request most likely to time out is
        the one that already reached the gateway. Without an idempotency key, that retry is a second
        charge on a customer who has already paid.
      </Note>

      <Table
        head={["Situation", "What happens"]}
        rows={[
          ["Same key, same body", "You get the stored response back, with an idempotent-replay header. No second charge."],
          ["Same key, different body", <span key="a">A <Code>409 idempotency_key_reuse</Code>. We refuse rather than guess which body you meant, because guessing could charge an amount the customer never agreed to.</span>],
          ["Key still in flight", <span key="b">A <Code>409 request_in_flight</Code>. Retry shortly.</span>],
          ["No key at all", <span key="c">A <Code>400 idempotency_key_required</Code>.</span>],
        ]}
      />

      <H2 id="rotation">Rotating a key</H2>
      <P>
        Create a new key from Dashboard → Developers, deploy it, then switch traffic over.
        There is no revoke button yet — an old key keeps working until it is revoked, so
        treat a leaked key as compromised: create a new key, switch traffic, and ask
        support to revoke the old one.
      </P>
    </article>
  );
}
