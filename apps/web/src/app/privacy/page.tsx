import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Privacy Notice — kevPay",
  description:
    "What information kevPay collects from merchants and customers in Ghana, why, and the choices you have.",
};

export default function PrivacyPage() {
  return (
    <LegalPage
      eyebrow="Legal"
      title="Privacy Notice"
      active="/privacy"
      intro="This notice explains, in plain English, what information kevPay collects when merchants open an account and customers pay through kevPay in Ghana, why we collect it, who we share it with, and the choices you have."
      sections={[
        {
          heading: "Information we collect",
          body: [
            "We only collect information we need to open your account, move payments, prevent fraud and keep proper records.",
          ],
          list: [
            "Account details: your name, email address, phone number and password (stored in protected form, never as plain text).",
            "Business details: business name, what you sell, contact details and payout mobile money number.",
            "Identity verification: Ghana Card details and images you provide during approval, and the result of that verification.",
            "Payment records: amounts, dates, references, status, fees, and the customer phone number and account name shown by the mobile money network for each payment.",
            "Technical records: device, browser and log information needed to keep the service secure and working, including sign-in and API activity.",
          ],
        },
        {
          heading: "Why we use it",
          body: [
            "We use this information to review and approve merchant accounts, process payments and payouts, show you your balance and records, detect and prevent fraud and abuse, answer support questions, and meet our accounting and legal obligations. We do not sell your personal information, and we do not use payment records to advertise to your customers.",
          ],
        },
        {
          heading: "Who we share it with",
          body: [
            "A payment cannot move without the networks and providers that carry it. We share only the information needed for that payment — for example the amount and the customer's mobile money number — with the mobile money networks and payment providers involved, so they can send the prompt, confirm the payment and settle the money.",
            "We may also share information where the law requires it, to respond to a lawful request from an authority, or to protect kevPay, our merchants and customers from fraud or harm. Anyone we share information with for running the service is expected to keep it confidential and use it only for that purpose.",
          ],
        },
        {
          heading: "Customers who pay through kevPay",
          body: [
            "If you pay a merchant through a kevPay payment link or checkout, we process your mobile money number, the amount and the payment result so the merchant can be paid and both of you have a record. The merchant receives the payment details they need to fulfil your order. For questions about what you bought, contact the merchant; for questions about the payment itself, contact us.",
          ],
        },
        {
          heading: "How we protect it",
          body: [
            "Access to merchant and payment information is limited to people and systems that need it. Passwords and API keys are protected, traffic to kevPay is encrypted, and sensitive actions are recorded so they can be traced. No system is perfect, so protect your own password and API keys, and tell us at once if you think your account has been accessed by someone else.",
          ],
        },
        {
          heading: "How long we keep it",
          body: [
            "We keep account and payment records for as long as your account is open, and afterwards for the period needed for accounting, dispute handling, fraud prevention and legal obligations. Identity verification records are kept while they are needed to show your account was properly approved. When information is no longer needed, we delete it or make it anonymous.",
          ],
        },
        {
          heading: "Your choices and rights",
          body: [
            "You can ask us what personal information we hold about you, ask us to correct anything that is wrong, and ask us to delete information we no longer need to keep. Some records — such as completed payment records — may have to be kept even after an account closes, and we will explain if that applies. To make a request, email support from the address on your account so we can confirm it is really you.",
            "We use only the cookies and local storage needed to keep you signed in, remember your session and keep the service secure. We do not use them to follow you around other websites.",
          ],
        },
        {
          heading: "Changes to this notice",
          body: [
            "If how we handle information changes in a way that matters, we will update this page, change the date at the top, and make the change visible in your dashboard or by email. Using kevPay after that means you accept the updated notice.",
          ],
        },
      ]}
    />
  );
}
