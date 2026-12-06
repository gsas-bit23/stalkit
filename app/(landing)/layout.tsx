import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Syne, Space_Mono, DM_Mono } from "next/font/google";
import { APP_NAME } from "@/lib/config";
import "./landing.css";

const syne = Syne({
  subsets: ["latin"],
  weight: ["700", "800"],
  variable: "--font-holo-display",
  display: "swap",
});

const spaceMono = Space_Mono({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-holo-mono",
  display: "swap",
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-dm-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: `${APP_NAME} — Trade perps. Choose who's watching.`,
  description:
    "The Solana perp exchange with a social layer and a safety net. Control profile visibility, get viewed-you alerts, transfer open positions, and rescue accounts with a backup wallet. Devnet test money with live mainnet Pyth prices.",
};

export default function LandingLayout({ children }: { children: ReactNode }) {
  return (
    <div className={`holo ${syne.variable} ${spaceMono.variable} ${dmMono.variable}`}>
      {children}
    </div>
  );
}
