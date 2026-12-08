import type { Metadata } from "next";
import type { ReactNode } from "react";
import { APP_NAME } from "@/lib/config";
import "./landing.css";

export const metadata: Metadata = {
  title: `${APP_NAME} — Trade perps. Choose who's watching.`,
  description:
    "The Solana perp exchange with a social layer and a safety net. Control profile visibility, get viewed-you alerts, transfer open positions, and rescue accounts with a backup wallet. Devnet test money with live mainnet Pyth prices.",
};

/** Same Soft Studio surface, fonts and tokens as the app pages (globals.css), so / and /trade look like one site. */
export default function LandingLayout({ children }: { children: ReactNode }) {
  return <div className="studio-app min-h-screen text-ink">{children}</div>;
}
