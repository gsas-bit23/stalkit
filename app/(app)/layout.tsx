import type { ReactNode } from "react";
import { Bricolage_Grotesque, DM_Mono } from "next/font/google";
import { Shell } from "@/components/shell";

const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  weight: ["600", "700"],
  variable: "--font-bricolage",
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-dm-mono",
});

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className={`${bricolage.variable} ${dmMono.variable} studio-app min-h-screen`}>
      <Shell>{children}</Shell>
    </div>
  );
}
