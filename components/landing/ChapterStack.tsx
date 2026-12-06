"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

interface Chapter {
  id: string;
  num: string;
  theme: "ice" | "chroma" | "slate";
  eyebrow: string;
  title: string;
  body: string;
  badges: string[];
  ctaLabel: string;
  ctaHref: string;
  secondaryLabel?: string;
  secondaryHref?: string;
  media:
    | {
        kind: "image";
        src: string;
        srcSet?: string;
        sizes?: string;
        alt: string;
        width: number;
        height: number;
      }
    | {
        kind: "video";
        poster: string;
        fallbackSrc: string;
        alt: string;
      };
  caption: string;
}

const CHAPTERS: Chapter[] = [
  {
    id: "chapter-social",
    num: "01",
    theme: "ice",
    eyebrow: "01 / Social Perps",
    title: "FOLLOW TRADERS. KNOW WHO LOOKED.",
    body: "Pair real mainnet portfolios with devnet perps across 11 Pyth-priced markets, gate your profile behind four visibility tiers, and get notified every time a wallet signs to view.",
    badges: ["Solana · Standard", "11 Isolated Markets"],
    ctaLabel: "Explore traders",
    ctaHref: "/people",
    secondaryLabel: "Open terminal",
    secondaryHref: "/trade",
    media: {
      kind: "image",
      src: "/art/holo-coin-768.webp",
      srcSet: "/art/holo-coin-256.webp 256w, /art/holo-coin-768.webp 768w",
      sizes: "(max-width: 860px) 240px, 420px",
      alt: "Stalkit holographic chrome coin render",
      width: 768,
      height: 768,
    },
    caption: "Sign-to-view · Free off-chain wallet signature",
  },
  {
    id: "chapter-private",
    num: "02",
    theme: "chroma",
    eyebrow: "02 / Private Mode",
    title: "POSITIONS HIDDEN. HONEST BOUNDARIES.",
    body: "Keep open perp positions hidden inside an attested Intel TDX rollup (MagicBlock · Private) and shield private send amounts via Helius Privacy Rings—while staying clear that private balances hide amounts, not wallet addresses.",
    badges: ["MagicBlock · Private", "Amounts Hidden"],
    ctaLabel: "How privacy works",
    ctaHref: "/private",
    secondaryLabel: "Read boundaries",
    secondaryHref: "#security",
    media: {
      kind: "video",
      poster: "/art/holo-poster.webp",
      fallbackSrc: "/art/holo-hero-1280.webp",
      alt: "Iridescent liquid chrome privacy loop",
    },
    caption: "On-chain position privacy · Wallets stay public",
  },
  {
    id: "chapter-speed",
    num: "03",
    theme: "slate",
    eyebrow: "03 / Fast & Rescue",
    title: "FAST EXECUTION. BACKUP RESCUE.",
    body: "Switch between Solana · Standard and MagicBlock · Fast with approve-once session keys, and register a backup wallet that can sweep every position if your primary key is stolen.",
    badges: ["Solana · Standard", "MagicBlock · Fast"],
    ctaLabel: "Launch terminal",
    ctaHref: "/trade",
    secondaryLabel: "Backup rescue",
    secondaryHref: "/security",
    media: {
      kind: "image",
      src: "/art/studio-asset-960.webp",
      srcSet: "/art/studio-asset-480.webp 480w, /art/studio-asset-960.webp 960w",
      sizes: "(max-width: 860px) 280px, 460px",
      alt: "Stalkit studio hardware vault asset render",
      width: 960,
      height: 960,
    },
    caption: "One-tx sweep to backup · No oracle or health check required",
  },
];

