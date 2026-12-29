import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { SplashGate } from "@/components/SplashGate";
import { BuildWatcher } from "@/components/BuildWatcher";

/**
 * next/font self-hosts the files and removes the render-blocking
 * request to Google. Linking fonts from <head> is banned.
 *
 * System type throughout (generic styling, owner order
 * 2026-11-27): the display token in globals.css points at
 * system-ui, and no display face is loaded.
 */
const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

export const metadata: Metadata = {
  title: "kevPay — Payment infrastructure for modern commerce",
  description:
    "kevPay is the payment infrastructure platform for collections, payouts and settlements across mobile money, cards and bank transfers.",
  // Derived from Vercel's platform vars — no site-URL env to set.
  metadataBase: new URL(
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : "http://localhost:3002",
  ),
  openGraph: {
    title: "kevPay — Payment infrastructure for modern commerce",
    description:
      "kevPay is the payment infrastructure platform for collections, payouts and settlements across mobile money, cards and bank transfers.",
    locale: "en_GH",
    type: "website",
    images: [
      {
        url: "/logo-lockup.png",
        width: 1200,
        height: 630,
        alt: "kevPay — K logo",
      },
    ],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable}`}>
      <body>
        {/* The static splash: shows once per browser session
            over whatever page was asked for, then fades away.
            See components/SplashGate.tsx. */}
        <SplashGate />
        {/* Watches for a newer deploy in the background and
            reloads once so a stale cached build never lingers. */}
        <BuildWatcher />
        {children}
      </body>
    </html>
  );
}
