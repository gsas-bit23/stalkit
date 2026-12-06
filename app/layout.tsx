import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Plus_Jakarta_Sans, DM_Mono } from "next/font/google";
import { APP_NAME } from "@/lib/config";
import { Providers } from "@/components/providers";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-jakarta",
  display: "swap",
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-dm-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: APP_NAME,
  description: "Stalkit is a SOL perpetuals exchange on Solana devnet. You choose who sees your profile, and a backup wallet can rescue your positions.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${plusJakarta.variable} ${dmMono.variable}`}>
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