export function ChapterStack() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [isSmallScreen, setIsSmallScreen] = useState(false);
  const [mounted, setMounted] = useState(false);

  const sentinelRefs = useRef<(HTMLDivElement | null)[]>([]);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const panelRefs = useRef<(HTMLElement | null)[]>([]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMounted(true);
    const mqMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mqSmall = window.matchMedia("(max-width: 767px)");
    setReducedMotion(mqMotion.matches);
    setIsSmallScreen(mqSmall.matches);

    const onMotion = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    const onSmall = (e: MediaQueryListEvent) => setIsSmallScreen(e.matches);
    mqMotion.addEventListener("change", onMotion);
    mqSmall.addEventListener("change", onSmall);
    return () => {
      mqMotion.removeEventListener("change", onMotion);
      mqSmall.removeEventListener("change", onSmall);
    };
  }, []);

  // Track active chapter via IntersectionObserver on non-sticky sentinels
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const nodes = sentinelRefs.current.filter((n): n is HTMLDivElement => n !== null);
    if (nodes.length === 0) return;

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = Number((entry.target as HTMLElement).dataset.chapterIndex);
            if (!Number.isNaN(idx)) {
              setActiveIndex(idx);
            }
          }
        }
      },
      {
        rootMargin: "-35% 0px -35% 0px",
        threshold: 0,
      }
    );

    nodes.forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, []);

  // Pause chapter video when off-screen or when tab is hidden
  useEffect(() => {
    if (!mounted || reducedMotion) return;
    const wrap = videoWrapRef.current;
    if (!wrap || typeof IntersectionObserver === "undefined") return;

    let inView = false;
    let tabVisible = !document.hidden;

    const syncPlayback = () => {
      const vid = videoRef.current;
      if (!vid) return;
      if (inView && tabVisible) {
        vid.play().catch(() => {
          // Autoplay blocked; poster stays visible
        });
      } else {
        vid.pause();
      }
    };

    const io = new IntersectionObserver(
      (entries) => {
        inView = entries[0]?.isIntersecting ?? false;
        syncPlayback();
      },
      { threshold: 0.15 }
    );
    io.observe(wrap);

    const onVisibility = () => {
      tabVisible = !document.hidden;
      syncPlayback();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [mounted, reducedMotion, isSmallScreen]);

  // Sync active chapter when swiping horizontal carousel on < 640px
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const mqMobile = window.matchMedia("(max-width: 639.98px)");

    const onScroll = () => {
      if (!mqMobile.matches) return;
      const trackRect = track.getBoundingClientRect();
      let closestIdx = 0;
      let closestDist = Infinity;
      panelRefs.current.forEach((panel, idx) => {
        if (!panel) return;
        const dist = Math.abs(panel.getBoundingClientRect().left - trackRect.left);
        if (dist < closestDist) {
          closestDist = dist;
          closestIdx = idx;
        }
      });
      setActiveIndex(closestIdx);
    };

    track.addEventListener("scroll", onScroll, { passive: true });
    return () => track.removeEventListener("scroll", onScroll);
  }, []);

  const scrollToChapter = (index: number) => {
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 639.98px)").matches) {
      const panel = panelRefs.current[index];
      const track = trackRef.current;
      if (panel && track) {
        const targetLeft = panel.offsetLeft - track.offsetLeft;
        track.scrollTo({
          left: Math.max(0, targetLeft),
          behavior: reducedMotion ? "auto" : "smooth",
        });
        setActiveIndex(index);
      }
      return;
    }
    const sentinel = sentinelRefs.current[index];
    if (!sentinel) return;
    const navOffset = 87; // 75px nav + 12px top breathing room
    const top = sentinel.getBoundingClientRect().top + window.scrollY - navOffset;
    window.scrollTo({
      top: Math.max(0, top),
      behavior: reducedMotion ? "auto" : "smooth",
    });
  };

  const videoPrefix = isSmallScreen ? "/art/holo-loop-720" : "/art/holo-loop-1080";

  return (
    <section
      id="chapters"
      className="chapter-stack"
      aria-label="Core Stalkit pillars"
    >
      {/* Non-sticky sentinels for accurate IntersectionObserver tracking */}
      <div className="chapter-sentinels" aria-hidden="true">
        {CHAPTERS.map((ch, idx) => (
          <div
            key={`sentinel-${ch.id}`}
            ref={(el) => {
              sentinelRefs.current[idx] = el;
            }}
            data-chapter-index={idx}
            className="chapter-sentinel"
          />
        ))}
      </div>

      {/* Sticky right-edge 01 / 02 / 03 index */}
      <div className="chapter-rail-overlay">
        <nav className="chapter-rail" aria-label="Chapter index">
          <div className="chapter-rail-line" aria-hidden="true" />
          {CHAPTERS.map((ch, idx) => {
            const isActive = activeIndex === idx;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => scrollToChapter(idx)}
                className={`chapter-rail-btn${isActive ? " is-active" : ""}`}
                aria-label={`Jump to chapter ${ch.num}: ${ch.eyebrow}`}
                aria-current={isActive ? "step" : undefined}
              >
                <span className="chapter-rail-pill">{ch.num}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Pinned colour chapters */}
      <div ref={trackRef} className="container chapter-stack-track">
        {CHAPTERS.map((ch, idx) => (
          <article
            key={ch.id}
            id={ch.id}
            ref={(el) => {
              panelRefs.current[idx] = el;
            }}
            data-theme={ch.theme}
            className={`chapter-panel chapter-panel--${ch.theme}${
              activeIndex === idx ? " is-active" : ""
            }`}
            style={{ zIndex: idx + 1 }}
          >
            <div className="chapter-panel-inner">
              <div className="chapter-copy">
                <div className="chapter-top-meta">
                  <span className="chapter-eyebrow">{ch.eyebrow}</span>
                  <div className="chapter-badges">
                    {ch.badges.map((badge) => (
                      <span key={badge} className="chapter-badge">
                        {badge}
                      </span>
                    ))}
                  </div>
                </div>

                <h2 className="chapter-title">{ch.title}</h2>
                <p className="chapter-body">{ch.body}</p>

                <div className="chapter-actions">
                  <Link href={ch.ctaHref} className="btn btn--primary chapter-cta">
                    {ch.ctaLabel}
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M7 17L17 7M9 7h8v8" />
                    </svg>
                  </Link>
                  {ch.secondaryLabel && ch.secondaryHref && (
                    <Link href={ch.secondaryHref} className="btn btn--ghost chapter-cta-secondary">
                      {ch.secondaryLabel}
                    </Link>
                  )}
                </div>
              </div>

              <div
                className="chapter-visual"
                ref={ch.media.kind === "video" ? videoWrapRef : undefined}
              >
                <div className="chapter-media-frame">
                  {ch.media.kind === "image" ? (
                    <img
                      src={ch.media.src}
                      srcSet={ch.media.srcSet}
                      sizes={ch.media.sizes}
                      alt={ch.media.alt}
                      width={ch.media.width}
                      height={ch.media.height}
                      className="chapter-media-img"
                    />
                  ) : (
                    <>
                      <img
                        src={ch.media.fallbackSrc}
                        alt={ch.media.alt}
                        width={1280}
                        height={720}
                        className="chapter-media-img chapter-media-img--cover chapter-media-backdrop"
                      />
                      {mounted && !reducedMotion && (
                        <video
                          key={videoPrefix}
                          ref={videoRef}
                          className="chapter-media-video"
                          muted
                          loop
                          playsInline
                          preload="metadata"
                          poster={ch.media.poster}
                          aria-label={ch.media.alt}
                        >
                          <source src={`${videoPrefix}.webm`} type="video/webm" />
                          <source src={`${videoPrefix}.mp4`} type="video/mp4" />
                        </video>
                      )}
                    </>
                  )}
                </div>
                <span className="chapter-media-caption">{ch.caption}</span>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
