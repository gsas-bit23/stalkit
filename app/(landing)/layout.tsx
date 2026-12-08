import type { Metadata } from "next";
import type { ReactNode } from "react";
import { APP_NAME } from "@/lib/config";
import "./landing.css";

const CARD_ALT = "Stalkit: Trade perps. Choose who's watching. Peek, the purple mascot, holds a finger to its lips next to a hidden position size.";
const TITLE = `${APP_NAME} — Trade perps. Choose who's watching.`;
const DESCRIPTION =
  "The Solana perp exchange with a social layer and a safety net. Control profile visibility, get viewed-you alerts, transfer open positions, and rescue accounts with a backup wallet. Devnet test money with live mainnet Pyth prices.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  // A layout's openGraph replaces the parent's, file-based image included, so name the card (app/opengraph-image.png) here.
  openGraph: { title: TITLE, description: DESCRIPTION, siteName: APP_NAME, type: "website", url: "/", images: [{ url: "/opengraph-image.png", width: 1200, height: 630, alt: CARD_ALT }] },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION, images: [{ url: "/twitter-image.png", alt: CARD_ALT }] },
};

/** Same Soft Studio surface, fonts and tokens as the app pages (globals.css), so / and /trade look like one site. */
export default function LandingLayout({ children }: { children: ReactNode }) {
  return <div className="studio-app min-h-screen text-ink">{children}</div>;
}
