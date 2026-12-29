import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Terms of Service — kevPay",
  description:
    "The plain-English terms for using kevPay to accept mobile money payments in Ghana.",
};

export default function TermsPage() {
  return (
    <LegalPage
      eyebrow="Legal"
      title="Terms of Service"
      active="/terms"
      intro="These terms cover using kevPay as a merchant in Ghana. They are written in plain English on purpose. By opening an account or accepting a payment through kevPay, you agree to them, together with our Privacy Notice and Acceptable Use Policy."
      sections={[
        {
          heading: "What kevPay does",
          body: [
            "kevPay lets approved merchants accept mobile money payments from customers in Ghana — through payment links, QR codes, hosted checkout and our API. When a customer approves the prompt on their phone and the payment is confirmed, the money is recorded in your kevPay balance, and you can withdraw it to mobile money from your dashboard.",
            "kevPay is a payment service, not a bank, and your kevPay balance is not a bank account. Payments are carried over mobile money networks and payment providers we work with, so a payment can be delayed, declined or reversed by a network or provider for reasons outside our control. We will always show you the status we have for a payment in your dashboard.",
          ],
        },
        {
          heading: "Your account and approval",
          body: [
            "You must give true, complete information when you apply — about yourself, your business and how customers can reach you — and keep it up to date. As part of approval we verify your identity, which includes Ghana Card verification, and we may ask for more information about your business before or after you start trading.",
            "Test keys may be available from sign-up so you can build and test. Live payments are only available once your account is approved. Approval is not guaranteed, and we may set limits on your account, ask further questions, or decline an application. You are responsible for everything done with your account, password and API keys, so keep them secret and tell us at once if you think they have been exposed.",
          ],
        },
        {
          heading: "Your responsibilities as a merchant",
          body: [
            "You sell the goods or services; kevPay only moves the payment. That means you are responsible for what you sell, how you describe it, delivering it as promised, and dealing with your customers fairly when something goes wrong.",
          ],
          list: [
            "Only charge a customer the amount they agreed to, for something you genuinely provide.",
            "Make your prices, delivery terms and refund terms clear to customers before they pay.",
            "Handle customer complaints, refunds and disputes promptly and honestly.",
            "Follow the laws that apply to your business in Ghana, including tax obligations on your sales.",
            "Do not use kevPay for anything listed in our Acceptable Use Policy.",
          ],
        },
        {
          heading: "Payments, fees, settlement and payouts",
          body: [
            "A payment is only complete when we confirm it and it shows as successful in your dashboard. A customer saying they paid, or a screenshot, is not confirmation. If a payment status is unclear, treat it as pending and do not ask the customer to pay again until we confirm the outcome — paying twice helps nobody.",
            "The fees that apply to your account are the ones shown in your dashboard and admin settings at the time of the transaction, and they are shown on the transaction record. Fees can change; if they do, the new fees will be shown in your dashboard before they apply to new transactions. Settlement to your balance and withdrawal to mobile money follow the timing and limits shown in your dashboard. A payout can be delayed by checks, network or provider issues, or a problem with the receiving number — we will show its status and help you trace it.",
          ],
        },
        {
          heading: "Refunds, reversals and mistakes",
          body: [
            "If a customer is owed their money back, refund them through kevPay where the dashboard offers it, or agree another clear way with the customer and keep a record. If a payment is reversed by a network or provider, was made in error, or turns out to be fraudulent, the amount may be taken back from your balance, and if your balance does not cover it you will owe us the difference.",
            "If you receive money that is not yours, tell us and do not spend it. If we make a mistake in your balance, we will correct it and show the correction in your records.",
          ],
        },
        {
          heading: "Keeping the service safe",
          body: [
            "We may pause payments, payouts or your whole account if we reasonably suspect fraud, illegal activity, a breach of these terms or our Acceptable Use Policy, or if a network, provider or authority requires it. Where we can, we will tell you why and what we need from you to release the pause. Money that is genuinely yours will be paid out once checks are complete, unless the law or a provider requires otherwise.",
            "You can close your account at any time by contacting support. Closing does not cancel amounts you already owe, and we may keep records we need for accounting, disputes and legal reasons, as explained in our Privacy Notice.",
          ],
        },
        {
          heading: "Availability and changes",
          body: [
            "We work to keep kevPay running, but we cannot promise it will never be down — maintenance, network outages and provider failures happen. Plan for that in your business, and never treat an unconfirmed payment as confirmed because the service was unavailable.",
            "We may update these terms as the service grows. The date at the top of this page shows the current version. If a change matters to how you trade, we will make it visible in your dashboard or by email before it takes effect. Continuing to use kevPay after a change means you accept the updated terms.",
          ],
        },
        {
          heading: "Responsibility",
          body: [
            "Nothing in these terms removes rights you have under Ghanaian law. To the extent the law allows, kevPay is not responsible for losses caused by your customers, your products, your own systems, or a mobile money network or provider failing — but we are responsible for putting right mistakes that are ours, and for the money we confirm as sitting in your balance.",
            "These terms are governed by the laws of Ghana. If we disagree about something, contact support first and we will try to sort it out with you directly.",
          ],
        },
      ]}
    />
  );
}
