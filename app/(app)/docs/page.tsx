import type { Metadata } from "next";
import { APP_NAME } from "@/lib/config";
import { DocsView } from "@/components/docs/DocsView";

export const metadata: Metadata = {
  title: `Docs · ${APP_NAME}`,
  description: "How Stalkit works, in plain words: getting started, the three trading modes, markets, prices, fees, privacy, security and troubleshooting.",
};

export default function DocsPage() {
  return <DocsView />;
}
