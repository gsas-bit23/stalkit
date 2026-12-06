import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(resolve(ROOT, rel), "utf8");

function relativeLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16) / 255);
  const lin = [r, g, b].map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe("Phase 1.5a polish invariants", () => {
  it("provides favicon, app icon, and apple icon derived from studio logo", () => {
    for (const rel of ["app/icon.png", "app/apple-icon.png", "public/favicon.ico"]) {
      const full = resolve(ROOT, rel);
      expect(existsSync(full), `${rel} should exist`).toBe(true);
      expect(statSync(full).size, `${rel} should be non-empty`).toBeGreaterThan(500);
    }
  });

  it("loads Plus Jakarta Sans + DM Mono in root layout and maps global tokens with WCAG AA contrast", () => {
    const layout = read("app/layout.tsx");
    expect(layout).toContain("Plus_Jakarta_Sans");
    expect(layout).toContain("DM_Mono");
    expect(layout).toContain("--font-jakarta");
    expect(layout).toContain("--font-dm-mono");

    const css = read("app/globals.css");
    expect(css).toContain("--font-sans: var(--font-jakarta)");
    expect(css).toContain("--font-mono: var(--font-dm-mono)");
    expect(css).toContain("--app-nav-h:");
    expect(css).toContain("--z-nav:");
    expect(css).toContain("--z-sticky:");
    expect(css).toContain("--z-toast:");
    expect(css).toContain("--flash-up:");
    expect(css).toContain("--flash-down:");

    const upMatch = css.match(/--color-up:\s*(#[0-9a-fA-F]{6})/);
    const downMatch = css.match(/--color-down:\s*(#[0-9a-fA-F]{6})/);
    expect(upMatch).not.toBeNull();
    expect(downMatch).not.toBeNull();

    const upHex = upMatch![1];
    const downHex = downMatch![1];
    expect(contrastRatio(upHex, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(upHex, "#EBFBF4")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(downHex, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(downHex, "#FFF0F3")).toBeGreaterThanOrEqual(4.5);
  });

  it("fixes landing session-key expiry, combined venue pills, latency copy, and stroke/reveal CSS", () => {
    const landing = read("app/(landing)/page.tsx");
    expect(landing).not.toMatch(/7\s*days/i);
    expect(landing).toContain("15 min, 1 hour, or 24 hours");
    expect(landing).not.toContain("Solana · Standard / ER / TEE");
    expect(landing).not.toContain("MagicBlock · Fast / Private");
    expect(landing).toContain("Solana · Standard");
    expect(landing).toContain("MagicBlock · Fast");
    expect(landing).toContain("MagicBlock · Private");

    const preview = read("components/landing/TradePreview.tsx");
    expect(preview).not.toContain("Fast mode: MagicBlock · Fast");
    expect(preview).toContain("MagicBlock · Fast");

    const stats = read("components/landing/StatsStrip.tsx");
    expect(stats).toContain("~600ms");
    expect(stats).toContain("~10 ms");
    expect(stats).toContain("~1.3s");

    const landingCss = read("app/(landing)/landing.css");
    expect(landingCss).not.toMatch(/\.holo \.stroke-text\s*\{\s*color:\s*transparent/);
    expect(landingCss).toMatch(/\.holo \.holo-reveal\s*\{\s*opacity:\s*1/);
  });

  it("renders both Fast and Private badges on SecurityChapters ER/TEE card and uses AA green token", () => {
    const chapters = read("components/honesty/SecurityChapters.tsx");
    const erSection = chapters.slice(chapters.indexOf("Prices in ER / TEE"), chapters.indexOf("Permissionless liquidations"));
    expect(erSection).toContain('<ModeBadge mode="fast" />');
    expect(erSection).toContain('<ModeBadge mode="private" />');

    const honestyCss = read("components/honesty/honesty.module.css");
    expect(honestyCss).not.toContain("#0E8F6B");
  });

  it("uses shared PageHeader on secondary pages and eager-loads tiny studio asset in Gate", () => {
    const ui = read("components/ui.tsx");
    expect(ui).toContain("export const PageHeader");
    expect(ui).not.toMatch(/studio-asset-480\.webp[^>]*loading="lazy"/);

    for (const page of [
      "app/(app)/people/page.tsx",
      "app/(app)/messages/page.tsx",
      "app/(app)/notifications/page.tsx",
      "app/(app)/profile/page.tsx",
      "app/(app)/security/page.tsx",
    ]) {
      const src = read(page);
      expect(src, `${page} should use PageHeader`).toContain("<PageHeader");
    }
  });
});
