import Link from "next/link";
import { APP_NAME } from "@/lib/config";
import { Net } from "@/components/ui";

const NAV_LINKS = [
  { href: "#chapters", label: "Features" },
  { href: "#how", label: "How it works" },
  { href: "#markets", label: "Markets" },
  { href: "#faq", label: "FAQ" },
  { href: "/docs", label: "Docs" },
];

/** The app header's look (logo, pill nav, purple button), with page anchors instead of app routes. */
export function LandingNav() {
  return (
    <header className="sticky top-0 z-30 border-b border-line/80 bg-panel/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 sm:px-5 sm:py-3">
        <a href="#top" className="group flex min-h-[44px] items-center gap-2.5 pr-1" aria-label={`${APP_NAME} home`}>
          <img
            src="/art/studio-logo-192.webp"
            alt=""
            width={34}
            height={34}
            className="size-8 shrink-0 object-contain drop-shadow-[0_6px_10px_rgba(98,64,235,0.22)] transition-transform duration-200 group-hover:scale-105"
          />
          <span className="text-lg font-bold tracking-tight text-ink">{APP_NAME}</span>
        </a>
        <span className="hidden items-center gap-1.5 sm:inline-flex">
          <Net on="devnet" />
          <Net on="mainnet" />
        </span>

        <div className="ml-auto flex items-center gap-2 lg:order-last">
          <Link
            href="/trade"
            className="studio-btn studio-btn-primary inline-flex min-h-[44px] items-center rounded-full px-5 text-sm font-semibold"
          >
            Launch app
          </Link>
        </div>

        <nav
          aria-label="Primary"
          className="no-scrollbar order-last flex w-full items-center gap-1 overflow-x-auto rounded-full border border-line/80 bg-bg/90 p-1 lg:order-none lg:mx-auto lg:w-auto"
        >
          {NAV_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="inline-flex min-h-[44px] shrink-0 items-center rounded-full px-3.5 text-sm font-medium whitespace-nowrap text-dim transition-all hover:bg-panel hover:text-ink lg:min-h-[40px]"
            >
              {item.label}
            </a>
          ))}
        </nav>
      </div>
    </header>
  );
}
