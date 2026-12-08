import type { Metadata } from "next";
import type { ReactNode } from "react";
import { connection } from "next/server";
import { cookies } from "next/headers";
import { Plus_Jakarta_Sans, DM_Mono } from "next/font/google";
import { APP_NAME } from "@/lib/config";
import { Providers } from "@/components/providers";
import { THEME_COOKIE, parseTheme } from "@/lib/theme";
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

export default async function Layout({ children }: { children: ReactNode }) {
  // Render per request: Next puts the CSP nonce from proxy.ts on its scripts, which static HTML cannot carry.
  await connection();
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="en" data-theme={theme} className={`${plusJakarta.variable} ${dmMono.variable}`}>
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
