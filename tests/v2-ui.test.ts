import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { EXECUTION_LABEL } from "@/lib/private-er";

const ROOT = resolve(import.meta.dirname, "..");

const COPY_FILES = [
  "app/(landing)/page.tsx",
  "components/landing/ChapterStack.tsx",
  "components/landing/StatsStrip.tsx",
  "components/landing/TradePreview.tsx",
  "components/honesty/PrivateHero.tsx",
  "components/honesty/HiddenVsVisible.tsx",
  "components/honesty/ModesComparison.tsx",
  "components/honesty/PrivateSteps.tsx",
  "components/honesty/PrivateFaq.tsx",
  "components/honesty/SecurityChapters.tsx",
  "app/(app)/private/page.tsx",
  "app/(app)/security/page.tsx",
  "app/(app)/trade/page.tsx",
  "components/privacy/execution-card.tsx",
  "components/landing/MarketsTeaser.tsx",
  "lib/trade-modes.ts",
];

describe("v2 UI integration copy & wiring checks", () => {
  it("never uses 'anonymous' or 'anonymity' in landing, private, or security copy", () => {
    for (const rel of COPY_FILES) {
      const src = readFileSync(resolve(ROOT, rel), "utf8");
      expect(src, `${rel} should not contain 'anonymous'/'anonymity'`).not.toMatch(/\banonym/i);
    }
  });

  it("uses DecryptText once on PrivateHero and removes DecryptSlot placeholder", () => {
    expect(existsSync(resolve(ROOT, "components/honesty/DecryptSlot.tsx"))).toBe(false);
    const hero = readFileSync(resolve(ROOT, "components/honesty/PrivateHero.tsx"), "utf8");
    expect(hero).toContain('@/components/landing/DecryptText');
    const matches = hero.match(/<DecryptText\b/g) ?? [];
    expect(matches).toHaveLength(1);
  });

  it("uses exact execution mode labels from EXECUTION_LABEL across landing and honesty pages", () => {
    const chapterStack = readFileSync(resolve(ROOT, "components/landing/ChapterStack.tsx"), "utf8");
    expect(chapterStack).toContain(EXECUTION_LABEL.standard);
    expect(chapterStack).toContain(EXECUTION_LABEL.fast);
    expect(chapterStack).toContain(EXECUTION_LABEL.private);
    expect(chapterStack).not.toContain("Private · On-chain");

    const modeBadge = readFileSync(resolve(ROOT, "components/honesty/ModeBadge.tsx"), "utf8");
    expect(modeBadge).toContain("EXECUTION_LABEL");
  });
});
