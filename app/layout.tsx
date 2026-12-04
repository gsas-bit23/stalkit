import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Geist } from "next/font/google";
import { APP_NAME } from "@/lib/config";
import { Providers } from "@/components/providers";
import { Shell } from "@/components/shell";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist" });
export const metadata: Metadata = { title: APP_NAME, description: "Stalkit is a SOL perpetuals exchange on Solana devnet. You choose who sees your profile, and a backup wallet can rescue your positions." };

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" className={geist.variable}><body><Providers><Shell>{children}</Shell></Providers></body></html>;
}
