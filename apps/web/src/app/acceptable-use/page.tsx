import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Acceptable Use Policy — kevPay",
  description:
    "What kevPay merchants in Ghana may and may not use the service for.",
};

export default function AcceptableUsePage() {
  return (
    <LegalPage
      eyebrow="Legal"
      title="Acceptable Use Policy"
      active="/acceptable-use"
      intro="kevPay is for honest businesses in Ghana taking mobile money payments for real goods and services. This policy lists what the service must not be used for. It applies to every merchant account, payment link, checkout and API integration."
      sections={[
        {
          heading: "The short version",
          body: [
            "Sell something real, describe it honestly, charge the agreed amount, deliver as promised, and treat your customers fairly. If a use of kevPay depends on deceiving a customer, a network, a provider or us, it is not allowed.",
          ],
        },
        {
          heading: "Never allowed",
          body: ["You must not use kevPay for any of the following:"],
          list: [
            "Fraud or deception of any kind — fake shops, goods that do not exist, false descriptions, or taking payment with no intention to deliver.",
            "Illegal goods or services, or anything you are not legally allowed to sell in Ghana.",
            "Stolen or unauthorised payment details, or asking a customer to approve a prompt for someone else's account without that person's clear consent.",
            "Money laundering, moving money for other people to hide where it came from, or using kevPay as a pass-through for funds that are not payment for your own genuine sales.",
            "Scams aimed at customers, including fake investment, loan, job, prize or giveaway schemes, and impersonating another business, a network or kevPay itself.",
            "Charging a customer more than the agreed amount, charging twice for the same sale, or continuing to charge after a customer has cancelled.",
            "Selling a customer's personal information, or using payment details for anything other than completing and recording that payment.",
          ],
        },
        {
          heading: "Restricted — ask us first",
          body: [
            "Some kinds of business need extra checks before they can trade, and some may not be accepted at all. Contact support before using kevPay if your business involves age-restricted goods, financial services, donations or fundraising for others, or selling on behalf of other sellers. Trading in a restricted category without approval can lead to your account being paused.",
          ],
        },
        {
          heading: "Keeping your account honest",
          body: [
            "Use your own account for your own business. Do not open accounts for other people, share your login or API keys, or let another business trade through your account. Keep your business information accurate, and tell us if what you sell changes in a major way.",
            "Do not test, probe or attack kevPay systems, try to bypass approval, limits or security checks, or use the API in a way that harms the service for other merchants. Report security problems to support instead — we would rather hear from you.",
          ],
        },
        {
          heading: "What happens if this policy is broken",
          body: [
            "Depending on how serious it is, we may warn you, pause payments or payouts while we investigate, require refunds to affected customers, close your account, or report the matter to the relevant authorities. Money connected to fraud or illegal activity may be held or returned as required by law or by the networks and providers involved.",
            "If you think we have made a mistake, contact support with the details and we will review it. If you see another merchant misusing kevPay, tell us — it protects honest businesses, including yours.",
          ],
        },
      ]}
    />
  );
}
