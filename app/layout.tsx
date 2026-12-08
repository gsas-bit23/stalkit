import type { Metadata } from "next";
import type { ReactNode } from "react";
import { connection } from "next/server";
import { cookies, headers } from "next/headers";
import { Plus_Jakarta_Sans, DM_Mono } from "next/font/google";
import { APP_NAME } from "@/lib/config";
import { Providers } from "@/components/providers";
import { HINT_HEADER, SYSTEM_COOKIE, THEME_COOKIE, resolveTheme } from "@/lib/theme";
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

const SITE = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "https://stalkit.vercel.app";

export const metadata: Metadata = {
  // Absolute base for the link-preview image (app/opengraph-image.png, app/twitter-image.png).
  metadataBase: new URL(SITE),
  openGraph: { siteName: APP_NAME, type: "website" },
  twitter: { card: "summary_large_image" },
  title: APP_NAME,
  description: "Stalkit is a SOL perpetuals exchange on Solana devnet. You choose who sees your profile, and a backup wallet can rescue your positions.",
};

export default async function Layout({ children }: { children: ReactNode }) {
  // Render per request: Next puts the CSP nonce from proxy.ts on its scripts, which static HTML cannot carry.
  await connection();
  const jar = await cookies();
  const theme = resolveTheme(jar.get(THEME_COOKIE)?.value, (await headers()).get(HINT_HEADER), jar.get(SYSTEM_COOKIE)?.value);
  return (
    <html lang="en" data-theme={theme} className={`${plusJakarta.variable} ${dmMono.variable}`}>
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
