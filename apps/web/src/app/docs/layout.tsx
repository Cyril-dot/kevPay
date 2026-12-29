import { DocsChrome } from "@/components/docs/DocsChrome";

export const metadata = {
  title: "API documentation - kevPay",
  description: "Accept mobile money payments in Ghana by direct MoMo prompt. Reference and testing scenarios.",
};

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return <DocsChrome>{children}</DocsChrome>;
}
