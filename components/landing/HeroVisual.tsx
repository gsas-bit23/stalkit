"use client";

import { useEffect, useRef, useState } from "react";

export function HeroVisual() {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const coinRef = useRef<HTMLDivElement>(null);

  const [reducedMotion, setReducedMotion] = useState(false);
  const [isSmallScreen, setIsSmallScreen] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const mqMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mqSmall = window.matchMedia("(max-width: 767px)");

    setReducedMotion(mqMotion.matches);
    setIsSmallScreen(mqSmall.matches);

    const onMotionChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    const onSmallChange = (e: MediaQueryListEvent) => setIsSmallScreen(e.matches);

    mqMotion.addEventListener("change", onMotionChange);
    mqSmall.addEventListener("change", onSmallChange);
    return () => {
      mqMotion.removeEventListener("change", onMotionChange);
      mqSmall.removeEventListener("change", onSmallChange);
    };
  }, []);

  // Video play/pause + single rAF loop for coin cursor parallax & scroll tilt/rotation
  useEffect(() => {
    if (!mounted || reducedMotion) return;

    const stageEl = stageRef.current;
    const heroSection = stageEl?.closest(".hero") as HTMLElement | null;
    const targetEl = heroSection || stageEl;
    if (!targetEl) return;

    const isTouch = window.matchMedia("(pointer: coarse)").matches;
    let inView = true;
    let tabVisible = !document.hidden;
    let rafId = 0;

    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    let scrollProgress = 0;
    let t = 0;
    let lastTs = performance.now();

    const syncVideoPlayback = () => {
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

    const updateScroll = () => {
      const rect = targetEl.getBoundingClientRect();
      const h = Math.max(1, rect.height);
      scrollProgress = Math.min(1.4, Math.max(-0.2, -rect.top / h));
    };

    const onPointerMove = (e: PointerEvent) => {
      if (isTouch || e.pointerType === "touch") return;
      pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.ty = (e.clientY / window.innerHeight) * 2 - 1;
    };

    const tick = (now: number) => {
      if (!inView || !tabVisible) {
        rafId = 0;
        return;
      }

      const dt = Math.min((now - lastTs) / 1000, 0.05);
      lastTs = now;
      t += dt;

      pointer.x += (pointer.tx - pointer.x) * 0.07;
      pointer.y += (pointer.ty - pointer.y) * 0.07;

      const coin = coinRef.current;
      if (coin) {
        const floatY = Math.sin(t * 1.35) * 9;
        const px = pointer.x * 16;
        const py = pointer.y * 12 - scrollProgress * 28;
        const rotY = pointer.x * 16 + scrollProgress * 42;
        const rotX = -pointer.y * 13 + scrollProgress * 18;
        const rotZ = Math.sin(t * 0.85) * 3.5 + scrollProgress * 10;
        coin.style.transform = `translate3d(${px.toFixed(1)}px, ${(py + floatY).toFixed(1)}px, 0) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) rotateZ(${rotZ.toFixed(2)}deg)`;
      }

      rafId = requestAnimationFrame(tick);
    };

    const ensureLoop = () => {
      if (inView && tabVisible && !rafId) {
        lastTs = performance.now();
        rafId = requestAnimationFrame(tick);
      } else if ((!inView || !tabVisible) && rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const io = new IntersectionObserver(
      (entries) => {
        inView = entries[0] ? entries[0].isIntersecting : true;
        syncVideoPlayback();
        ensureLoop();
      },
      { threshold: 0.01 }
    );
    io.observe(targetEl);

    const onVisibility = () => {
      tabVisible = !document.hidden;
      syncVideoPlayback();
      ensureLoop();
    };

    updateScroll();
    syncVideoPlayback();
    ensureLoop();

    window.addEventListener("scroll", updateScroll, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      io.disconnect();
      window.removeEventListener("scroll", updateScroll);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [mounted, reducedMotion, isSmallScreen]);

  const videoPrefix = isSmallScreen ? "/art/holo-loop-720" : "/art/holo-loop-1080";

  return (
    <>
      <div className="hero-media" ref={stageRef} aria-hidden="true">
        <img
          src="/art/holo-hero-1280.webp"
          srcSet="/art/holo-hero-768.webp 768w, /art/holo-hero-1280.webp 1280w, /art/holo-hero-2560.webp 2560w"
          sizes="100vw"
          alt=""
          width={1280}
          height={720}
          className="hero-bg-img"
          fetchPriority="high"
        />

        {mounted && !reducedMotion && (
          <video
            key={videoPrefix}
            ref={videoRef}
            className="hero-loop"
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            poster="/art/holo-poster.webp"
          >
            <source src={`${videoPrefix}.webm`} type="video/webm" />
            <source src={`${videoPrefix}.mp4`} type="video/mp4" />
          </video>
        )}

        <div className="hero-scrim" />
      </div>

      {!reducedMotion && (
        <div className="hero-coin-stage" aria-hidden="true">
          <div className="hero-coin-inner" ref={coinRef}>
            <img
              src="/art/holo-coin-768.webp"
              srcSet="/art/holo-coin-256.webp 256w, /art/holo-coin-768.webp 768w"
              sizes="(max-width: 860px) 220px, 410px"
              alt=""
              width={768}
              height={768}
              className="hero-coin-img"
              fetchPriority="high"
            />
          </div>
        </div>
      )}
    </>
  );
}
